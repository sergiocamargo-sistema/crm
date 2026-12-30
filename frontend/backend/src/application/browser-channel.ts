import { citizenPhoneIdentity } from '../../../src/app/features/citizens/models/citizen-registration';
import {
  communicationExclusionsCollection,
  communicationIsExcluded,
  type CommunicationExclusion,
} from './communication-exclusions';
import { readVersion } from './workspace-repository';
import { appendAudit, auditEntry } from './security';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import { recordId, type StateRecord } from './state-records';
import { randomUUID } from 'node:crypto';
import type {
  BrowserCommand,
  BrowserInvocation,
  BrowserCommandResult,
  BrowserHeartbeat,
  BrowserDeviceRegistration,
  BrowserDeviceCredentials,
} from '../../../src/app/domain/contracts/browser-messaging';
import type {
  DocumentDatabase,
  DatabaseReader,
  DatabaseTransaction,
} from '../ports/document-database';
import type { RequestContext } from './access';
import type { FilesService } from './files';
import {
  authorizeMessaging,
  messagingAudit,
  messagingConflict,
  messagingHash,
  sameSecret,
} from './browser-messaging-access';
import {
  browserCollections as c,
  deviceStatus,
  deviceIsOnline,
  type BrowserDevice,
  type BrowserTask,
  type StoredCampaign,
  type StoredRecipient,
  type StoredMessage,
  type StoredConversation,
} from './browser-messaging-records';
import { ApplicationError } from './error';
import { RequestQuota } from './security';
import type { MessagingLimits } from '../../../src/app/domain/contracts/messaging';

