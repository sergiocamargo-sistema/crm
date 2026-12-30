import { randomUUID } from 'node:crypto';
import type {
  CommunicationAudience,
  CommunicationMedia,
  CommunicationPart,
  CommunicationTemplate,
  CommunicationTemplateDraft,
} from '../../../src/app/domain/contracts/communication-templates';
import {
  communicationAudienceError,
  communicationPartsError,
  communicationTemplateCatalog,
} from '../../../src/app/domain/communication-content';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import {
  authorizeMessaging,
  messagingAudit,
  messagingConflict,
  messagingHash,
  readMessagingReceipt,
  writeMessagingReceipt,
} from './browser-messaging-access';
import { ApplicationError } from './error';
import { FilesService, type StoredFile } from './files';
import { WorkspaceRepository, readVersion } from './workspace-repository';
import { citizenListQueryScope } from './workspace-scope';
import { workspaceTeam } from './workspace-team';
import { recordId, type StateRecord } from './state-records';

export const communicationTemplatesCollection = 'crmCommunicationTemplates';
interface StoredTemplate extends CommunicationTemplate {
  readonly deletedAt: string | null;
}
export const isCommunicationMedia = (part: CommunicationPart): part is CommunicationMedia =>
  !['text', 'location', 'contact'].includes(part.kind);

export async function readCommunicationTemplate(
  reader: DatabaseReader,
  id: string,
): Promise<CommunicationTemplate> {
  const item = await reader.get<StoredTemplate>(communicationTemplatesCollection, id);
  if (!item || item.deletedAt)
    throw new ApplicationError(
      404,
      'TEMPLATE_NOT_FOUND',
      'O modelo de comunicado não está mais disponível.',
    );
  const { deletedAt: _deletedAt, ...template } = item;
  return template;
}

export async function resolveCommunicationAudience(
  database: DocumentDatabase,
  audience: CommunicationAudience,
  context?: RequestContext,
): Promise<string[]> {
  const error = communicationAudienceError(audience);
  if (error) throw new ApplicationError(422, 'INVALID_AUDIENCE', error);
  let ids: string[] = [];
  if (audience.kind === 'selected') ids = [...new Set(audience.citizenIds)];
  else if (audience.kind === 'query') {
    if (!context)
      throw new ApplicationError(
        422,
        'INVALID_AUDIENCE',
        'Não foi possível conferir os filtros do grupo.',
      );
    const snapshot = await new WorkspaceRepository(database).load(
      citizenListQueryScope(audience.query, { all: false }),
      true,
    );
    ids = [
      ...createCrmEngine(snapshot.state.crm, workspaceTeam(context, [])).citizenListIndex(
        audience.query,
      ),
    ];
  } else {
    let after: string | undefined;
    do {
      const page = await database.find<{ key: string; empty?: boolean }>('crmRecords', {
        filters: [{ field: 'group', operator: 'equals', value: 'crm.citizens' }],
        select: ['key', 'empty'],
        order: { field: '__name__', direction: 'ascending' },
        limit: 200,
        ...(after ? { startAfterId: after } : {}),
      });
      ids.push(...page.filter(({ value }) => !value.empty).map(({ value }) => value.key));
      after = page.length === 200 ? page[199].id : undefined;
    } while (after && ids.length <= 10000);
  }
  if (!ids.length || ids.length > 10000 || Buffer.byteLength(JSON.stringify(ids)) > 600000)
    throw new ApplicationError(
      422,
      'INVALID_AUDIENCE',
      'O grupo precisa conter entre 1 e 10.000 munícipes. Ajuste os filtros ou a seleção.',
    );
  return ids.sort();
}

const normalizedName = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase('pt-BR');
export class CommunicationTemplates {
  constructor(
    private readonly database: DocumentDatabase,
    private readonly files: FilesService,
  ) {}

  async members(context: RequestContext, ids: readonly string[]) {
    await authorizeMessaging(this.database, context);
    if (ids.length > 200 || ids.some((id) => !id || id.length > 160))
      throw new ApplicationError(422, 'INVALID_AUDIENCE', 'Consulte até 200 munícipes por página.');
    const selected = [...new Set(ids)];
    const read = async (reader: DatabaseReader) => {
      const records = reader.getMany
        ? await reader.getMany<StateRecord>(
            'crmRecords',
            selected.map((id) => recordId('crm.citizens', id)),
            ['key', 'empty', 'value.name'],
          )
        : (
            await Promise.all(
              selected.map(async (id) => ({
                id,
                value: await reader.get<StateRecord>('crmRecords', recordId('crm.citizens', id)),
              })),
            )
          ).filter((item): item is { id: string; value: StateRecord } => !!item.value);
      return records
        .filter(({ value }) => !value.empty)
        .map(({ value }) => ({ id: value.key, name: (value.value as { name: string }).name }));
    };
    return this.database.readSnapshot ? this.database.readSnapshot(read) : read(this.database);
  }

