import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { RecordHistorySubject } from '../../../src/app/domain/contracts/record-history';
import type { AccessPermission } from '../../../src/app/domain/contracts/user-access';
import type { BackendOperation } from '../../../src/app/domain/contracts/backend-api';
import type { DatabaseTransaction } from '../ports/document-database';
import type { RequestContext } from './access';
import { recordId, type StateRecord } from './state-records';
import { ApplicationError } from './error';
import { operationPermission } from './security';

export interface HistoryPatch {
  readonly id: string;
  readonly before: StateRecord | null;
  readonly after: StateRecord | null;
  readonly display?: { readonly before: unknown; readonly after: unknown };
  readonly hideDetails?: boolean;
}
export interface StoredHistoryEvent {
  readonly category: 'record-edit';
  readonly id: string;
  readonly summary: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly createdAt: string;
  readonly revision: number;
  readonly epoch: string;
  readonly operation: BackendOperation | null;
  readonly revertsEventId: string | null;
  readonly revertsSummary: string | null;
  readonly revertsActorName: string | null;
  readonly revertsCreatedAt: string | null;
  readonly subjects: readonly RecordHistorySubject[];
  readonly permissions: readonly AccessPermission[];
  readonly modules: readonly AccessPermission[];
  readonly patchIds: readonly string[];
  readonly referenceNames: Readonly<Record<string, string>>;
}
export const subjectPrefix = (subject: RecordHistorySubject): string =>
  createHash('sha256')
    .update(JSON.stringify([subject.kind, subject.id]))
    .digest('hex') + '-';
export const plain = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const immutableGroup = (group: string): boolean =>
  group === 'crm.taskHistory' ||
  group.startsWith('crm.registration.') ||
  /^crm\.requestExtras\.[^.]+\.changes$/u.test(group);
const ignoreField = (field: string): boolean => field === 'history';
export const isEditPatch = (patch: HistoryPatch): boolean =>
  ['crm.citizens', 'crm.profileEdits', 'crm.requests', 'crm.requestExtras'].includes(
    (patch.after ?? patch.before)!.group,
  );

/** Compara folhas; listas sem IDs estáveis são uma unidade para não trocar itens por posição. */
export function inverseValue(current: unknown, before: unknown, after: unknown): unknown {
  if (isDeepStrictEqual(before, after)) return structuredClone(current);
  if (plain(before) && plain(after) && plain(current)) {
    const restored = structuredClone(current);
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (ignoreField(key) || isDeepStrictEqual(before[key], after[key])) continue;
      const value = inverseValue(current[key], before[key], after[key]);
      if (value === undefined) delete restored[key];
      else restored[key] = value;
    }
    return restored;
  }
  if (!isDeepStrictEqual(current, after))
    throw new ApplicationError(
      409,
      'HISTORY_CONFLICT',
      'Há alterações posteriores nos mesmos dados. Reverta essas alterações primeiro ou edite o registro.',
    );
  return structuredClone(before);
}

const editOperations = new Set<string>([
  'updateCitizen',
  'correctCitizenAddress',
  'saveObservations',
  'saveCabinetRating',
  'addCategory',
  'removeCategory',
  'saveRequest',
  'assignRequestDepartment',
  'createAndAssignDepartment',
  'assignRequestPattern',
]);
export function isRecordEdit(event: StoredHistoryEvent): boolean {
  return (
    event.category === 'record-edit' ||
    (!!event.operation &&
      editOperations.has(event.operation) &&
      !['Solicitação cadastrada', 'Munícipe cadastrado'].includes(event.summary))
  );
}

const summaries: Partial<Record<BackendOperation, string>> = {
  updateCitizen: 'Dados do munícipe editados',
  correctCitizenAddress: 'Endereço do munícipe corrigido',
  saveObservations: 'Observações editadas',
  saveCabinetRating: 'Avaliação do gabinete editada',
  addCategory: 'Categorias editadas',
  removeCategory: 'Categorias editadas',
  saveRequest: 'Dados da solicitação editados',
  assignRequestDepartment: 'Departamento editado',
  createAndAssignDepartment: 'Departamento editado',
  assignRequestPattern: 'Padrão de solicitação editado',
  revertRecordHistory: 'Edição revertida',
};

