import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  RecordHistorySubject,
  RecordHistoryEntry,
  RecordHistoryChange,
} from '../../../src/app/domain/contracts/record-history';
import type { CursorPage, PageRequest } from '../../../src/app/domain/contracts/pagination';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import { validateAccess, type MemberAccess, type RequestContext } from './access';
import { ApplicationError, RevisionConflict } from './error';
import { WorkspaceRepository, type WorkspaceVersion } from './workspace-repository';
import { decodeState, recordId, type StateRecord, type WorkspaceState } from './state-records';
import {
  plain,
  immutableGroup,
  inverseValue,
  subjectPrefix,
  isRecordEdit,
  isEditPatch,
  type StoredHistoryEvent,
  type HistoryPatch,
} from './record-history-capture';
import { historyChanges } from './record-history-values';
import type { WorkspaceScope } from './workspace-records';
import { requirePermission, requireOperationPermission, grantedPermissions } from './security';
import { workspaceTeam } from './workspace-team';
import type { FilesService } from './files';

interface Cursor {
  readonly key: string;
  readonly after: string;
  readonly epoch: string;
  readonly revision: number;
}
const head = async (reader: DatabaseReader): Promise<WorkspaceVersion> =>
  (await reader.get<WorkspaceVersion>('crmMeta', 'head')) ?? {
    epoch: 'uninitialized',
    revision: 0,
  };

/** Apenas o título técnico anterior é adaptado; snapshots e nomes informados são preservados. */
const historySummary = (value: string): string =>
  value === 'Categorias editadas' ? 'Etiquetas editadas' : value;

export class RecordHistory {
  constructor(
    private readonly database: DocumentDatabase,
    private readonly workspaces: WorkspaceRepository,
    private readonly files: FilesService,
  ) {}

