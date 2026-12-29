import { renderCommunication } from '../../../src/app/domain/messaging-text';
import { randomUUID } from 'node:crypto';
import type { DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import type {
  CommunicationCampaignDraft,
  CommunicationChoice,
  BrowserMessage,
  CommunicationDelivery,
  CommunicationCampaign,
} from '../../../src/app/domain/contracts/browser-messaging';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import { citizenPhoneIdentity } from '../../../src/app/features/citizens/models/citizen-registration';
import {
  browserCollections as c,
  type BrowserTask,
  type StoredCampaign,
  type StoredPreference,
  type StoredConversation,
  type StoredMessage,
} from './browser-messaging-records';
import {
  authorizeMessaging,
  messagingAudit,
  messagingConflict,
  messagingHash,
} from './browser-messaging-access';
import { BrowserChannel, durableMessagingContext } from './browser-channel';
import { recordId, type StateRecord } from './state-records';
import { ApplicationError } from './error';
import { requirePermission } from './security';
import type { MessagingLimits } from '../../../src/app/domain/contracts/messaging';

const publicPreference = ({
  citizenId,
  phone,
  name,
  allowed,
  evidence,
  updatedAt,
}: StoredPreference) => ({ citizenId, phone, name, allowed, evidence, updatedAt });
const emptyCounts = (): CommunicationCampaign['counts'] => ({
  queued: 0,
  leased: 0,
  dispatching: 0,
  sent: 0,
  uncertain: 0,
  suppressed: 0,
  cancelled: 0,
});
const publicCampaign = ({
  id,
  title,
  text,
  state,
  total,
  excluded,
  error,
  createdAt,
}: StoredCampaign) => ({
  id,
  title,
  text,
  state,
  total,
  excluded,
  error,
  createdAt,
  counts: emptyCounts(),
});
const publicDelivery = ({ id, name, phone, text, state, reason, campaignId }: BrowserTask) => ({
  id,
  name,
  phone,
  text,
  state,
  reason,
  campaignId,
});

function encodeMessageCursor(id: string, value: string): string {
  return Buffer.from(JSON.stringify([id, value])).toString('base64url');
}
function decodeMessageCursor(cursor: string | null): {
  startAfterId?: string;
  startAfterValue?: string;
} {
  if (!cursor) return {};
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      value.every((part) => typeof part === 'string') &&
      value[0].length <= 160 &&
      Number.isFinite(Date.parse(value[1]))
    )
      return { startAfterId: value[0], startAfterValue: value[1] };
  } catch {
    /* Retornar erro de cursor do domínio. */
  }
  throw new ApplicationError(400, 'INVALID_CURSOR', 'Atualize a conversa para continuar.');
}

