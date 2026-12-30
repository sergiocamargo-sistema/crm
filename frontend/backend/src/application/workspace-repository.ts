import {
  appendCommunicationExclusionChanges,
  withCommunicationExclusions,
} from './communication-exclusions';
import { appendRecordHistory } from './record-history-capture';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  DatabaseReader,
  DatabaseTransaction,
  DocumentDatabase,
} from '../ports/document-database';
import type { RequestContext, MemberAccess } from './access';
import { validateAccess } from './access';
import { ApplicationError, RevisionConflict } from './error';
import {
  decodeState,
  emptyWorkspace,
  encodeState,
  type StateRecord,
  type WorkspaceState,
} from './state-records';
import type { MentionNotification } from '../../../src/app/core/models/collaboration';
import { appendAudit, auditEntry, requirePermission, requireOperationPermission } from './security';
import { WorkspaceRecords, type WorkspaceScope } from './workspace-records';

export interface WorkspaceVersion {
  readonly epoch: string;
  readonly revision: number;
}
interface Journal {
  readonly revision: number;
  readonly changed: readonly string[];
  readonly expiresAt: string;
}
interface Receipt {
  readonly fingerprint: string;
  readonly result: unknown;
  readonly revision: number;
  readonly expiresAt: string;
}
export interface WorkspaceSnapshot extends WorkspaceVersion {
  readonly state: WorkspaceState;
  readonly records: ReadonlyMap<string, StateRecord>;
  readonly scope?: WorkspaceScope;
}

const uninitialized: WorkspaceVersion = { epoch: 'uninitialized', revision: 0 };
export const readVersion = async (reader: DatabaseReader): Promise<WorkspaceVersion> =>
  (await reader.get<WorkspaceVersion>('crmMeta', 'head')) ?? uninitialized;

function recordPartition({ group, key }: StateRecord): string {
  // A metadata e os filhos de uma solicitação precisam ser gravados juntos quando
  // o codec reorganiza coleções que estavam vazias ou embutidas na metadata.
  if (group === 'crm.requestExtras') return `${group}.${key}`;
  if (group.startsWith('crm.requestExtras.')) return group.split('.').slice(0, 3).join('.');
  return group;
}

function changedRecords(
  previous: WorkspaceSnapshot,
  next: ReadonlyMap<string, StateRecord>,
): readonly string[] {
  const stored = previous.records;
  const ids = [...new Set([...stored.keys(), ...next.keys()])];
  if (!previous.scope) return ids.filter((id) => !isDeepStrictEqual(stored.get(id), next.get(id)));

  // O domínio preenche valores padrão ao reconstruir um recorte. Só persista os
  // grupos que mudaram de fato, incluindo seus padrões ainda não materializados.
  const before = encodeState(previous.state, stored);
  const partitions = new Set<string>();
  for (const id of new Set([...before.keys(), ...next.keys()])) {
    const old = before.get(id);
    const updated = next.get(id);
    if (!isDeepStrictEqual(old, updated)) partitions.add(recordPartition((updated ?? old)!));
  }
  return ids.filter((id) => {
    const old = stored.get(id);
    const updated = next.get(id);
    return partitions.has(recordPartition((updated ?? old)!)) && !isDeepStrictEqual(old, updated);
  });
}

export class WorkspaceRepository {
  private cache: WorkspaceSnapshot | undefined;
  constructor(private readonly database: DocumentDatabase) {}

  async load(scope?: WorkspaceScope, exclusions = false): Promise<WorkspaceSnapshot> {
    if (scope) return this.loadScoped(scope, exclusions);
    if (exclusions) {
      const source = await this.load();
      return {
        ...source,
        state: {
          ...source.state,
          crm: await withCommunicationExclusions(this.database, source.state.crm),
        },
      };
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      const head = await this.database.get<WorkspaceVersion>('crmMeta', 'head');
      const version = head ?? uninitialized;
      const base = this.cache;
      if (base?.epoch === version.epoch && base.revision === version.revision) return base;
      let records: Map<string, StateRecord>;
      if (
        base?.epoch === version.epoch &&
        base.revision < version.revision &&
        version.revision - base.revision <= 100
      ) {
        const journal = await this.database.find<Journal>('crmJournal', {
          filters: [{ field: 'revision', operator: 'greater-than', value: base.revision }],
          order: { field: 'revision', direction: 'ascending' },
          limit: 101,
        });
        if (
          journal.length !== version.revision - base.revision ||
          journal.at(-1)?.value.revision !== version.revision
        ) {
          this.cache = undefined;
          continue;
        }
        records = new Map(base.records);
        const ids = [...new Set(journal.flatMap(({ value }) => value.changed))];
        // Limitar a concorrência para não abrir milhares de leituras simultâneas.
        for (let offset = 0; offset < ids.length; offset += 25) {
          await Promise.all(
            ids.slice(offset, offset + 25).map(async (id) => {
              const value = await this.database.get<StateRecord>('crmRecords', id);
              if (value) records.set(id, value);
              else records.delete(id);
            }),
          );
        }
      } else
        records = new Map(
          (await this.database.find<StateRecord>('crmRecords')).map(({ id, value }) => [id, value]),
        );
      const confirmed = await this.database.get<WorkspaceVersion>('crmMeta', 'head');
      if (confirmed?.revision !== head?.revision || confirmed?.epoch !== head?.epoch) continue;
      const state = records.size ? decodeState(records) : emptyWorkspace();
      return (this.cache = { ...version, state, records });
    }
    throw new RevisionConflict();
  }