  async catalog(context: RequestContext) {
    await authorizeMessaging(this.database, context);
    return communicationTemplateCatalog;
  }
  async list(context: RequestContext): Promise<readonly CommunicationTemplate[]> {
    await authorizeMessaging(this.database, context);
    const rows = await this.database.find<StoredTemplate>(communicationTemplatesCollection);
    return rows
      .map(({ value }) => value)
      .filter((item) => !item.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map(({ deletedAt: _deletedAt, ...item }) => item);
  }
  async save(
    context: RequestContext,
    id: string | null,
    draft: CommunicationTemplateDraft,
    expectedVersion: number | null,
    requestId: string,
  ): Promise<CommunicationTemplate> {
    await authorizeMessaging(this.database, context, true);
    const name = draft.name.trim().replace(/\s+/gu, ' ');
    if (!name || name.length > 120)
      throw new ApplicationError(422, 'INVALID_TEMPLATE', 'Informe um nome de até 120 caracteres.');
    const audienceError = communicationAudienceError(draft.audience);
    if (audienceError) throw new ApplicationError(422, 'INVALID_AUDIENCE', audienceError);
    const parts = draft.parts.map((part): CommunicationPart => {
      if (!isCommunicationMedia(part)) return part;
      const reference = part.fileReference || part.url;
      if (!/^crm-file:\/\/[a-f0-9-]{36}$/u.test(reference))
        throw new ApplicationError(
          422,
          'INVALID_FILE',
          'Envie o arquivo pelo sistema antes de salvar o modelo.',
        );
      return { ...part, url: reference, fileReference: reference };
    });
    const links = await this.files.authorizeReferences(context, parts);
    const templateId = id ?? messagingHash(`${context.identity.id}:${requestId}:template`);
    return this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const receipt = await readMessagingReceipt(transaction, context, requestId, [
        id,
        draft,
        expectedVersion,
      ]);
      if (receipt) return receipt.result as CommunicationTemplate;
      const existing = await transaction.get<StoredTemplate>(
        communicationTemplatesCollection,
        templateId,
      );
      if (!id && existing) {
        const { deletedAt: _deletedAt, ...result } = existing;
        return result;
      }
      if (id && (!existing || existing.deletedAt))
        throw new ApplicationError(404, 'TEMPLATE_NOT_FOUND', 'O modelo não está mais disponível.');
      if ((existing?.version ?? null) !== expectedVersion)
        messagingConflict(
          'O modelo foi alterado por outra pessoa. Atualize a lista e abra novamente.',
        );
      const others = await transaction.find<StoredTemplate>(communicationTemplatesCollection, {
        select: ['id', 'name', 'deletedAt'],
      });
      if (
        others.some(
          ({ value }) =>
            value.id !== templateId &&
            !value.deletedAt &&
            normalizedName(value.name) === normalizedName(name),
        )
      )
        messagingConflict('Já existe um modelo com esse nome.');
      const canonical: CommunicationPart[] = [];
      const fileWrites: { id: string; metadata: StoredFile }[] = [];
      for (const part of parts) {
        if (!isCommunicationMedia(part)) {
          canonical.push(part);
          continue;
        }
        const fileId = part.url.slice(11);
        const metadata = await transaction.get<StoredFile>('crmFiles', fileId);
        if (
          !metadata ||
          metadata.deleting ||
          (!metadata.attached && metadata.ownerId !== context.identity.id) ||
          !links.some((item) => item.id === fileId)
        )
          throw new ApplicationError(
            403,
            'FILE_ACCESS_DENIED',
            'O arquivo não está mais disponível.',
          );
        canonical.push({
          ...part,
          name: metadata.name,
          size: metadata.size,
          mimeType: metadata.mimeType,
          sha256: metadata.sha256,
        });
        fileWrites.push({ id: fileId, metadata: { ...metadata, attached: true } });
      }
      const partsError = communicationPartsError(canonical);
      if (partsError) throw new ApplicationError(422, 'INVALID_TEMPLATE', partsError);
      const head = await readVersion(transaction);
      const item: StoredTemplate = {
        id: templateId,
        name,
        audience: draft.audience,
        parts: canonical,
        version: (existing?.version ?? 0) + 1,
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      };
      transaction.put(communicationTemplatesCollection, templateId, item);
      for (const file of fileWrites) transaction.put('crmFiles', file.id, file.metadata);
      const revision = head.revision + 1;
      transaction.put('crmMeta', 'head', {
        epoch: head.epoch === 'uninitialized' ? randomUUID() : head.epoch,
        revision,
      });
      transaction.put('crmJournal', String(revision).padStart(16, '0'), {
        revision,
        changed: [],
        citizensChanged: [],
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
      messagingAudit(transaction, context);
      const { deletedAt: _deletedAt, ...result } = item;
      writeMessagingReceipt(transaction, context, requestId, [id, draft, expectedVersion], result);
      return result;
    });
  }
  async delete(context: RequestContext, id: string, expectedVersion: number): Promise<void> {
    await this.database.atomic(async (transaction) => {
      await authorizeMessaging(transaction, context, true);
      const item = await transaction.get<StoredTemplate>(communicationTemplatesCollection, id);
      if (!item || item.deletedAt) return;
      if (item.version !== expectedVersion)
        messagingConflict('O modelo foi alterado. Atualize a lista antes de excluir.');
      const head = await readVersion(transaction);
      transaction.put(communicationTemplatesCollection, id, {
        ...item,
        deletedAt: new Date().toISOString(),
        version: item.version + 1,
      });
      const revision = head.revision + 1;
      transaction.put('crmMeta', 'head', {
        epoch: head.epoch === 'uninitialized' ? randomUUID() : head.epoch,
        revision,
      });
      transaction.put('crmJournal', String(revision).padStart(16, '0'), {
        revision,
        changed: [],
        citizensChanged: [],
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
      messagingAudit(transaction, context);
    });
  }
}