function subjectFor(record: StateRecord): RecordHistorySubject | null {
  if (['crm.citizens', 'crm.profileEdits'].includes(record.group))
    return { kind: 'citizen', id: record.key };
  if (record.group === 'crm.requests' || record.group === 'crm.requestExtras')
    return { kind: 'request', id: record.key };
  const parts = record.group.split('.');
  if (parts[0] === 'crm' && parts[1] === 'requestExtras') return { kind: 'request', id: parts[2] };
  if (parts[0] === 'crm' && parts[1] === 'contacts') return { kind: 'citizen', id: parts[2] };
  if (parts[0] === 'crm' && parts[1] === 'requestContacts')
    return { kind: 'request', id: parts[2] };
  return null;
}

/** Histórico funcional imutável, gravado na mesma transação das alterações reais. */
export async function appendRecordHistory(
  transaction: DatabaseTransaction,
  context: RequestContext,
  before: ReadonlyMap<string, StateRecord>,
  after: ReadonlyMap<string, StateRecord>,
  changed: readonly string[],
  epoch: string,
  revision: number,
): Promise<number> {
  if (context.operation === 'addCitizenCategories') {
    const groups = new Map<string, string[]>();
    for (const id of changed) {
      const record = after.get(id) ?? before.get(id);
      if (!record || !['crm.citizens', 'crm.profileEdits'].includes(record.group)) continue;
      groups.set(record.key, [...(groups.get(record.key) ?? []), id]);
    }
    const writes = await Promise.all(
      [...groups].map(([id, changes]) =>
        appendRecordHistory(
          transaction,
          { ...context, operation: 'addCategory', resourceIds: [id] },
          before,
          after,
          changes,
          epoch,
          revision,
        ),
      ),
    );
    return writes.reduce((total, count) => total + count, 0);
  }
  if (
    !context.operation ||
    (!editOperations.has(context.operation) &&
      !(context.operation === 'revertRecordHistory' && context.historyReverts))
  )
    return 0;
  if (
    context.operation === 'saveRequest' &&
    changed.some((id) => !before.get(id) && after.get(id)?.group === 'crm.requests')
  )
    return 0;
  const patches: HistoryPatch[] = [];
  const citizenDisplay = new Set<string>();
  const effective = (records: ReadonlyMap<string, StateRecord>, id: string): unknown => {
    const root = records.get(recordId('crm.citizens', id))?.value;
    const edits = records.get(recordId('crm.profileEdits', id))?.value;
    return plain(root) ? { ...root, ...(plain(edits) ? edits : {}) } : edits;
  };
  const subjects = new Map<string, RecordHistorySubject>();
  for (const id of changed) {
    const previous = before.get(id) ?? null;
    const next = after.get(id) ?? null;
    const record = next ?? previous!;
    if (
      immutableGroup(record.group) ||
      !['crm.citizens', 'crm.profileEdits', 'crm.requests', 'crm.requestExtras'].includes(
        record.group,
      ) ||
      isDeepStrictEqual(previous, next)
    )
      continue;
    let display: HistoryPatch['display'];
    let hideDetails = false;
    if (['crm.citizens', 'crm.profileEdits'].includes(record.group)) {
      display = {
        before: effective(before, record.key) ?? null,
        after: effective(after, record.key) ?? null,
      };
      hideDetails =
        citizenDisplay.has(record.key) || isDeepStrictEqual(display.before, display.after);
      citizenDisplay.add(record.key);
    }
    patches.push({
      id,
      before: previous,
      after: next,
      ...(display ? { display } : {}),
      ...(hideDetails ? { hideDetails } : {}),
    });
    if (hideDetails && display && isDeepStrictEqual(display.before, display.after)) continue;
    const subject = subjectFor(record);
    if (subject && !record.empty) subjects.set(subjectPrefix(subject), subject);
  }
  if (!subjects.size) return 0;
  const modules: AccessPermission[] = [
    ...new Set(
      [...subjects.values()].map((subject): AccessPermission =>
        subject.kind === 'citizen' ? 'citizens.access' : 'requests.access',
      ),
    ),
  ];
  const id = `${String(revision).padStart(16, '0')}-${randomUUID()}`;
  const groups: HistoryPatch[][] = [];
  let current: HistoryPatch[] = [];
  let bytes = 0;
  for (const patch of patches) {
    const size = Buffer.byteLength(JSON.stringify(patch));
    if (size > 800_000)
      throw new ApplicationError(
        413,
        'HISTORY_TOO_LARGE',
        'Esta alteração é extensa demais. Divida o conteúdo antes de salvar.',
      );
    if (bytes + size > 800_000 && current.length) {
      groups.push(current);
      current = [];
      bytes = 0;
    }
    current.push(patch);
    bytes += size;
  }
  if (current.length) groups.push(current);
  const referenceNames: Record<string, string> = {};
  const references = new Set<string>();
  const findReferences = (value: unknown, key = ''): void => {
    if (typeof value === 'string' && (key === 'id' || key.endsWith('Id') || key.endsWith('Ids')))
      references.add(value);
    else if (Array.isArray(value)) value.forEach((item) => findReferences(item, key));
    else if (plain(value))
      for (const [field, item] of Object.entries(value)) findReferences(item, field);
  };
  patches.forEach((patch) => {
    findReferences(patch.before?.value);
    findReferences(patch.after?.value);
  });
  for (const user of context.users)
    if (references.has(user.id)) referenceNames[user.id] = user.name;
  for (const record of [...before.values(), ...after.values()]) {
    if (!plain(record.value)) continue;
    const value = plain(record.value['record']) ? record.value['record'] : record.value;
    const name = value['name'] ?? value['title'];
    if (typeof value['id'] === 'string' && references.has(value['id']) && typeof name === 'string')
      referenceNames[value['id']] = name;
  }
  const required = context.operation ? operationPermission(context.operation) : 'records.write';
  const event: StoredHistoryEvent = {
    category: 'record-edit',
    referenceNames,
    id,
    revision,
    epoch,
    createdAt: new Date().toISOString(),
    actorId: context.actor.id,
    actorName: context.actor.name,
    revertsSummary: context.historyOriginal?.summary ?? null,
    revertsActorName: context.historyOriginal?.actorName ?? null,
    revertsCreatedAt: context.historyOriginal?.createdAt ?? null,
    summary: context.historyReverts
      ? 'Edição revertida'
      : patches.some((patch) => !patch.before && patch.after?.group === 'crm.citizens')
        ? 'Munícipe cadastrado'
        : patches.some((patch) => !patch.before && patch.after?.group === 'crm.requests')
          ? 'Solicitação cadastrada'
          : (context.operation && summaries[context.operation]) || 'Registro atualizado',
    operation: context.operation ?? null,
    revertsEventId: context.historyReverts ?? null,
    modules,
    subjects: [...subjects.values()],
    permissions: [
      ...new Set([...(required ? [required] : []), ...(context.additionalPermissions ?? [])]),
    ],
    patchIds: groups.map((_, index) => `${id}-${String(index).padStart(4, '0')}`),
  };
  const heads = await Promise.all(
    [...subjects.keys()].map((prefix) =>
      transaction.get<{ total: number }>('crmRecordHistoryHeads', prefix),
    ),
  );
  const writes = 1 + groups.length + subjects.size * 2;
  if (changed.length + writes > 400)
    throw new ApplicationError(
      413,
      'HISTORY_TOO_LARGE',
      'Esta operação altera registros demais. Divida a operação.',
    );
  transaction.put('crmRecordHistoryEvents', id, event);
  groups.forEach((patches, index) =>
    transaction.put('crmRecordHistoryPatches', event.patchIds[index], { patches }),
  );
  let index = 0;
  for (const [prefix, subject] of subjects) {
    transaction.put('crmRecordHistory', prefix + id, { ...event, subject });
    transaction.put('crmRecordHistoryHeads', prefix, {
      total: (heads[index++]?.total ?? 0) + 1,
      lastEventId: id,
      revision,
    });
  }
  return writes;
}