  private async loadScoped(scope: WorkspaceScope, exclusions = false): Promise<WorkspaceSnapshot> {
    const read = async (reader: DatabaseReader): Promise<WorkspaceSnapshot> => {
      const version = await readVersion(reader);
      const workspace = new WorkspaceRecords(reader);
      await scope(workspace);
      const decoded = decodeState(workspace.records);
      return {
        ...version,
        scope,
        records: workspace.records,
        state: {
          ...decoded,
          crm: exclusions ? await withCommunicationExclusions(reader, decoded.crm) : decoded.crm,
        },
      };
    };
    if (this.database.readSnapshot) return this.database.readSnapshot(read);
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = await read(this.database);
      const head = await readVersion(this.database);
      if (head.epoch === snapshot.epoch && head.revision === snapshot.revision) return snapshot;
    }
    throw new RevisionConflict();
  }

  async receipt(
    context: RequestContext,
    requestId: string,
    fingerprint: string,
    validateTransaction?: (transaction: DatabaseTransaction) => Promise<void>,
  ): Promise<{ result: unknown; revision: number } | null> {
    const read = async (reader: DatabaseReader) => {
      const receipt = await reader.get<Receipt>('crmReceipts', this.receiptId(context, requestId));
      if (!receipt) return null;
      if (receipt.fingerprint !== fingerprint)
        throw new ApplicationError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'A identificação desta operação já foi usada com outros dados.',
        );
      return receipt;
    };
    return this.database.atomic(async (transaction) => {
      const member = await transaction.get<MemberAccess>('teamAccess', context.identity.id);
      validateAccess(context.identity, member);
      if (context.operation) requireOperationPermission(member!, context.operation);
      for (const permission of context.additionalPermissions ?? [])
        requirePermission(member!, permission);
      await validateTransaction?.(transaction);
      return read(transaction);
    });
  }

  async commit(
    context: RequestContext,
    previous: WorkspaceSnapshot,
    state: WorkspaceState,
    requestId: string,
    fingerprint: string,
    result: unknown,
    notifications: readonly MentionNotification[],
    fileLinks: readonly { id: string; metadata: import('./files').StoredFile }[],
    validateTransaction?: (transaction: DatabaseTransaction) => Promise<void>,
    finalizeResult?: (result: unknown, version: WorkspaceVersion) => unknown,
    beforeWrite?: (transaction: DatabaseTransaction) => Promise<void>,
  ): Promise<{ result: unknown; revision: number }> {
    const next = encodeState(state, previous.records);
    const changed = changedRecords(previous, next);
    if (changed.length + notifications.length + fileLinks.length > 400)
      throw new ApplicationError(
        413,
        'BATCH_TOO_LARGE',
        'Esta operação altera registros demais de uma vez. Divida a operação.',
      );
    if (Buffer.byteLength(JSON.stringify(result ?? null)) > 700_000)
      throw new ApplicationError(
        413,
        'RESULT_TOO_LARGE',
        'O resultado desta operação excede o tamanho permitido.',
      );
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const committed = await this.database.atomic(async (transaction) => {
      const [member, existing] = await Promise.all([
        transaction.get<MemberAccess>('teamAccess', context.identity.id),
        transaction.get<Receipt>('crmReceipts', this.receiptId(context, requestId)),
      ]);
      validateAccess(context.identity, member);
      if (context.operation) requireOperationPermission(member!, context.operation);
      for (const permission of context.additionalPermissions ?? [])
        requirePermission(member!, permission);
      // Entradas administrativas podem exigir vínculos adicionais no mesmo commit.
      await validateTransaction?.(transaction);
      for (const file of fileLinks) {
        const stored = await transaction.get<import('./files').StoredFile>('crmFiles', file.id);
        if (
          !stored ||
          stored.deleting ||
          (!stored.attached && stored.ownerId !== context.identity.id)
        )
          throw new ApplicationError(
            403,
            'FILE_ACCESS_DENIED',
            'O arquivo não está mais disponível. Envie-o novamente.',
          );
      }
      if (existing) {
        if (existing.fingerprint !== fingerprint)
          throw new ApplicationError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Esta operação já foi usada com outros dados.',
          );
        return { result: existing.result, revision: existing.revision, epoch: '', applied: false };
      }
      if (previous.scope) {
        // Garante que uma inclusão fora do recorte nunca substitua um documento existente.
        const inserted = changed.filter((id) => !previous.records.has(id));
        for (let offset = 0; offset < inserted.length; offset += 25) {
          const stored = await Promise.all(
            inserted
              .slice(offset, offset + 25)
              .map((id) => transaction.get<StateRecord>('crmRecords', id)),
          );
          if (stored.some((record) => record && !record.empty)) throw new RevisionConflict();
        }
      }
      const head = await readVersion(transaction);
      if (head.epoch !== previous.epoch) throw new RevisionConflict();
      if (head.revision !== previous.revision) {
        if (!previous.scope) throw new RevisionConflict();
        // Confere inclusive consultas que antes retornaram vazias: uma inserção no
        // mesmo recorte pode alterar uma regra de unicidade ou a ordem de um histórico.
        const current = new WorkspaceRecords(transaction);
        await previous.scope(current);
        if (!isDeepStrictEqual(previous.records, current.records)) throw new RevisionConflict();
      }
      await beforeWrite?.(transaction);
      await appendCommunicationExclusionChanges(
        transaction,
        context,
        previous.records,
        next,
        changed,
      );
      const revision = head.revision + 1;
      const epoch = head.epoch === uninitialized.epoch ? randomUUID() : head.epoch;
      const historyWrites = await appendRecordHistory(
        transaction,
        context,
        previous.records,
        next,
        changed,
        epoch,
        revision,
      );
      if (changed.length + historyWrites + notifications.length + fileLinks.length > 400)
        throw new ApplicationError(
          413,
          'BATCH_TOO_LARGE',
          'Divida esta operação em lotes menores.',
        );
      for (const id of changed) {
        const item = next.get(id);
        if (item) transaction.put('crmRecords', id, item);
        else transaction.remove('crmRecords', id);
      }
      for (const file of fileLinks) transaction.put('crmFiles', file.id, file.metadata);
      for (const notification of notifications)
        transaction.put('crmNotifications', notification.id, notification);
      transaction.put('crmMeta', 'head', { epoch, revision });
      appendAudit(
        transaction,
        auditEntry(context, context.operation ?? 'workspace.commit', 'committed', {
          revision,
          count: changed.length,
        }),
      );
      transaction.put('crmJournal', String(revision).padStart(16, '0'), {
        revision,
        changed,
        citizensChanged: [
          ...new Set(
            changed.flatMap((id) => {
              const item = next.get(id) ?? previous.records.get(id);
              return item && ['crm.citizens', 'crm.profileEdits'].includes(item.group)
                ? [item.key]
                : [];
            }),
          ),
        ],
        expiresAt,
      });
      const confirmedResult = finalizeResult ? finalizeResult(result, { epoch, revision }) : result;
      if (Buffer.byteLength(JSON.stringify(confirmedResult ?? null)) > 700_000)
        throw new ApplicationError(
          413,
          'RESULT_TOO_LARGE',
          'O resultado desta operação excede o tamanho permitido.',
        );
      transaction.put('crmReceipts', this.receiptId(context, requestId), {
        fingerprint,
        result: confirmedResult ?? null,
        revision,
        expiresAt,
      });
      return { result: confirmedResult ?? null, epoch, revision, applied: true };
    });
    if (committed.applied && !previous.scope)
      this.cache = { state, records: next, epoch: committed.epoch, revision: committed.revision };
    return { result: committed.result, revision: committed.revision };
  }

  private receiptId(context: RequestContext, requestId: string): string {
    return createHash('sha256').update(`${context.identity.id}:${requestId}`).digest('hex');
  }
}