export function durableMessagingContext(context: RequestContext): RequestContext {
  const { authenticatedAt: _authenticatedAt, ...identity } = context.identity;
  return { ...context, identity, users: [] };
}
const supportsRichContent = (version: string | undefined): boolean => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version ?? '');
  return !!match && (Number(match[1]) > 1 || (Number(match[1]) === 1 && Number(match[2]) >= 1));
};
export class BrowserChannel {
  constructor(
    private readonly database: DocumentDatabase,
    private readonly files?: FilesService,
  ) {}
  async active(reader: DatabaseReader = this.database): Promise<BrowserDevice | null> {
    const pointer = await reader.get<{ id: string }>(c.meta, 'browserDevice');
    return pointer ? reader.get<BrowserDevice>(c.devices, pointer.id) : null;
  }
  async status() {
    const device = await this.active();
    return {
      device: deviceStatus(device),
      state: deviceIsOnline(device) ? device!.state : ('stopped' as const),
    };
  }
  async register(
    context: RequestContext,
    name: string,
    credentials: BrowserDeviceCredentials,
  ): Promise<BrowserDeviceRegistration> {
    name = name.trim();
    if (!name || name.length > 80)
      throw new ApplicationError(
        400,
        'INVALID_DEVICE',
        'Informe um nome para o computador com até 80 caracteres.',
      );
    const { id, secret } = credentials;
    if (!/^[\w-]{36}$/u.test(id) || !/^[\w-]{43}$/u.test(secret))
      throw new ApplicationError(400, 'INVALID_DEVICE', 'Identificação do computador inválida.');
    const expiresAt = new Date(Date.now() + 90 * 86400_000).toISOString();
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const old = await this.active(transaction);
      if (old?.id === id && sameSecret(secret, old.digest)) return;
      if (old && !old.revoked)
        messagingConflict('Desvincule o computador atual antes de vincular outro.');
      const device: BrowserDevice = {
        id,
        name,
        digest: messagingHash(secret),
        context: durableMessagingContext(context),
        expiresAt,
        revoked: false,
        state: 'stopped',
        lastSeen: null,
        online: false,
        account: null,
      };
      transaction.put(c.devices, id, device);
      transaction.put(c.meta, 'browserDevice', { id });
      transaction.put(c.meta, 'browserEnabled', { value: true });
      messagingAudit(transaction, context);
    });
    return { id, secret, expiresAt };
  }
  async revoke(context: RequestContext): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const device = await this.active(transaction);
      if (device)
        transaction.put(c.devices, device.id, { ...device, revoked: true, state: 'stopped' });
      messagingAudit(transaction, context);
    });
  }
  async authenticate(
    reader: DatabaseReader,
    authorization: string | undefined,
  ): Promise<BrowserDevice> {
    const match = authorization?.match(/^Bridge ([\w-]{36})\.([\w-]{43})$/u);
    const device = match ? await reader.get<BrowserDevice>(c.devices, match[1]) : null;
    const active = await this.active(reader);
    if (
      !device ||
      device.revoked ||
      device.expiresAt <= new Date().toISOString() ||
      active?.id !== device.id ||
      !sameSecret(match![2], device.digest)
    )
      throw new ApplicationError(
        401,
        'DEVICE_REVOKED',
        'Vincule novamente este computador pelo CRM.',
      );
    await authorizeMessaging(reader, device.context, true);
    return device;
  }
  async handle(
    authorization: string | undefined,
    invocation: BrowserInvocation,
    beforePoll?: () => Promise<void>,
  ): Promise<unknown> {
    const device = await this.authenticate(this.database, authorization);
    await new RequestQuota(this.database).consume(device.id, 'browser-poll', 120);
    if (invocation.operation === 'poll') {
      await beforePoll?.();
      return this.poll(authorization, invocation.heartbeat);
    }
    if (invocation.operation === 'prepare')
      return this.prepare(authorization, invocation.id, invocation.token);
    return this.complete(authorization, invocation.id, invocation.token, invocation.result);
  }
  private async ingest(
    transaction: DatabaseTransaction,
    device: BrowserDevice,
    heartbeat: BrowserHeartbeat,
  ): Promise<void> {
    if (device.account && heartbeat.account && device.account !== heartbeat.account)
      messagingConflict('O WhatsApp conectado mudou. Desvincule e confirme a nova conta no CRM.');
    if (heartbeat.messages.length > 50)
      throw new ApplicationError(400, 'TOO_MANY_MESSAGES', 'Divida a sincronização.');
    if (!heartbeat.account || heartbeat.state !== 'connected') return;
    let exclusionsChanged = false;
    for (const message of heartbeat.messages) {
      if (
        !/^\d{10,15}$/u.test(message.phone) ||
        message.phone === heartbeat.account ||
        !message.text ||
        message.text.length > 5000 ||
        message.id.length > 300 ||
        !Number.isFinite(Date.parse(message.occurredAt))
      )
        continue;
      const id = messagingHash(`${heartbeat.account}:${message.id}`);
      const existing = await transaction.get<StoredMessage>(c.messages, id);
      if (existing) continue;
      const conversationId = messagingHash(message.phone);
      const previous = await transaction.get<StoredConversation>(c.conversations, conversationId);
      const contact = await transaction.get<{ citizenId: string | null; name: string }>(
        'crmMessagingContacts',
        conversationId,
      );
      transaction.put(c.messages, id, {
        ...message,
        internalNote: false,
        author: message.outgoing ? 'Gabinete' : message.name,
        conversationId,
      });
      if (!previous || message.occurredAt >= previous.updatedAt)
        transaction.put(c.conversations, conversationId, {
          id: conversationId,
          phone: message.phone,
          name: contact?.name || message.name,
          citizenId: contact?.citizenId ?? previous?.citizenId ?? null,
          preview: message.text.slice(0, 180),
          updatedAt: message.occurredAt,
        } satisfies StoredConversation);
      if (
        !message.outgoing &&
        /^(sair|parar|cancelar|remover|n[aã]o quero receber(?: mensagens| comunicados)?)[.!\s]*$/iu.test(
          message.text.trim(),
        )
      ) {
        const preferenceId = messagingHash(message.phone);
        const previousPreference = await transaction.get<CommunicationExclusion>(
          communicationExclusionsCollection,
          preferenceId,
        );
        transaction.put(communicationExclusionsCollection, preferenceId, {
          citizenId: previousPreference?.citizenId ?? contact?.citizenId ?? '',
          phone: message.phone,
          allowed: false,
          evidence: 'Descadastro recebido na conversa.',
          updatedAt: new Date().toISOString(),
          actorId: device.context.identity.id,
        } satisfies CommunicationExclusion);
        exclusionsChanged ||= previousPreference?.allowed !== false;
      }
    }
    if (exclusionsChanged) {
      const head = await readVersion(transaction);
      const epoch = head.epoch === 'uninitialized' ? randomUUID() : head.epoch;
      const revision = head.revision + 1;
      transaction.put('crmMeta', 'head', { epoch, revision });
      transaction.put('crmJournal', String(revision).padStart(16, '0'), {
        revision,
        changed: [],
        citizensChanged: [],
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      });
      appendAudit(
        transaction,
        auditEntry(device.context, 'messaging.optOutReceived', 'committed', { revision }),
      );
    }
  }
  private async poll(
    authorization: string | undefined,
    heartbeat: BrowserHeartbeat,
  ): Promise<{ command: BrowserCommand | null }> {
    if (heartbeat.account && !/^\d{10,15}$/u.test(heartbeat.account))
      throw new ApplicationError(400, 'INVALID_ACCOUNT', 'Conta WhatsApp inválida.');
    return this.database.atomic(async (transaction) => {
      const device = await this.authenticate(transaction, authorization);
      const now = new Date().toISOString();
      const pinned = await transaction.get<{ account: string }>(c.meta, 'browserAccount');
      if (pinned && heartbeat.account && pinned.account !== heartbeat.account)
        messagingConflict('Conecte o mesmo número do gabinete já vinculado ao CRM.');
      if (!pinned && heartbeat.account)
        transaction.put(c.meta, 'browserAccount', { account: heartbeat.account });
      const enabled = await transaction.get<{ value: boolean }>(c.meta, 'browserEnabled');
      if (enabled?.value !== false) await this.ingest(transaction, device, heartbeat);
      const expired = await transaction.find<BrowserTask>(c.commands, {
        filters: [{ field: 'state', operator: 'in', value: ['leased', 'dispatching'] }],
        limit: 50,
      });
      const cursor = await transaction.get<{ after: string | null }>(c.meta, 'browserQueueCursor');
      let pending = await transaction.find<BrowserTask>(c.commands, {
        filters: [{ field: 'state', operator: 'equals', value: 'queued' }],
        order: { field: '__name__', direction: 'ascending' },
        ...(cursor?.after ? { startAfterId: cursor.after } : {}),
        limit: 30,
      });
      if (!pending.length && cursor?.after)
        pending = await transaction.find<BrowserTask>(c.commands, {
          filters: [{ field: 'state', operator: 'equals', value: 'queued' }],
          limit: 30,
        });
      const contactCommands = await transaction.find<BrowserTask>(c.commands, {
        filters: [
          { field: 'kind', operator: 'equals', value: 'contacts' },
          { field: 'state', operator: 'equals', value: 'queued' },
        ],
        limit: 10,
      });
      for (const { id, value } of expired) {
        if (value.leaseUntil && value.leaseUntil < now)
          transaction.put(c.commands, id, {
            ...value,
            state: value.state === 'dispatching' ? 'uncertain' : 'queued',
            reason:
              value.state === 'dispatching'
                ? 'A transmissão começou e a confirmação não chegou. Confira a conversa.'
                : value.reason,
            leaseUntil: null,
            token: value.state === 'dispatching' ? value.token : null,
          });
      }
      if (pending.length || cursor?.after)
        transaction.put(c.meta, 'browserQueueCursor', { after: pending.at(-1)?.id ?? null });
      if (
        !device.lastSeen ||
        Date.now() - Date.parse(device.lastSeen) > 30000 ||
        device.state !== heartbeat.state ||
        (!device.account && heartbeat.account) ||
        device.extensionVersion !== heartbeat.extensionVersion
      )
        transaction.put(c.devices, device.id, {
          ...device,
          lastSeen: now,
          account: device.account ?? heartbeat.account,
          state: heartbeat.state,
          extensionVersion: heartbeat.extensionVersion,
        });
      if (
        enabled?.value === false ||
        heartbeat.pendingMessages ||
        heartbeat.state !== 'connected' ||
        !heartbeat.account
      )
        return { command: null };
      const ordered = [
        ...contactCommands,
        ...pending.filter((item) => !contactCommands.some((contact) => contact.id === item.id)),
      ];
      for (const { id, value: task } of ordered) {
        if (task.account !== heartbeat.account || task.expiresAt < now) {
          transaction.put(c.commands, id, {
            ...task,
            state: 'cancelled',
            reason: 'A conexão foi substituída ou a solicitação expirou.',
          });
          continue;
        }
        if (task.kind === 'contacts') {
          const token = randomUUID();
          transaction.put(c.commands, id, {
            ...task,
            deviceId: device.id,
            state: 'leased',
            token,
            leaseUntil: new Date(Date.now() + 60000).toISOString(),
          });
          return { command: { id, token, kind: 'contacts', cursor: task.cursor } };
        }
        if (task.campaignId) {
          const campaign = await transaction.get<StoredCampaign>(c.campaigns, task.campaignId);
          if (campaign?.state !== 'running' || campaign.deletedAt) continue;
          if ((task.generation ?? 0) !== (campaign.generation ?? 0)) {
            transaction.put(c.commands, id, {
              ...task,
              state: 'cancelled',
              token: null,
              leaseUntil: null,
              reason: 'Substituído por uma edição do envio.',
            });
            continue;
          }
        }
        if (
          task.content &&
          task.content.kind !== 'text' &&
          !supportsRichContent(heartbeat.extensionVersion)
        )
          continue;
        if (task.predecessorId) {
          const previous = await transaction.get<BrowserTask>(c.commands, task.predecessorId);
          if (previous?.state !== 'sent') {
            if (!previous || ['cancelled', 'suppressed'].includes(previous.state))
              transaction.put(c.commands, id, {
                ...task,
                state: previous?.state === 'suppressed' ? 'suppressed' : 'cancelled',
                reason: 'Uma parte anterior deste destinatário foi encerrada sem envio.',
              });
            continue;
          }
        }
        const token = randomUUID();
        transaction.put(c.commands, id, {
          ...task,
          deviceId: device.id,
          state: 'leased',
          token,
          leaseUntil: new Date(Date.now() + 60_000).toISOString(),
        });
        return {
          command: {
            id,
            token,
            kind: 'send',
            phone: task.phone,
            text: task.text,
            ...(task.content ? { content: task.content } : {}),
          },
        };
      }
      return { command: null };
    });
  }
  private async prepare(
    authorization: string | undefined,
    id: string,
    token: string,
  ): Promise<{ allowed: boolean; command?: BrowserCommand }> {
    const prepared = await this.database.atomic<{ allowed: boolean; command?: BrowserCommand }>(
      async (transaction) => {
        const device = await this.authenticate(transaction, authorization);
        const task = await transaction.get<BrowserTask>(c.commands, id);
        const now = new Date().toISOString();
        if (
          !task ||
          task.deviceId !== device.id ||
          task.token !== token ||
          task.state !== 'leased' ||
          !task.leaseUntil ||
          task.leaseUntil <= now ||
          task.expiresAt <= now
        )
          return { allowed: false };
        const enabled = await transaction.get<{ value: boolean }>(c.meta, 'browserEnabled');
        if (
          enabled?.value === false ||
          !deviceIsOnline(device) ||
          device.state !== 'connected' ||
          device.account !== task.account
        )
          return { allowed: false };
        if (task.kind === 'contacts') return { allowed: true };
        await authorizeMessaging(transaction, task.context, true);
        let recipient: CitizenDetail | null = null;
        if (task.citizenId) {
          const record = await transaction.get<StateRecord>(
            'crmRecords',
            recordId('crm.citizens', task.citizenId),
          );
          const person = record && !record.empty ? (record.value as CitizenDetail) : null;
          recipient = person;
          if (
            !person ||
            !person.phones.some((phone) => citizenPhoneIdentity(phone.number) === task.phone)
          ) {
            transaction.put(c.commands, id, {
              ...task,
              state: 'suppressed',
              reason: 'O telefone da ficha mudou. Revise a identificação.',
            });
            return { allowed: false };
          }
        }
        const campaign = task.campaignId
          ? await transaction.get<StoredCampaign>(c.campaigns, task.campaignId)
          : null;
        if (
          task.campaignId &&
          (campaign?.state !== 'running' ||
            campaign.deletedAt ||
            (task.generation ?? 0) !== (campaign.generation ?? 0))
        ) {
          transaction.put(c.commands, id, {
            ...task,
            state:
              campaign?.state === 'cancelled' ||
              campaign?.deletedAt ||
              (campaign?.state === 'running' &&
                (task.generation ?? 0) !== (campaign.generation ?? 0))
                ? 'cancelled'
                : 'queued',
            token: null,
            leaseUntil: null,
          });
          return { allowed: false };
        }
        if (
          task.content &&
          task.content.kind !== 'text' &&
          !supportsRichContent(device.extensionVersion)
        )
          return { allowed: false };
        if (task.predecessorId) {
          const previous = await transaction.get<BrowserTask>(c.commands, task.predecessorId);
          if (previous?.state !== 'sent') {
            transaction.put(c.commands, id, {
              ...task,
              state:
                !previous || ['cancelled', 'suppressed'].includes(previous.state)
                  ? 'cancelled'
                  : 'queued',
              token: null,
              leaseUntil: null,
              reason: 'Aguardando a confirmação da parte anterior deste destinatário.',
            });
            return { allowed: false };
          }
        }
        if (task.campaignId) {
          if (!recipient || (await communicationIsExcluded(transaction, recipient))) {
            transaction.put(c.commands, id, {
              ...task,
              state: 'suppressed',
              reason: 'Destino excluído de comunicados no WhatsApp.',
            });
            return { allowed: false };
          }
          const limits = await transaction.get<MessagingLimits>(c.meta, 'limits');
          if (!limits?.daily || !limits.messages || !limits.seconds) return { allowed: false };
          const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
            new Date(),
          );
          const quota = await transaction.get<{ day: string; count: number; nextAt: number }>(
            c.meta,
            'sendQuota',
          );
          const count = quota?.day === day ? quota.count : 0;
          if (count >= limits.daily || (quota?.nextAt ?? 0) > Date.now()) {
            transaction.put(c.commands, id, {
              ...task,
              state: 'queued',
              token: null,
              leaseUntil: null,
            });
            return { allowed: false };
          }
          transaction.put(c.meta, 'sendQuota', {
            day,
            count: count + 1,
            nextAt: Date.now() + Math.ceil((limits.seconds * 1000) / limits.messages),
          });
        }
        if (task.campaignId) {
          const recipientKey =
            task.recipientKey ?? messagingHash(`${task.campaignId}:${task.phone}`);
          const previous = await transaction.get<StoredRecipient>(c.recipients, recipientKey);
          transaction.put(c.recipients, recipientKey, {
            id: recipientKey,
            campaignId: task.campaignId,
            citizenId: task.citizenId ?? '',
            phone: task.phone,
            generation: task.generation ?? 0,
            contentGeneration: task.contentGeneration ?? task.generation ?? 0,
            partCount: task.partCount ?? 1,
            countedGeneration: task.generation ?? 0,
            ...previous,
            startedAt: previous?.startedAt ?? now,
          } satisfies StoredRecipient);
        }
        transaction.put(c.commands, id, {
          ...task,
          state: 'dispatching',
          attemptStartedAt: task.attemptStartedAt ?? now,
          leaseUntil: new Date(Date.now() + 300_000).toISOString(),
        });
        messagingAudit(transaction, task.context);
        return {
          allowed: true,
          command: {
            id,
            token,
            kind: 'send',
            phone: task.phone,
            text: task.text,
            ...(task.content ? { content: task.content } : {}),
          },
        };
      },
    );
    if (
      !prepared.allowed ||
      prepared.command?.kind !== 'send' ||
      !prepared.command.content ||
      ['text', 'contact', 'location'].includes(prepared.command.content.kind)
    )
      return prepared;
    const content = prepared.command.content;
    if (content.kind === 'text' || content.kind === 'contact' || content.kind === 'location')
      return prepared;
    try {
      if (!this.files)
        throw new ApplicationError(
          503,
          'MEDIA_UNAVAILABLE',
          'O serviço de mídia não está disponível.',
        );
      const signed = await this.files.prepareCommunicationMedia(content);
      return { ...prepared, command: { ...prepared.command, content: signed } };
    } catch {
      await this.database.atomic(async (transaction) => {
        const task = await transaction.get<BrowserTask>(c.commands, id);
        if (!task || task.token !== token || task.state !== 'dispatching') return;
        transaction.put(c.commands, id, {
          ...task,
          state: 'suppressed',
          reason: 'O arquivo não está disponível para transmissão. Revise o modelo e o envio.',
        });
        const campaign = task.campaignId
          ? await transaction.get<StoredCampaign>(c.campaigns, task.campaignId)
          : null;
        if (campaign?.state === 'running')
          transaction.put(c.campaigns, campaign.id, {
            ...campaign,
            state: 'paused',
            error: 'Uma mídia não está disponível. Revise os destinatários antes de continuar.',
          });
      });
      return { allowed: false };
    }
  }
  private async complete(
    authorization: string | undefined,
    id: string,
    token: string,
    result: BrowserCommandResult,
  ): Promise<void> {
    if (
      result.kind === 'sent' &&
      (result.externalId.length > 300 || !Number.isFinite(Date.parse(result.occurredAt)))
    )
      throw new ApplicationError(400, 'INVALID_RESULT', 'Confirmação do conector inválida.');
    await this.database.atomic(async (transaction) => {
      const device = await this.authenticate(transaction, authorization);
      const task = await transaction.get<BrowserTask>(c.commands, id);
      if (!task || task.deviceId !== device.id || task.token !== token)
        messagingConflict('Esta execução expirou ou foi substituída.');
      if (task.state === 'sent' || task.state === 'cancelled' || task.state === 'suppressed')
        return;
      if (task.kind === 'contacts' && result.kind === 'contacts') {
        if (result.items.length > 100)
          throw new ApplicationError(
            400,
            'TOO_MANY_CONTACTS',
            'Sincronize até 100 contatos por página.',
          );
        transaction.put(c.results, id, {
          result,
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        });
        transaction.put(c.commands, id, { ...task, state: 'sent' });
        return;
      }
      if (
        task.kind === 'send' &&
        result.kind === 'sent' &&
        ['dispatching', 'uncertain'].includes(task.state)
      ) {
        transaction.put(c.commands, id, {
          ...task,
          state: 'sent',
          externalId: result.externalId,
          reason: 'Aceito pelo WhatsApp Web; entrega ao destinatário ainda não confirmada.',
        });
        const conversationId = messagingHash(task.phone);
        const previous = await transaction.get<StoredConversation>(c.conversations, conversationId);
        const message: StoredMessage = {
          id: result.externalId,
          phone: task.phone,
          name: task.name,
          text: task.text,
          outgoing: true,
          occurredAt: result.occurredAt,
          conversationId,
        };
        transaction.put(
          c.messages,
          messagingHash(`${device.account}:${result.externalId}`),
          message,
        );
        if (!previous || previous.updatedAt <= result.occurredAt)
          transaction.put(c.conversations, conversationId, {
            id: conversationId,
            phone: task.phone,
            name: task.name,
            citizenId: task.citizenId,
            preview: task.text.slice(0, 180),
            updatedAt: result.occurredAt,
          } satisfies StoredConversation);
        return;
      }
      const reason =
        result.kind === 'failed'
          ? result.message.slice(0, 180)
          : 'Resposta incompatível do conector.';
      transaction.put(c.commands, id, {
        ...task,
        state: task.kind === 'send' ? 'uncertain' : 'cancelled',
        reason,
      });
      if (task.kind === 'send' && task.campaignId) {
        const campaign = await transaction.get<StoredCampaign>(c.campaigns, task.campaignId);
        if (campaign?.state === 'running')
          transaction.put(c.campaigns, campaign.id, {
            ...campaign,
            state: 'paused',
            error: 'O conector informou uma falha. Confira a tentativa antes de retomar.',
          });
      }
      if (task.kind === 'contacts')
        transaction.put(c.results, id, {
          error: reason,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        });
    });
  }
}
