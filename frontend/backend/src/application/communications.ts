import { communicationIsExcluded } from './communication-exclusions';
import { citizenCommunicationPhone } from '../../../src/app/domain/whatsapp-communications';
import { renderCommunication } from '../../../src/app/domain/messaging-text';
import { renderCommunicationParts } from '../../../src/app/domain/communication-content';
import { readCommunicationTemplate, resolveCommunicationAudience } from './communication-templates';
import { randomUUID } from 'node:crypto';
import type { DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import type {
  CommunicationCampaignDraft,
  BrowserMessage,
  CommunicationDelivery,
  CommunicationCampaign,
} from '../../../src/app/domain/contracts/browser-messaging';
import type {
  CommunicationPart,
  CommunicationAudience,
} from '../../../src/app/domain/contracts/communication-templates';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import {
  browserCollections as c,
  type BrowserTask,
  type StoredCampaign,
  type StoredRecipient,
  type StoredConversation,
  type StoredMessage,
} from './browser-messaging-records';
import {
  authorizeMessaging,
  messagingAudit,
  messagingConflict,
  messagingHash,
  readMessagingReceipt,
  writeMessagingReceipt,
} from './browser-messaging-access';
import { BrowserChannel, durableMessagingContext } from './browser-channel';
import { recordId, type StateRecord } from './state-records';
import { ApplicationError } from './error';
import { requirePermission } from './security';
import type { MessagingLimits } from '../../../src/app/domain/contracts/messaging';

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
  draft: _draft,
  context: _context,
  cursor: _cursor,
  generation: _generation,
  cleanup: _cleanup,
  ...value
}: StoredCampaign): CommunicationCampaign => ({
  ...value,
  version: value.version ?? 1,
  counts: emptyCounts(),
});
const publicDelivery = ({
  id,
  name,
  phone,
  text,
  state,
  reason,
  campaignId,
  recipientKey,
  partIndex,
  partCount,
  content,
}: BrowserTask): CommunicationDelivery => ({
  id,
  name,
  phone,
  text,
  state,
  reason,
  campaignId,
  ...(recipientKey ? { recipientKey } : {}),
  ...(partIndex !== undefined ? { partIndex } : {}),
  ...(partCount !== undefined ? { partCount } : {}),
  ...(content ? { content } : {}),
});
const partText = (part: CommunicationPart): string => {
  if (part.kind === 'text') return part.text;
  if (part.kind === 'location') return `[Localização] ${part.name} ${part.address}`.trim();
  if (part.kind === 'contact') return `[Contato] ${part.name} ${part.phone}`;
  return part.caption || `[${part.kind}] ${part.name}`;
};
const hasAttempt = (task: BrowserTask): boolean =>
  !!task.attemptStartedAt ||
  ['dispatching', 'sent', 'uncertain'].includes(task.state) ||
  (task.generation === undefined && task.state === 'cancelled');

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

  private async prepareDraft(draft: CommunicationCampaignDraft, context: RequestContext) {
    if (!draft.title.trim() || draft.title.length > 120)
      throw new ApplicationError(
        400,
        'INVALID_MESSAGE',
        'Informe um título de até 120 caracteres.',
      );
    const template = draft.templateId
      ? await readCommunicationTemplate(this.database, draft.templateId)
      : undefined;
    if (
      !template &&
      (!draft.text.trim() ||
        draft.text.length > 4800 ||
        renderCommunication(draft.text, 'Nome') === null)
    )
      throw new ApplicationError(
        400,
        'INVALID_MESSAGE',
        'Revise o texto e seus campos de personalização.',
      );
    const audience: CommunicationAudience =
      draft.audience ??
      template?.audience ??
      (draft.citizenIds === null
        ? { kind: 'all', label: 'Todos os munícipes' }
        : { kind: 'selected', label: 'Munícipes selecionados', citizenIds: draft.citizenIds });
    const selected = [
      ...new Set(await resolveCommunicationAudience(this.database, audience, context)),
    ].sort();
    if (!selected.length || selected.length > 10000)
      throw new ApplicationError(
        422,
        'INVALID_RECIPIENTS',
        'Selecione entre 1 e 10.000 munícipes para preparar o envio.',
      );
    if (Buffer.byteLength(JSON.stringify(selected)) > 600000)
      throw new ApplicationError(
        413,
        'BATCH_TOO_LARGE',
        'Divida os destinatários em envios menores.',
      );
    return { template, audience, selected };
  }

  async create(context: RequestContext, draft: CommunicationCampaignDraft, requestId: string) {
    await authorizeMessaging(this.database, context, true);
    const id = messagingHash(`${context.identity.id}:${requestId}`);
    const prior = await this.database.get<StoredCampaign>(c.campaigns, id);
    if (prior) return publicCampaign(prior);
    const prepared = await this.prepareDraft(draft, context);
    return this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const existing = await transaction.get<StoredCampaign>(c.campaigns, id);
      if (existing) return publicCampaign(existing);
      const template = draft.templateId
        ? await readCommunicationTemplate(transaction, draft.templateId)
        : undefined;
      if (template?.version !== prepared.template?.version)
        messagingConflict('O modelo mudou durante a preparação. Confira e tente novamente.');
      const limits = await transaction.get<MessagingLimits>(c.meta, 'limits');
      const device = await new BrowserChannel(this.database).active(transaction);
      if (!device || device.revoked || !device.account)
        messagingConflict('Vincule o computador antes de preparar um envio.');
      if (!limits?.daily || !limits.messages || !limits.seconds)
        messagingConflict('Configure os limites antes de iniciar os envios.');
      const text = template ? template.parts.map(partText).join('\n') : draft.text;
      const campaign: StoredCampaign = {
        id,
        title: draft.title.trim(),
        text,
        state: 'creating',
        total: 0,
        totalMessages: 0,
        excluded: 0,
        error: null,
        createdAt: new Date().toISOString(),
        context: durableMessagingContext(context),
        cursor: null,
        cleanup: null,
        generation: 1,
        version: 1,
        deletedAt: null,
        audience: prepared.audience,
        ...(template
          ? {
              templateId: template.id,
              templateName: template.name,
              templateVersion: template.version,
              templateSnapshot: template,
            }
          : {}),
        draft: { ...draft, text, audience: prepared.audience, citizenIds: prepared.selected },
      };
      transaction.put(c.campaigns, id, campaign);
      messagingAudit(transaction, context);
      return publicCampaign(campaign);
    });
  }

  async update(
    context: RequestContext,
    id: string,
    draft: CommunicationCampaignDraft,
    expectedVersion: number,
    requestId: string,
  ) {
    await authorizeMessaging(this.database, context, true);
    const prepared = await this.prepareDraft(draft, context);
    return this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const receipt = await readMessagingReceipt(transaction, context, requestId, [
        id,
        draft,
        expectedVersion,
      ]);
      if (receipt) return receipt.result as CommunicationCampaign;
      const current = await transaction.get<StoredCampaign>(c.campaigns, id);
      if (!current || current.deletedAt)
        throw new ApplicationError(404, 'CAMPAIGN_NOT_FOUND', 'Envio não encontrado.');
      if ((current.version ?? 1) !== expectedVersion)
        messagingConflict('O envio mudou. Atualize a lista antes de editar.');
      const template = draft.templateId
        ? await readCommunicationTemplate(transaction, draft.templateId)
        : undefined;
      if (template?.version !== prepared.template?.version)
        messagingConflict('O modelo mudou durante a preparação. Confira e tente novamente.');
      const text = template ? template.parts.map(partText).join('\n') : draft.text;
      const campaign: StoredCampaign = {
        ...current,
        title: draft.title.trim(),
        text,
        audience: prepared.audience,
        templateId: template?.id,
        templateName: template?.name,
        templateVersion: template?.version,
        templateSnapshot: template,
        version: (current.version ?? 1) + 1,
        generation: (current.generation ?? 0) + 1,
        state: 'creating',
        cursor: null,
        cleanup: { after: null },
        total: 0,
        totalMessages: 0,
        excluded: 0,
        error: null,
        draft: { ...draft, text, audience: prepared.audience, citizenIds: prepared.selected },
      };
      transaction.put(c.campaigns, id, campaign);
      messagingAudit(transaction, context);
      writeMessagingReceipt(
        transaction,
        context,
        requestId,
        [id, draft, expectedVersion],
        publicCampaign(campaign),
      );
      return publicCampaign(campaign);
    });
  }

  async delete(context: RequestContext, id: string, expectedVersion: number): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const current = await transaction.get<StoredCampaign>(c.campaigns, id);
      if (!current || current.deletedAt) return;
      if ((current.version ?? 1) !== expectedVersion)
        messagingConflict('O envio mudou. Atualize a lista antes de excluir.');
      transaction.put(c.campaigns, id, {
        ...current,
        state: 'cancelled',
        deletedAt: new Date().toISOString(),
        version: (current.version ?? 1) + 1,
      });
      messagingAudit(transaction, context);
    });
  }

  /** Prepara em páginas; a limpeza de uma edição nunca muda conteúdo já iniciado. */
  async advance(): Promise<void> {
    const rows = await this.database.find<StoredCampaign>(c.campaigns, {
      filters: [{ field: 'state', operator: 'equals', value: 'creating' }],
      limit: 1,
    });
    const campaign = rows[0]?.value;
    if (!campaign || campaign.deletedAt) return;
    if (campaign.cleanup) {
      await this.cleanupEdited(campaign);
      return;
    }
    const parts = campaign.templateSnapshot?.parts;
    const batchSize = Math.min(50, Math.max(1, Math.floor(180 / Math.max(1, parts?.length ?? 1))));
    const ids = (campaign.draft.citizenIds ?? [])
      .filter((id) => !campaign.cursor || id > campaign.cursor)
      .slice(0, batchSize);
    await this.database.atomic(async (transaction) => {
      try {
        await authorizeMessaging(transaction, campaign.context, true);
      } catch {
        const blocked = await transaction.get<StoredCampaign>(c.campaigns, campaign.id);
        if (blocked?.state === 'creating')
          transaction.put(c.campaigns, campaign.id, {
            ...blocked,
            state: 'paused',
            error: 'O acesso do responsável mudou. Revise antes de continuar.',
          });
        return;
      }
      const current = await transaction.get<StoredCampaign>(c.campaigns, campaign.id);
      if (
        !current ||
        current.state !== 'creating' ||
        current.cursor !== campaign.cursor ||
        current.generation !== campaign.generation ||
        current.cleanup ||
        current.deletedAt
      )
        return;
      const device = await new BrowserChannel(this.database).active(transaction);
      if (!device || device.revoked || !device.account) return;
      let total = current.total;
      let totalMessages = current.totalMessages ?? current.total;
      let excluded = current.excluded;
      const generation = current.generation ?? 0;
      for (const citizenId of ids) {
        const record = await transaction.get<StateRecord>(
          'crmRecords',
          recordId('crm.citizens', citizenId),
        );
        const rawPerson = record && !record.empty ? (record.value as CitizenDetail) : null;
        const editsRecord = rawPerson
          ? await transaction.get<StateRecord>(
              'crmRecords',
              recordId('crm.profileEdits', citizenId),
            )
          : null;
        const person = rawPerson
          ? {
              ...rawPerson,
              ...(editsRecord?.value as
                | Partial<Pick<CitizenDetail, 'categories' | 'observations' | 'cabinetRating'>>
                | undefined),
            }
          : null;
        if (!person) {
          excluded++;
          continue;
        }
        const phone = citizenCommunicationPhone(person);
        if (!phone || (await communicationIsExcluded(transaction, person))) {
          excluded++;
          continue;
        }
        const recipientKey = messagingHash(`${campaign.id}:${phone}`);
        const previousRecipient = await transaction.get<StoredRecipient>(
          c.recipients,
          recipientKey,
        );
        if (previousRecipient?.startedAt || previousRecipient?.generation === generation) {
          if (previousRecipient.citizenId !== citizenId) excluded++;
          continue;
        }
        const rendered = parts
          ? renderCommunicationParts(parts, person)
          : (() => {
              const text = renderCommunication(current.text, person.name);
              return text === null || text.length > 5000
                ? null
                : [{ key: 'legacy-text', kind: 'text' as const, text, linkPreview: true }];
            })();
        if (!rendered?.length) {
          excluded++;
          const taskId = messagingHash(`${campaign.id}:${phone}:${generation}:missing-fields`);
          transaction.put(c.commands, taskId, {
            id: taskId,
            kind: 'send',
            name: person.name,
            phone,
            text: '',
            citizenId,
            recipientKey,
            partIndex: 0,
            partCount: 0,
            generation,
            contentGeneration: generation,
            predecessorId: null,
            attemptStartedAt: null,
            deviceId: device.id,
            account: device.account,
            campaignId: campaign.id,
            context: campaign.context,
            state: 'suppressed',
            token: null,
            leaseUntil: null,
            cursor: null,
            externalId: null,
            reason:
              'Não preparado: faltam dados da ficha usados nos campos do modelo, ou o conteúdo excede o limite.',
            createdAt: new Date().toISOString(),
            expiresAt: '9999-12-31T23:59:59.999Z',
          } satisfies BrowserTask);
          continue;
        }
        const legacyId = messagingHash(`${campaign.id}:${phone}`);
        const legacy =
          generation === 0 ? await transaction.get<BrowserTask>(c.commands, legacyId) : null;
        if (legacy) {
          excluded++;
          continue;
        }
        const recipient: StoredRecipient = {
          id: recipientKey,
          campaignId: campaign.id,
          citizenId,
          phone,
          generation,
          contentGeneration: generation,
          partCount: rendered.length,
          startedAt: null,
          countedGeneration: generation,
        };
        transaction.put(c.recipients, recipientKey, recipient);
        let predecessorId: string | null = null;
        for (const [partIndex, content] of rendered.entries()) {
          const taskId =
            generation === 0 && rendered.length === 1
              ? legacyId
              : messagingHash(`${campaign.id}:${phone}:${generation}:${partIndex}`);
          const item: BrowserTask = {
            id: taskId,
            kind: 'send',
            name: person.name,
            phone,
            text: partText(content),
            content,
            recipientKey,
            partIndex,
            partCount: rendered.length,
            generation,
            contentGeneration: generation,
            predecessorId,
            attemptStartedAt: null,
            citizenId,
            deviceId: device.id,
            account: device.account,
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
          predecessorId = taskId;
        }
        total++;
        totalMessages += rendered.length;
      }
      const exhausted = ids.length < batchSize || ids.at(-1) === current.draft.citizenIds?.at(-1);
      transaction.put(c.campaigns, campaign.id, {
        ...current,
        total,
        totalMessages,
        excluded,
        error: null,
        cursor: ids.at(-1) ?? current.cursor,
        state: exhausted ? (totalMessages ? 'paused' : 'completed') : 'creating',
      });
    });
  }

  private async cleanupEdited(campaign: StoredCampaign): Promise<void> {
    await this.database.atomic(async (transaction) => {
      const current = await transaction.get<StoredCampaign>(c.campaigns, campaign.id);
      if (
        !current ||
        current.state !== 'creating' ||
        !current.cleanup ||
        current.deletedAt ||
        current.generation !== campaign.generation ||
        current.cleanup.after !== campaign.cleanup?.after
      )
        return;
      try {
        await authorizeMessaging(transaction, current.context, true);
      } catch {
        transaction.put(c.campaigns, current.id, {
          ...current,
          state: 'paused',
          error: 'O acesso do responsável mudou. Revise antes de continuar.',
        });
        return;
      }
      const rows = await transaction.find<BrowserTask>(c.commands, {
        filters: [{ field: 'campaignId', operator: 'equals', value: current.id }],
        order: { field: '__name__', direction: 'ascending' },
        ...(current.cleanup.after ? { startAfterId: current.cleanup.after } : {}),
        limit: 100,
      });
      const generation = current.generation ?? 0;
      let total = current.total;
      let totalMessages = current.totalMessages ?? 0;
      for (const { id, value: task } of rows) {
        const recipientKey = task.recipientKey ?? messagingHash(`${current.id}:${task.phone}`);
        let recipient = await transaction.get<StoredRecipient>(c.recipients, recipientKey);
        if (!recipient && hasAttempt(task))
          recipient = {
            id: recipientKey,
            campaignId: current.id,
            citizenId: task.citizenId ?? '',
            phone: task.phone,
            generation: task.generation ?? 0,
            contentGeneration: task.contentGeneration ?? task.generation ?? 0,
            partCount: task.partCount ?? 1,
            startedAt: task.attemptStartedAt ?? task.createdAt,
            countedGeneration: -1,
          };
        const preserve =
          recipient?.startedAt &&
          (task.contentGeneration ?? task.generation ?? 0) === recipient.contentGeneration;
        if (preserve && recipient) {
          if (recipient.countedGeneration !== generation) {
            total++;
            recipient = { ...recipient, generation, countedGeneration: generation };
          }
          transaction.put(c.recipients, recipientKey, recipient);
          transaction.put(c.commands, id, {
            ...task,
            generation,
            recipientKey,
            contentGeneration: recipient.contentGeneration,
          });
          totalMessages++;
        } else if (['queued', 'leased'].includes(task.state))
          transaction.put(c.commands, id, {
            ...task,
            state: 'cancelled',
            token: null,
            leaseUntil: null,
            reason: 'Substituído por uma edição antes de iniciar a tentativa.',
          });
      }
      transaction.put(c.campaigns, current.id, {
        ...current,
        total,
        totalMessages,
        cleanup: rows.length === 100 ? { after: rows.at(-1)!.id } : null,
      });
    });
  }

  async list(context: RequestContext) {
    await authorizeMessaging(this.database, context);
    const selected: StoredCampaign[] = [];
    let after: { id: string; createdAt: string } | undefined;
    do {
      const rows = await this.database.find<StoredCampaign>(c.campaigns, {
        order: { field: 'createdAt', direction: 'descending' },
        ...(after ? { startAfterId: after.id, startAfterValue: after.createdAt } : {}),
        limit: 100,
      });
      selected.push(...rows.filter(({ value }) => !value.deletedAt).map(({ value }) => value));
      const last = rows.at(-1);
      after =
        rows.length === 100 && last ? { id: last.id, createdAt: last.value.createdAt } : undefined;
    } while (after && selected.length < 50);
    return Promise.all(
      selected
        .slice(0, 50)
        .map(async (value) => ({ ...publicCampaign(value), counts: await this.counts(value) })),
    );
  }
  private async counts(campaign: StoredCampaign): Promise<CommunicationCampaign['counts']> {
    const entries = await Promise.all(
      Object.keys(emptyCounts()).map(async (state) => {
        const query = {
          filters: [
            { field: 'campaignId', operator: 'equals' as const, value: campaign.id },
            { field: 'state', operator: 'equals' as const, value: state },
            ...(campaign.generation !== undefined
              ? [{ field: 'generation', operator: 'equals' as const, value: campaign.generation }]
              : []),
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
              token: null,
              leaseUntil: null,
              reason: 'Envio cancelado pela equipe.',
            });
        });
      } else {
        const counts = await this.counts(value);
        if (!counts.queued && !counts.leased && !counts.dispatching && !counts.uncertain)
          await this.database.atomic(async (transaction) => {
            const current = await transaction.get<StoredCampaign>(c.campaigns, value.id);
            if (current?.state === 'running' && current.generation === value.generation)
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
    const campaign = campaignId
      ? await this.database.get<StoredCampaign>(c.campaigns, campaignId)
      : null;
    const rows = await this.database.find<BrowserTask>(c.commands, {
      filters: [
        { field: 'campaignId', operator: 'equals', value: campaignId },
        { field: 'kind', operator: 'equals', value: 'send' },
        ...(campaign?.generation !== undefined
          ? [{ field: 'generation', operator: 'equals' as const, value: campaign.generation }]
          : []),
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
      if (!current || current.deletedAt || ['cancelled', 'completed'].includes(current.state))
        return;
      if (action === 'resume' && current.state !== 'paused') return;
      if (action === 'resume') await authorizeMessaging(transaction, current.context, true);
      transaction.put(c.campaigns, id, {
        ...current,
        version: (current.version ?? 1) + 1,
        state:
          action === 'cancel'
            ? 'cancelled'
            : action === 'pause'
              ? 'paused'
              : !current.cleanup && current.cursor === current.draft.citizenIds?.at(-1)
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
      const personRecord = conversation.citizenId
        ? await transaction.get<StateRecord>(
            'crmRecords',
            recordId('crm.citizens', conversation.citizenId),
          )
        : null;
      const person =
        personRecord && !personRecord.empty ? (personRecord.value as CitizenDetail) : null;
      if (!incoming.length && (!person || (await communicationIsExcluded(transaction, person))))
        messagingConflict(
          'Aguarde o atendimento iniciado pelo munícipe para responder a este contato.',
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