  private async authorize(
    reader: DatabaseReader,
    context: RequestContext,
    subject: RecordHistorySubject,
  ): Promise<MemberAccess> {
    if (
      !['citizen', 'request'].includes(subject.kind) ||
      !subject.id ||
      subject.id.length > 160 ||
      /[\u0000-\u001f/]/u.test(subject.id)
    )
      throw new ApplicationError(400, 'INVALID_HISTORY_SUBJECT', 'Registro inválido.');
    const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
    validateAccess(context.identity, member);
    requirePermission(member!, 'records.read');
    requirePermission(member!, subject.kind === 'citizen' ? 'citizens.access' : 'requests.access');
    return member!;
  }
  private canRead(member: MemberAccess, event: StoredHistoryEvent): boolean {
    const granted = grantedPermissions(member);
    return isRecordEdit(event) && event.modules.every((permission) => granted.includes(permission));
  }
  private requireRevert(member: MemberAccess, event: StoredHistoryEvent): void {
    requirePermission(member, 'records.revert');
    requirePermission(member, 'records.write');
    for (const permission of [...event.modules, ...event.permissions])
      requirePermission(member, permission);
    if (event.operation) requireOperationPermission(member, event.operation);
  }
  private entry(member: MemberAccess, event: StoredHistoryEvent): RecordHistoryEntry {
    let restriction = '';
    try {
      this.requireRevert(member, event);
    } catch {
      restriction = 'Você não tem permissão para reverter esta ação.';
    }
    return {
      id: event.id,
      summary: historySummary(event.summary),
      actorId: event.actorId,
      actorName: event.actorName,
      createdAt: event.createdAt,
      revision: event.revision,
      revertsEventId: event.revertsEventId,
      revertsSummary: event.revertsSummary ? historySummary(event.revertsSummary) : null,
      revertsActorName: event.revertsActorName,
      revertsCreatedAt: event.revertsCreatedAt,
      canRevert: !restriction,
      revertRestriction: restriction,
    };
  }
  private key(context: RequestContext, subject: RecordHistorySubject, extra = ''): string {
    return createHash('sha256')
      .update(JSON.stringify([context.actor.id, context.access, subject, extra]))
      .digest('hex');
  }
  private cursor(page: PageRequest, key: string, version: WorkspaceVersion): Cursor | null {
    if (
      !Number.isInteger(page.limit) ||
      page.limit < 1 ||
      page.limit > 40 ||
      (page.cursor?.length ?? 0) > 2048
    )
      throw new ApplicationError(400, 'INVALID_PAGE_SIZE', 'Use uma página de até 40 alterações.');
    if (!page.cursor) return null;
    let cursor: Cursor;
    try {
      cursor = JSON.parse(Buffer.from(page.cursor, 'base64url').toString()) as Cursor;
    } catch {
      throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
    }
    if (!plain(cursor) || cursor.key !== key || typeof cursor.after !== 'string')
      throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
    if (cursor.epoch !== version.epoch || cursor.revision !== version.revision)
      throw new ApplicationError(409, 'PAGE_EXPIRED', 'O histórico mudou. Atualize a lista.');
    return cursor;
  }
  private token(key: string, after: string, version: WorkspaceVersion): string {
    return Buffer.from(JSON.stringify({ key, after, ...version })).toString('base64url');
  }
  private read<T>(action: (reader: DatabaseReader) => Promise<T>): Promise<T> {
    return this.database.readSnapshot ? this.database.readSnapshot(action) : action(this.database);
  }
  async list(
    context: RequestContext,
    subject: RecordHistorySubject,
    page: PageRequest,
  ): Promise<CursorPage<RecordHistoryEntry>> {
    return this.read(async (reader) => {
      const member = await this.authorize(reader, context, subject);
      const version = await head(reader);
      const key = this.key(context, subject);
      const cursor = this.cursor(page, key, version);
      const prefix = subjectPrefix(subject);
      if (
        cursor &&
        (!cursor.after.startsWith(prefix) ||
          !/^\d{16}-[a-f0-9-]{36}$/u.test(cursor.after.slice(prefix.length)))
      )
        throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
      const [rows, total] = await Promise.all([
        reader
          .find<StoredHistoryEvent>('crmRecordHistory', {
            filters: [
              { field: 'subject.kind', operator: 'equals', value: subject.kind },
              { field: 'subject.id', operator: 'equals', value: subject.id },
            ],
            order: { field: 'revision', direction: 'descending' },
            startAfterId: cursor?.after,
            ...(cursor
              ? { startAfterValue: Number(cursor.after.slice(prefix.length, prefix.length + 16)) }
              : {}),
            limit: page.limit + 1,
          })
          .catch((error: unknown) => {
            const code =
              error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
            if (code === 9 || code === 'failed-precondition')
              throw new ApplicationError(
                503,
                'HISTORY_INDEX_PENDING',
                'O histórico está sendo preparado. Tente novamente em instantes.',
              );
            throw error;
          }),
        reader.get<{ total: number }>('crmRecordHistoryHeads', prefix),
      ]);
      const selected = rows.slice(0, page.limit);
      return {
        ...version,
        items: selected
          .filter(({ value }) => this.canRead(member, value))
          .map(({ value }) => this.entry(member, value)),
        matchedTotal: total?.total ?? 0,
        nextCursor: rows.length > page.limit ? this.token(key, selected.at(-1)!.id, version) : null,
      };
    });
  }
  private async event(
    reader: DatabaseReader,
    context: RequestContext,
    subject: RecordHistorySubject,
    id: string,
  ): Promise<StoredHistoryEvent> {
    if (!/^\d{16}-[a-f0-9-]{36}$/u.test(id))
      throw new ApplicationError(400, 'INVALID_HISTORY_ID', 'Identificação da alteração inválida.');
    const member = await this.authorize(reader, context, subject);
    const entry = await reader.get<StoredHistoryEvent>(
      'crmRecordHistory',
      subjectPrefix(subject) + id,
    );
    if (!entry || entry.id !== id || !this.canRead(member, entry))
      throw new ApplicationError(
        404,
        'HISTORY_NOT_FOUND',
        'Alteração não encontrada para este registro.',
      );
    return entry;
  }
  private async patches(
    reader: DatabaseReader,
    event: StoredHistoryEvent,
  ): Promise<readonly HistoryPatch[]> {
    const rows = await Promise.all(
      event.patchIds.map((id) =>
        reader.get<{ patches: readonly HistoryPatch[] }>('crmRecordHistoryPatches', id),
      ),
    );
    if (rows.some((row) => !row))
      throw new ApplicationError(
        409,
        'HISTORY_INCOMPLETE',
        'Os dados desta alteração não estão disponíveis integralmente.',
      );
    return rows.flatMap((row) => row!.patches).filter(isEditPatch);
  }
  async changes(
    context: RequestContext,
    subject: RecordHistorySubject,
    id: string,
    page: PageRequest,
  ): Promise<CursorPage<RecordHistoryChange>> {
    return this.read(async (reader) => {
      const event = await this.event(reader, context, subject, id);
      const version = await head(reader);
      const key = this.key(context, subject, id);
      const cursor = this.cursor(page, key, version);
      const from = cursor ? Number(cursor.after) : 0;
      if (!Number.isSafeInteger(from) || from < 0)
        throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
      const changes = historyChanges(await this.patches(reader, event), event.referenceNames);
      return {
        ...version,
        items: changes.slice(from, from + page.limit),
        matchedTotal: changes.length,
        nextCursor:
          from + page.limit < changes.length
            ? this.token(key, String(from + page.limit), version)
            : null,
      };
    });
  }