export class Communications {
  constructor(private readonly database: DocumentDatabase) {}
  async preferences(context: RequestContext, after: string | null) {
    await authorizeMessaging(this.database, context);
    const rows = await this.database.find<StoredPreference>(c.preferences, {
      order: { field: '__name__', direction: 'ascending' },
      ...(after ? { startAfterId: after } : {}),
      limit: 51,
    });
    return {
      items: rows.slice(0, 50).map(({ value }) => publicPreference(value)),
      next: rows.length > 50 ? rows[49].id : null,
    };
  }
  async choice(context: RequestContext, choice: CommunicationChoice): Promise<void> {
    const evidence = choice.evidence.trim();
    if (!evidence || evidence.length > 1000)
      throw new ApplicationError(
        400,
        'INVALID_EVIDENCE',
        'Registre como e quando o munícipe informou sua escolha.',
      );
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const record = await transaction.get<StateRecord>(
        'crmRecords',
        recordId('crm.citizens', choice.citizenId),
      );
      if (!record || record.empty)
        throw new ApplicationError(404, 'CITIZEN_NOT_FOUND', 'Munícipe não encontrado.');
      const person = record.value as CitizenDetail;
      const phone = citizenPhoneIdentity(choice.phone);
      if (
        !/^\d{10,15}$/u.test(phone) ||
        !person.phones.some((item) => citizenPhoneIdentity(item.number) === phone)
      )
        throw new ApplicationError(
          422,
          'INVALID_PHONE',
          'Escolha um telefone presente na ficha do munícipe.',
        );
      const people = await transaction.find<StateRecord>('crmRecords', {
        filters: [{ field: 'group', operator: 'equals', value: 'crm.citizens' }],
        select: ['key', 'value.phones'],
      });
      if (
        choice.allowed &&
        people.some(
          ({ value }) =>
            value.key !== person.id &&
            (value.value as CitizenDetail).phones?.some(
              (item) => citizenPhoneIdentity(item.number) === phone,
            ),
        )
      )
        messagingConflict(
          'Este telefone aparece em outra ficha. Revise a identificação antes de autorizar.',
        );
      const id = messagingHash(phone);
      const previous = await transaction.get<StoredPreference>(c.preferences, id);
      if (
        previous?.citizenId === person.id &&
        previous.allowed === choice.allowed &&
        previous.evidence === evidence
      )
        return;
      if (previous?.citizenId && previous.citizenId !== person.id)
        messagingConflict(
          'Este telefone está associado a outra ficha. Revise o vínculo antes de autorizar.',
        );
      const preference: StoredPreference = {
        citizenId: person.id,
        phone,
        name: person.name,
        allowed: choice.allowed,
        evidence,
        actorId: context.identity.id,
        updatedAt: new Date().toISOString(),
      };
      const otherDestinations = await transaction.find<StoredPreference>(c.preferences, {
        filters: [{ field: 'citizenId', operator: 'equals', value: person.id }],
        limit: 100,
      });
      for (const other of otherDestinations)
        if (other.id !== id && other.value.allowed)
          transaction.put(c.preferences, other.id, {
            ...other.value,
            allowed: false,
            evidence: 'Destino substituído pela equipe.',
            updatedAt: preference.updatedAt,
          });
      transaction.put(c.preferences, id, preference);
      transaction.put('crmMessagingChoiceHistory', randomUUID(), {
        ...preference,
        previous: previous?.allowed ?? null,
      });
      messagingAudit(transaction, context);
    });
  }
  async create(context: RequestContext, draft: CommunicationCampaignDraft, requestId: string) {
    await authorizeMessaging(this.database, context, true);
    if (
      !draft.title.trim() ||
      !draft.text.trim() ||
      draft.title.length > 120 ||
      draft.text.length > 4800
    )
      throw new ApplicationError(
        400,
        'INVALID_MESSAGE',
        'Informe título e mensagem de até 4.800 caracteres.',
      );
    if (renderCommunication(draft.text, 'Nome') === null)
      throw new ApplicationError(
        400,
        'INVALID_FIELD',
        'Use somente os campos nome e primeiroNome.',
      );
    const id = messagingHash(`${context.identity.id}:${requestId}`);
    const prior = await this.database.get<StoredCampaign>(c.campaigns, id);
    if (prior) return publicCampaign(prior);
    let selected: string[] = [...new Set(draft.citizenIds ?? [])];
    if (draft.citizenIds === null) {
      let after: string | undefined;
      do {
        const page = await this.database.find<StoredPreference>(c.preferences, {
          filters: [{ field: 'allowed', operator: 'equals', value: true }],
          order: { field: '__name__', direction: 'ascending' },
          ...(after ? { startAfterId: after } : {}),
          limit: 200,
        });
        selected.push(...page.map(({ value }) => value.citizenId));
        after = page.length === 200 ? page[199].id : undefined;
      } while (after && selected.length <= 10000);
      selected = [...new Set(selected)];
    }
    if (!selected.length || selected.length > 10000)
      throw new ApplicationError(
        422,
        'INVALID_RECIPIENTS',
        'Selecione entre 1 e 10.000 munícipes com autorização registrada.',
      );
    if (Buffer.byteLength(JSON.stringify(selected)) > 600000)
      throw new ApplicationError(
        413,
        'BATCH_TOO_LARGE',
        'Divida os destinatários em comunicados menores.',
      );
    return this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const existing = await transaction.get<StoredCampaign>(c.campaigns, id);
      if (existing) return publicCampaign(existing);
      const limits = await transaction.get<MessagingLimits>(c.meta, 'limits');
      const device = await new BrowserChannel(this.database).active(transaction);
      if (!device || device.revoked || !device.account)
        messagingConflict('Vincule o computador antes de preparar um comunicado.');
      if (!limits?.daily || !limits.messages || !limits.seconds)
        messagingConflict('Configure os limites antes de iniciar os comunicados.');
      const campaign: StoredCampaign = {
        id,
        title: draft.title.trim(),
        text: draft.text,
        state: 'creating',
        total: 0,
        excluded: 0,
        error: null,
        createdAt: new Date().toISOString(),
        context: durableMessagingContext(context),
        cursor: null,
        draft: { ...draft, citizenIds: selected.sort() },
      };
      transaction.put(c.campaigns, id, campaign);
      messagingAudit(transaction, context);
      return publicCampaign(campaign);
    });
  }
  async advance(): Promise<void> {
    const rows = await this.database.find<StoredCampaign>(c.campaigns, {
      filters: [{ field: 'state', operator: 'equals', value: 'creating' }],
      limit: 1,
    });
    const campaign = rows[0]?.value;
    if (!campaign) return;
    const ids = (campaign.draft.citizenIds ?? [])
      .filter((id) => !campaign.cursor || id > campaign.cursor)
      .slice(0, 50);
    await this.database.atomic(async (transaction) => {
      try {
        await authorizeMessaging(transaction, campaign.context, true);
      } catch {
        const blocked = await transaction.get<StoredCampaign>(c.campaigns, campaign.id);
        if (blocked?.state === 'creating')
          transaction.put(c.campaigns, campaign.id, {
            ...blocked,
            state: 'paused',
            error: 'A autorização do responsável mudou. Revise antes de continuar.',
          });
        return;
      }
      const current = await transaction.get<StoredCampaign>(c.campaigns, campaign.id);
      if (!current || current.state !== 'creating' || current.cursor !== campaign.cursor) return;
      const device = await new BrowserChannel(this.database).active(transaction);
      if (!device || device.revoked || !device.account) return;
      let total = current.total;
      let excluded = current.excluded;
      for (const citizenId of ids) {
        const record = await transaction.get<StateRecord>(
          'crmRecords',
          recordId('crm.citizens', citizenId),
        );
        const person = record && !record.empty ? (record.value as CitizenDetail) : null;
        if (!person) {
          excluded++;
          continue;
        }
        const choices = await transaction.find<StoredPreference>(c.preferences, {
          filters: [{ field: 'citizenId', operator: 'equals', value: citizenId }],
          limit: 100,
        });
        const allowed = choices.map(({ value }) => value).filter((item) => item.allowed);
        const preference = allowed.length === 1 ? allowed[0] : null;
        if (
          !preference ||
          !person.phones.some((phone) => citizenPhoneIdentity(phone.number) === preference.phone)
        ) {
          excluded++;
          continue;
        }
        const rendered = renderCommunication(campaign.text, person.name);
        if (rendered === null || rendered.length > 5000) {
          excluded++;
          continue;
        }
        const taskId = messagingHash(`${campaign.id}:${preference.phone}`);
        const item: BrowserTask = {
          id: taskId,
          kind: 'send',
          name: person.name,
          phone: preference.phone,
          text: rendered,
          citizenId,
          deviceId: device.id,
          account: device.account!,
          campaignId: campaign.id,
          context: campaign.context,
          state: 'queued',
          token: null,
          leaseUntil: null,
          cursor: null,
          externalId: null,
          reason: '',
          createdAt: new Date().toISOString(),
          expiresAt: '9999-12-31T23:59:59.999Z',
        };
        transaction.put(c.commands, taskId, item);
        total++;
      }
      const exhausted = ids.length < 50 || ids.at(-1) === current.draft.citizenIds?.at(-1);
      transaction.put(c.campaigns, campaign.id, {
        ...current,
        total,
        excluded,
        error: null,
        cursor: ids.at(-1) ?? current.cursor,
        state: exhausted ? (total ? 'paused' : 'completed') : 'creating',
      });
    });
  }
  async list(context: RequestContext) {
    await authorizeMessaging(this.database, context);
    const rows = await this.database.find<StoredCampaign>(c.campaigns, {
      order: { field: 'createdAt', direction: 'descending' },
      limit: 50,
    });
    return Promise.all(
      rows.map(async ({ value }) => ({
        ...publicCampaign(value),
        counts: await this.counts(value.id),
      })),
    );
  }
  private async counts(id: string): Promise<CommunicationCampaign['counts']> {
    const values = emptyCounts();
    const entries = await Promise.all(
      Object.keys(values).map(async (state) => {
        const query = {
          filters: [
            { field: 'campaignId', operator: 'equals' as const, value: id },
            { field: 'state', operator: 'equals' as const, value: state },
          ],
        };
        return [
          state,
          this.database.count
            ? await this.database.count(c.commands, query)
            : (await this.database.find(c.commands, query)).length,
        ] as const;
      }),
    );
    return Object.fromEntries(entries) as unknown as CommunicationCampaign['counts'];
  }
  async reconcile(): Promise<void> {
    const cursor = await this.database.get<{ after: string | null }>(
      c.meta,
      'campaignMaintenanceCursor',
    );
    const campaigns = await this.database.find<StoredCampaign>(c.campaigns, {
      filters: [{ field: 'state', operator: 'in', value: ['running', 'cancelled'] }],
      order: { field: '__name__', direction: 'ascending' },
      ...(cursor?.after ? { startAfterId: cursor.after } : {}),
      limit: 20,
    });
    if (campaigns.length || cursor?.after)
      await this.database.atomic(async (transaction) => {
        transaction.put(c.meta, 'campaignMaintenanceCursor', {
          after: campaigns.at(-1)?.id ?? null,
        });
      });
    for (const { value } of campaigns) {
      if (value.state === 'cancelled') {
        await this.database.atomic(async (transaction) => {
          const pending = await transaction.find<BrowserTask>(c.commands, {
            filters: [
              { field: 'campaignId', operator: 'equals', value: value.id },
              { field: 'state', operator: 'in', value: ['queued', 'leased'] },
            ],
            limit: 100,
          });
          for (const item of pending)
            transaction.put(c.commands, item.id, {
              ...item.value,
              state: 'cancelled',
              reason: 'Comunicado cancelado pela equipe.',
            });
        });
      } else {
        const counts = await this.counts(value.id);
        if (!counts.queued && !counts.leased && !counts.dispatching && !counts.uncertain)
          await this.database.atomic(async (transaction) => {
            const current = await transaction.get<StoredCampaign>(c.campaigns, value.id);
            if (current?.state === 'running')
              transaction.put(c.campaigns, value.id, { ...current, state: 'completed' });
          });
      }
    }
  }
  async resolve(
    context: RequestContext,
    id: string,
    decision: 'confirmed' | 'cancelled',
    reason: string,
  ): Promise<void> {
    if (!reason.trim() || reason.length > 1000)
      throw new ApplicationError(
        400,
        'INVALID_REASON',
        'Descreva o que foi conferido na conversa.',
      );
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const task = await transaction.get<BrowserTask>(c.commands, id);
      if (!task || task.state !== 'uncertain')
        messagingConflict('Este item já foi atualizado. Reabra os destinatários.');
      if (task.campaignId === null) requirePermission(context.member, 'conversations.access');
      transaction.put(c.commands, id, {
        ...task,
        state: decision === 'confirmed' ? 'sent' : 'cancelled',
        reason: reason.trim(),
      });
      transaction.put('crmMessagingReviewHistory', randomUUID(), {
        taskId: id,
        decision,
        reason: reason.trim(),
        actorId: context.identity.id,
        createdAt: new Date().toISOString(),
      });
      messagingAudit(transaction, context);
    });
  }
  async deliveries(context: RequestContext, campaignId: string | null, after: string | null) {
    await authorizeMessaging(this.database, context);
    if (campaignId === null) requirePermission(context.member, 'conversations.access');
    const rows = await this.database.find<BrowserTask>(c.commands, {
      filters: [
        { field: 'campaignId', operator: 'equals', value: campaignId },
        { field: 'kind', operator: 'equals', value: 'send' },
      ],
      order: { field: '__name__', direction: 'ascending' },
      ...(after ? { startAfterId: after } : {}),
      limit: 51,
    });
    return {
      items: rows.slice(0, 50).map(({ value }) => publicDelivery(value)),
      next: rows.length > 50 ? rows[49].id : null,
    };
  }
  async control(
    context: RequestContext,
    id: string,
    action: 'pause' | 'resume' | 'cancel',
  ): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const current = await transaction.get<StoredCampaign>(c.campaigns, id);
      if (!current || ['cancelled', 'completed'].includes(current.state)) return;
      if (action === 'resume' && current.state !== 'paused') return;
      if (action === 'resume') await authorizeMessaging(transaction, current.context, true);
      transaction.put(c.campaigns, id, {
        ...current,
        state:
          action === 'cancel'
            ? 'cancelled'
            : action === 'pause'
              ? 'paused'
              : current.cursor === current.draft.citizenIds?.at(-1)
                ? 'running'
                : 'creating',
      });
      messagingAudit(transaction, context);
    });
  }
  async conversations(context: RequestContext, after: string | null) {
    await authorizeMessaging(this.database, context);
    requirePermission(context.member, 'conversations.access');
    const rows = await this.database.find<StoredConversation>(c.conversations, {
      order: { field: 'updatedAt', direction: 'descending' },
      ...decodeMessageCursor(after),
      limit: 51,
    });
    return {
      items: rows.slice(0, 50).map(({ value }) => value),
      next: rows.length > 50 ? encodeMessageCursor(rows[49].id, rows[49].value.updatedAt) : null,
    };
  }
  async messages(context: RequestContext, id: string, after: string | null) {
    await authorizeMessaging(this.database, context);
    requirePermission(context.member, 'conversations.access');
    const rows = await this.database.find<StoredMessage>(c.messages, {
      filters: [{ field: 'conversationId', operator: 'equals', value: id }],
      order: { field: 'occurredAt', direction: 'descending' },
      ...decodeMessageCursor(after),
      limit: 101,
    });
    const items: BrowserMessage[] = rows
      .slice(0, 100)
      .map(({ value: { conversationId: _conversationId, ...message } }) => message)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    return { items, next: rows.length > 100 ? rows[99].id : null };
  }
  async note(context: RequestContext, id: string, text: string, requestId: string): Promise<void> {
    if (!text.trim() || text.length > 5000)
      throw new ApplicationError(400, 'INVALID_TEXT', 'Escreva uma nota com até 5.000 caracteres.');
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      requirePermission(context.member, 'conversations.access');
      const conversation = await transaction.get<StoredConversation>(c.conversations, id);
      if (!conversation)
        throw new ApplicationError(404, 'CONVERSATION_NOT_FOUND', 'Conversa não encontrada.');
      const messageId = messagingHash(`${context.identity.id}:${requestId}`);
      const existing = await transaction.get<StoredMessage>(c.messages, messageId);
      if (existing) return;
      transaction.put(c.messages, messageId, {
        id: messageId,
        text,
        phone: conversation.phone,
        name: conversation.name,
        outgoing: true,
        internalNote: true,
        author: context.actor.name,
        occurredAt: new Date().toISOString(),
        conversationId: id,
      } satisfies StoredMessage);
      messagingAudit(transaction, context);
    });
  }
  async reply(context: RequestContext, id: string, text: string, requestId: string): Promise<void> {
    if (!text.trim() || text.length > 5000)
      throw new ApplicationError(
        400,
        'INVALID_TEXT',
        'Escreva uma resposta com até 5.000 caracteres.',
      );
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      requirePermission(context.member, 'conversations.access');
      const conversation = await transaction.get<StoredConversation>(c.conversations, id);
      const device = await new BrowserChannel(this.database).active(transaction);
      if (!conversation || !device || device.revoked || !device.account)
        messagingConflict('A conversa ou o computador não está disponível.');
      const incoming = await transaction.find<StoredMessage>(c.messages, {
        filters: [
          { field: 'conversationId', operator: 'equals', value: id },
          { field: 'outgoing', operator: 'equals', value: false },
        ],
        limit: 1,
      });
      const preference = await transaction.get<StoredPreference>(
        c.preferences,
        messagingHash(conversation.phone),
      );
      if (!incoming.length && !preference?.allowed)
        messagingConflict(
          'Aguarde uma mensagem do munícipe ou registre a autorização antes de iniciar este contato.',
        );
      const taskId = messagingHash(`${context.identity.id}:${requestId}`);
      const previous = await transaction.get<BrowserTask>(c.commands, taskId);
      if (previous) return;
      const task: BrowserTask = {
        id: taskId,
        kind: 'send',
        phone: conversation.phone,
        name: conversation.name,
        citizenId: conversation.citizenId,
        text,
        campaignId: null,
        context: durableMessagingContext(context),
        deviceId: device.id,
        account: device.account!,
        state: 'queued',
        token: null,
        leaseUntil: null,
        cursor: null,
        externalId: null,
        reason: '',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
      };
      transaction.put(c.commands, taskId, task);
      messagingAudit(transaction, context);
    });
  }
}