  async revert(
    context: RequestContext,
    subject: RecordHistorySubject,
    id: string,
    requestId: string,
  ): Promise<void> {
    const event = await this.event(this.database, context, subject, id);
    this.requireRevert(context.member, event);
    const patches = await this.patches(this.database, event);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ operation: 'revertRecordHistory', subject, id }))
      .digest('hex');
    const scoped: RequestContext = {
      ...context,
      historyReverts: id,
      historyOriginal: {
        summary: event.summary,
        createdAt: event.createdAt,
        actorName: event.actorName,
      },
      additionalPermissions: [
        ...new Set(['records.write' as const, ...event.modules, ...event.permissions]),
      ],
    };
    const validate = async (reader: DatabaseReader): Promise<void> => {
      const member = await this.authorize(reader, context, subject);
      this.requireRevert(member, event);
    };
    const receipt = await this.workspaces.receipt(scoped, requestId, fingerprint, validate);
    if (receipt) return;
    const observationScope = this.observationRevertScope(event, patches);
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = await this.workspaces.load(observationScope);
      if (snapshot.epoch !== event.epoch)
        throw new ApplicationError(
          409,
          'HISTORY_CONFLICT',
          'A base mudou desde esta alteração. Edite o registro para ajustá-lo.',
        );
      for (const target of event.subjects) {
        if (
          !snapshot.records.has(
            recordId(target.kind === 'citizen' ? 'crm.citizens' : 'crm.requests', target.id),
          )
        )
          throw new ApplicationError(
            409,
            'HISTORY_CONFLICT',
            'Este registro não está mais disponível para edição.',
          );
      }
      const records = new Map(snapshot.records);
      for (const patch of patches) {
        const reference = patch.after ?? patch.before!;
        if (immutableGroup(reference.group)) continue;
        const current = records.get(patch.id);
        if (patch.before && patch.after && current) {
          const value = inverseValue(current.value, patch.before.value, patch.after.value);
          records.set(patch.id, { ...current, value });
        } else if (!patch.before && patch.after) {
          if (!current || !isDeepStrictEqual(current.value, patch.after.value))
            throw new ApplicationError(
              409,
              'HISTORY_CONFLICT',
              'Este item recebeu alterações posteriores. Reverta essas alterações primeiro.',
            );
          records.delete(patch.id);
        } else if (patch.before && !patch.after) {
          if (current)
            throw new ApplicationError(
              409,
              'HISTORY_CONFLICT',
              'Já existe um item no lugar do registro removido.',
            );
          records.set(patch.id, structuredClone(patch.before));
        } else
          throw new ApplicationError(
            409,
            'HISTORY_CONFLICT',
            'O item não está mais no estado necessário para esta reversão.',
          );
      }
      this.validateReferences(snapshot.records, records);
      const restored = decodeState(records);
      // O recorte é permitido somente quando a prova abaixo exclui alterações cadastrais e vínculos.
      const state = observationScope
        ? restored
        : await this.validateState(context, snapshot.state, restored, event);
      const files = await this.files.authorizeReferences(
        context,
        patches.map((patch) => patch.before?.value),
      );
      try {
        await this.workspaces.commit(
          scoped,
          snapshot,
          state,
          requestId,
          fingerprint,
          null,
          [],
          files,
          validate,
        );
        return;
      } catch (error) {
        if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
      }
    }
  }

  private observationRevertScope(
    event: StoredHistoryEvent,
    patches: readonly HistoryPatch[],
  ): WorkspaceScope | undefined {
    if (event.operation !== 'saveObservations' || event.subjects.length !== 1) return;
    const subject = event.subjects[0];
    if (subject.kind !== 'citizen') return;
    const mutable = patches.filter(
      (patch) => !immutableGroup((patch.after ?? patch.before)!.group),
    );
    if (mutable.length !== 1) return;
    const patch = mutable[0];
    const after = patch.after;
    const before = patch.before;
    if (
      !after ||
      after.group !== 'crm.profileEdits' ||
      after.key !== subject.id ||
      (before && (before.group !== after.group || before.key !== after.key)) ||
      !plain(after.value) ||
      (before && !plain(before.value))
    )
      return;
    const oldValue = before?.value as Record<string, unknown> | undefined;
    const newValue = after.value;
    const keys = new Set([...Object.keys(oldValue ?? {}), ...Object.keys(newValue)]);
    if (
      [...keys].some(
        (key) => key !== 'observations' && !isDeepStrictEqual(oldValue?.[key], newValue[key]),
      )
    )
      return;
    for (const value of [oldValue?.['observations'], newValue['observations']])
      if (value !== undefined && (typeof value !== 'string' || value.length > 5000)) return;
    return async (records) => {
      await Promise.all([
        records.one('crm.citizens', subject.id),
        records.one('crm.profileEdits', subject.id),
      ]);
    };
  }

  private validateReferences(
    before: ReadonlyMap<string, StateRecord>,
    after: ReadonlyMap<string, StateRecord>,
  ): void {
    const ids = (records: ReadonlyMap<string, StateRecord>): Set<string> => {
      const result = new Set<string>();
      for (const item of records.values()) {
        if (item.empty || immutableGroup(item.group)) continue;
        if (plain(item.value)) {
          if (typeof item.value['id'] === 'string') result.add(item.value['id']);
          if (plain(item.value['record']) && typeof item.value['record']['id'] === 'string')
            result.add(item.value['record']['id']);
        } else if (typeof item.value === 'string') result.add(item.value);
      }
      return result;
    };
    const oldIds = ids(before);
    const newIds = ids(after);
    const removed = new Set([...oldIds].filter((id) => !newIds.has(id)));
    const references = (value: unknown, field = ''): void => {
      if (typeof value === 'string' && removed.has(value))
        throw new ApplicationError(
          409,
          'HISTORY_DEPENDENCY',
          'Há registros ou atividades vinculados a este item. Desfaça os vínculos antes de revertê-lo.',
        );
      if (Array.isArray(value)) value.forEach((item) => references(item, field));
      else if (plain(value))
        for (const [key, item] of Object.entries(value))
          if (!['history', 'changes'].includes(key)) references(item, key);
    };
    for (const item of after.values()) {
      if (immutableGroup(item.group) || item.empty) continue;
      if (item.group.split('.').some((part) => removed.has(part)) || removed.has(item.key))
        throw new ApplicationError(
          409,
          'HISTORY_DEPENDENCY',
          'Há atividades posteriores vinculadas a este registro.',
        );
      references(item.value);
    }
    const referenceFields = new Set([
      'citizenId',
      'referrerId',
      'requestId',
      'taskId',
      'departmentId',
      'patternId',
      'customColumnId',
      'parentId',
      'labelIds',
    ]);
    const inspect = (value: unknown, previous: unknown, key = ''): void => {
      if (isDeepStrictEqual(value, previous)) return;
      if (typeof value === 'string' && value && referenceFields.has(key) && !newIds.has(value))
        throw new ApplicationError(
          409,
          'HISTORY_DEPENDENCY',
          'Um dos vínculos anteriores não existe mais. Edite o registro para escolher um vínculo válido.',
        );
      if (Array.isArray(value)) value.forEach((item) => inspect(item, undefined, key));
      else if (plain(value))
        for (const [field, item] of Object.entries(value))
          if (!['history', 'changes', 'automation'].includes(field))
            inspect(item, plain(previous) ? previous[field] : undefined, field);
    };
    for (const [id, item] of after)
      if (!immutableGroup(item.group)) inspect(item.value, before.get(id)?.value);
  }

  private async validateState(
    context: RequestContext,
    previous: WorkspaceState,
    restored: WorkspaceState,
    event: StoredHistoryEvent,
  ): Promise<WorkspaceState> {
    const team = workspaceTeam(context, []);
    const candidate = createCrmEngine(structuredClone(restored.crm), team);
    const current = createCrmEngine(structuredClone(previous.crm), team);
    try {
      for (const subject of event.subjects) {
        if (subject.kind !== 'citizen') continue;
        const data = await candidate.loadCitizenForEdit(subject.id);
        if (!data) continue;
        const existing = await current.loadCitizenForEdit(subject.id);
        if (existing && isDeepStrictEqual(existing, data)) continue;
        const result = existing
          ? await current.updateCitizen(subject.id, {
              requestId: randomUUID(),
              changes: data.draft,
              photos: data.photos,
            })
          : await current.createCitizen({
              requestId: randomUUID(),
              draft: data.draft,
              photos: data.photos,
            });
        if (result.kind === 'review')
          throw new ApplicationError(
            409,
            'HISTORY_DUPLICATE',
            'Os dados anteriores agora coincidem com outro munícipe. Revise a duplicidade pelo cadastro antes de alterar esses dados.',
          );
      }
      return restored;
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError(
        409,
        'HISTORY_VALIDATION',
        error instanceof Error ? error.message : 'Os dados anteriores precisam ser revisados.',
      );
    }
  }
}
