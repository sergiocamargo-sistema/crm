import { ApplicationError } from './error';
import { hasCitizenInteractionFilter } from '../../../src/app/domain/citizen-interaction-filter';
import { ListQueryCandidates } from './list-query-candidates';
import type { CitizenListQuery } from '../../../src/app/features/citizens/models/citizen-list';
import type { RequestListQuery } from '../../../src/app/features/requests/models/request-list';
import type { Department } from '../../../src/app/features/requests/models/request-detail';
import type { RequestDetailSection } from '../../../src/app/domain/contracts/request-screen';
import type { CitizenActivitySection } from '../../../src/app/domain/contracts/citizen-profile';
import { reportDayWindow } from '../../../src/app/features/reports/models/work-hours';
import type { WorkHoursQuery } from '../../../src/app/domain/contracts/work-hours-data';
import { kanbanCardStats, type KanbanCardStats } from './kanban-card-stats';
import { textReferenceTarget } from '../../../src/app/domain/text-reference-target';
import { recordId } from './state-records';
import { TASK_VERSION, HAS_TASKS } from './performance-projections';
import type { ApiInvocation } from '../../../src/app/domain/contracts/backend-api';
import type {
  CitizenDetail,
  CitizenInteraction,
  CitizenRequest,
} from '../../../src/app/features/citizens/models/citizen-detail';
import type {
  RequestAwareness,
  RequestExtras,
} from '../../../src/app/features/requests/models/request-detail';
import type { AutomationRun } from '../../../src/app/features/automations/models/automation';
import type { Task } from '../../../src/app/core/models/task';
import type { DatabaseQuery } from '../ports/document-database';
import type { WorkspaceRecords, WorkspaceScope } from './workspace-records';
import { citizenRegistrationScope, requestCreationScope } from './workspace-import-scope';

const citizens = 'crm.citizens';
const profileEdits = 'crm.profileEdits';
const requests = 'crm.requests';
const requestExtras = 'crm.requestExtras';
const contacts = 'crm.contacts';
const requestContacts = 'crm.requestContacts';
const departments = 'crm.departments';
const taskLabels = 'crm.taskLabels';
const taskHistory = 'crm.taskHistory';
const independentTasks = 'crm.independentTasks';
const kanbanColumns = 'crm.kanbanColumns';
const requestPatterns = 'crm.requestPatterns';
const categoryCatalog = 'crm.categoryCatalog';
const rules = 'crm.automation.rules';
const sets = 'crm.automation.sets';
const templates = 'crm.automation.templates';
const runs = 'crm.automation.runs';

type Filter = NonNullable<DatabaseQuery['filters']>[number];
type RequestChild = 'awareness' | 'attachments' | 'changes' | 'comments' | 'tasks';
interface RequestEntry {
  readonly citizenId: string | null;
  readonly record: CitizenRequest;
}

const equals = (field: string, value: Filter['value']): Filter => ({
  field,
  operator: 'equals',
  value,
});

function findChildren(records: WorkspaceRecords, group: string, ...filters: Filter[]) {
  return records.find(
    [
      { field: 'group', operator: 'greater-than', value: `${group}.` },
      { field: 'group', operator: 'at-most', value: `${group}/` },
      ...filters,
    ],
    { order: { field: 'group', direction: 'ascending' } },
  );
}

async function forEach<T>(
  items: Iterable<T>,
  action: (item: T) => Promise<unknown>,
): Promise<void> {
  const unique = [...new Set(items)];
  for (let from = 0; from < unique.length; from += 25) {
    await Promise.all(unique.slice(from, from + 25).map(action));
  }
}

async function lastRecord(records: WorkspaceRecords, group: string): Promise<void> {
  await records.find([equals('group', group)], {
    order: { field: 'position', direction: 'descending' },
    limit: 1,
  });
}

const requestGroup = (id: string, child: RequestChild) => `${requestExtras}.${id}.${child}`;

async function loadRequestParts(
  records: WorkspaceRecords,
  id: string,
  ...parts: RequestChild[]
): Promise<void> {
  const extras = await records.one<Partial<RequestExtras>>(requestExtras, id);
  if (extras) {
    // O encoder guarda coleções vazias na metadata e coleções com itens em documentos filhos.
    await records.groups(
      ...parts.filter((part) => extras[part] === undefined).map((part) => requestGroup(id, part)),
    );
  }
}

async function loadRequestAwareness(
  records: WorkspaceRecords,
  id: string,
): Promise<readonly RequestAwareness[]> {
  const extras = await records.one<Partial<RequestExtras>>(requestExtras, id);
  if (!extras) return [];
  return extras.awareness ?? records.group<RequestAwareness>(requestGroup(id, 'awareness'));
}

export async function loadCitizenProfile(
  records: WorkspaceRecords,
  id: string,
): Promise<CitizenDetail | null> {
  const [person] = await Promise.all([
    records.one<CitizenDetail>(citizens, id),
    records.one(profileEdits, id),
  ]);
  return person;
}

async function loadCitizenForEdit(records: WorkspaceRecords, id: string): Promise<void> {
  const [person] = await Promise.all([
    loadCitizenProfile(records, id),
    records.one('config', 'registrationConfiguration'),
  ]);
  if (person?.referrerId) await records.one(citizens, person.referrerId);
}

async function loadCitizenDetail(records: WorkspaceRecords, id: string) {
  const person = await loadCitizenProfile(records, id);
  if (!person) return [];
  const [ownedRequests] = await Promise.all([
    records.group<RequestEntry>(requests, [equals('value.citizenId', id)]),
    records.group(`${contacts}.${id}`),
    records.group(departments),
    person.referrerId ? records.one(citizens, person.referrerId) : null,
  ]);
  await forEach(
    ownedRequests.map(({ record }) => record.id),
    (requestId) => records.one(requestExtras, requestId),
  );
  return ownedRequests;
}

/** A ficha usa a metadata das solicitações somente para resolver o departamento. */
async function loadCitizenDetailRead(records: WorkspaceRecords, id: string): Promise<void> {
  const [person, ownedRequests] = await Promise.all([
    loadCitizenProfile(records, id),
    records.group<RequestEntry>(requests, [equals('value.citizenId', id)]),
    records.group(`${contacts}.${id}`),
    records.group(departments),
  ]);
  if (!person) return;
  await Promise.all([
    records.many(
      requestExtras,
      ownedRequests.map(({ record }) => record.id),
      ['departmentId'],
    ),
    person.referrerId ? records.many(citizens, [person.referrerId], ['id', 'name']) : null,
  ]);
}

async function loadRequestActivity(
  records: WorkspaceRecords,
  id: string,
  compact = false,
): Promise<boolean> {
  const entry = await records.one<RequestEntry>(requests, id);
  if (!entry) return false;
  await Promise.all([
    records.one(requestExtras, id),
    records.group(departments),
    entry.citizenId
      ? compact
        ? records.many(
            citizens,
            [entry.citizenId],
            ['id', 'name', 'initials', 'neighborhood', 'phone', 'interactions'],
          )
        : loadCitizenDetail(records, entry.citizenId)
      : null,
    records.group(`${requestContacts}.${id}`),
    findChildren(records, contacts, equals('value.requestId', id)),
  ]);
  return true;
}

async function loadRequestWorkspace(records: WorkspaceRecords, id: string): Promise<void> {
  if (!(await loadRequestActivity(records, id))) return;
  const [awareness] = await Promise.all([
    loadRequestAwareness(records, id),
    loadRequestParts(records, id, 'attachments', 'changes', 'comments', 'tasks'),
    records.group(runs, [equals('value.requestId', id)]),
  ]);
  await forEach(
    awareness.map(({ citizenId }) => citizenId),
    (citizenId) => records.one(citizens, citizenId),
  );
}

const timelineRequestFields = [
  'citizenId',
  'record.id',
  'record.title',
  'record.protocol',
  'record.department',
  'record.description',
  'record.createdBy',
  'record.createdAt',
  'record.direction',
  'record.history',
];
const timelineParts = {
  attachments: ['id', 'name', 'kind', 'author', 'createdAt', 'taskId'],
  tasks: ['id', 'title', 'description', 'createdBy', 'createdAt'],
  comments: ['id', 'text', 'author', 'createdAt', 'taskId', 'parentId'],
  changes: ['id', 'title', 'description', 'author', 'occurredAt', 'type', 'taskId'],
} as const;

/** Recorte exclusivo da timeline: não reconstrói fichas/workspaces vinculados para ciência. */
async function loadCitizenTimeline(records: WorkspaceRecords, id: string): Promise<void> {
  const [people, ownedRecords, links] = await Promise.all([
    // Só existência e contatos inline legados são usados pelo domínio nessa consulta.
    records.many<CitizenDetail>(citizens, [id], ['id', 'interactions']),
    records.find([equals('group', requests), equals('value.citizenId', id)], {
      select: [...stateFields, ...timelineRequestFields.map((field) => `value.${field}`)],
    }),
    findChildren(records, requestExtras, equals('value.citizenId', id)),
    records.group(`${contacts}.${id}`),
    records.group(departments),
  ]);
  if (!people.length) return;
  const ownedIds = ownedRecords.filter((record) => !record.empty).map((record) => record.key);
  const owned = new Set(ownedIds);
  const linkedIds = [
    ...new Set(
      links.flatMap(({ group }) => {
        const [, , requestId, part] = group.split('.');
        return part === 'awareness' && !owned.has(requestId) ? [requestId] : [];
      }),
    ),
  ];
  await Promise.all([
    records.many(requestExtras, ownedIds, [
      'departmentId',
      'awareness',
      ...Object.keys(timelineParts),
    ]),
    // Para ciência, o evento usa apenas o título, protocolo, departamento e vínculo.
    records.many(requests, linkedIds, [
      'record.id',
      'record.title',
      'record.protocol',
      'record.department',
    ]),
    records.many(requestExtras, linkedIds, ['departmentId', 'awareness']),
  ]);
  await forEach(ownedIds, async (requestId) => {
    const extras = await records.one<Partial<RequestExtras>>(requestExtras, requestId);
    if (!extras) return;
    await Promise.all(
      (Object.keys(timelineParts) as (keyof typeof timelineParts)[]).map((part) =>
        extras[part] === undefined
          ? records.find([equals('group', requestGroup(requestId, part))], {
              select: [...stateFields, ...timelineParts[part].map((field) => `value.${field}`)],
            })
          : null,
      ),
    );
  });
}

async function loadContactRequest(
  records: WorkspaceRecords,
  contact: CitizenInteraction | undefined,
): Promise<void> {
  if (!contact?.requestId) return;
  await Promise.all([
    records.one(requests, contact.requestId),
    records.many(requestExtras, [contact.requestId], ['departmentId']),
    records.group(departments),
  ]);
}

async function loadActivity(
  records: WorkspaceRecords,
  kind: 'request' | 'interaction' | 'conversation' | 'appointment',
  id: string,
): Promise<void> {
  if (kind === 'request') {
    await loadRequestActivity(records, id, true);
    return;
  }
  if (kind !== 'appointment') {
    const [personContacts, standaloneContacts] = await Promise.all([
      findChildren(records, contacts, equals('key', id)),
      findChildren(records, requestContacts, equals('key', id)),
    ]);
    const matchingContact = personContacts[0];
    if (matchingContact) {
      await Promise.all([
        records.many(
          citizens,
          [matchingContact.group.slice(contacts.length + 1)],
          ['id', 'name', 'initials', 'neighborhood', 'phone'],
        ),
        loadContactRequest(records, matchingContact.value as CitizenInteraction),
      ]);
      return;
    }
    const standalone = standaloneContacts[0];
    if (standalone) {
      await loadRequestActivity(records, standalone.group.slice(requestContacts.length + 1), true);
      return;
    }
  }
  // Agendamentos e contatos antigos podem existir dentro do documento do munícipe.
  const people = (
    await records.find([equals('group', citizens)], {
      select: [
        ...stateFields,
        'value.id',
        kind === 'appointment' ? 'value.appointments' : 'value.interactions',
      ],
    })
  )
    .filter((record) => !record.empty)
    .map((record) => record.value as CitizenDetail);
  const owner = people.find((person) =>
    (kind === 'appointment' ? (person.appointments ?? []) : (person.interactions ?? [])).some(
      (item) => item.id === id,
    ),
  );
  if (owner)
    await Promise.all([
      records.many(citizens, [owner.id], ['id', 'name', 'initials', 'neighborhood', 'phone']),
      kind === 'appointment'
        ? null
        : loadContactRequest(
            records,
            owner.interactions.find((item) => item.id === id),
          ),
    ]);
}

const citizenListFields = [
  'id',
  'name',
  'initials',
  'neighborhood',
  'phone',
  'photos',
  'phones',
  'socialLinks',
  'categories',
];

async function loadCitizenList(records: WorkspaceRecords, query: CitizenListQuery): Promise<void> {
  const text = !!query.query.trim();
  const needsInteractions =
    query.order === 'recent' || hasCitizenInteractionFilter(query.interactions);
  const needsDepartments = !!(
    query.includedDepartmentIds.length || query.excludedDepartmentIds.length
  );
  const needsRequests = needsDepartments || query.requestStatuses.length > 0;
  const fields = [
    ...citizenListFields,
    'birthDate',
    'cabinetRating',
    'whatsappCommunicationsOptOut',
    ...(text ? ['cra', 'observations'] : []),
    ...(needsInteractions ? ['interactions'] : []),
  ];
  await Promise.all([
    records.find([equals('group', citizens)], {
      select: [...stateFields, ...fields.map((field) => `value.${field}`)],
    }),
    records.find([equals('group', profileEdits)], {
      select: [
        ...stateFields,
        'value.categories',
        'value.cabinetRating',
        ...(text ? ['value.observations'] : []),
      ],
    }),
    records.groups(departments, categoryCatalog),
    needsRequests
      ? records.find([equals('group', requests)], {
          select: [...stateFields, 'value.citizenId', 'value.record.id', 'value.record.status'],
        })
      : null,
    needsDepartments
      ? records.find([equals('group', requestExtras)], {
          select: [...stateFields, 'value.departmentId'],
        })
      : null,
    needsInteractions
      ? records.find(
          [
            { field: 'group', operator: 'greater-than', value: `${contacts}.` },
            { field: 'group', operator: 'at-most', value: `${contacts}/` },
          ],
          {
            order: { field: 'group', direction: 'ascending' },
            select: [...stateFields, 'value.type', 'value.occurredAt'],
          },
        )
      : null,
  ]);
}

async function manyBatches<T>(
  records: WorkspaceRecords,
  group: string,
  ids: readonly string[],
  fields: readonly string[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const result: T[] = [];
  for (let from = 0; from < unique.length; from += 200)
    result.push(...(await records.many<T>(group, unique.slice(from, from + 200), fields)));
  return result;
}

async function inBatches(
  records: WorkspaceRecords,
  field: string,
  values: readonly string[],
  filters: NonNullable<DatabaseQuery['filters']>,
  fields: readonly string[],
): Promise<void> {
  const unique = [...new Set(values)];
  for (let from = 0; from < unique.length; from += 25)
    await records.find(
      [...filters, { field, operator: 'in', value: unique.slice(from, from + 25) }],
      { select: [...stateFields, ...fields.map((field) => `value.${field}`)] },
    );
}

async function compatibleCandidates(
  load: () => Promise<readonly string[] | undefined>,
): Promise<readonly string[] | undefined> {
  try {
    return await load();
  } catch (error: unknown) {
    const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
    if (code !== 9 && code !== 'failed-precondition') throw error;
    return undefined;
  }
}

export function citizenListPageScope(ids: readonly string[]): WorkspaceScope {
  return async (records) => {
    await Promise.all([
      manyBatches(records, citizens, ids, citizenListFields),
      manyBatches(records, profileEdits, ids, ['categories']),
    ]);
  };
}

export function citizenListQueryScope(
  query: CitizenListQuery,
  coverage: { all: boolean },
): WorkspaceScope {
  return async (records) => {
    const catalog = await records.group<Department>(departments);
    const ids = await compatibleCandidates(() =>
      new ListQueryCandidates(records.reader).citizens(query, catalog),
    );
    coverage.all = ids === undefined;
    const text = !!query.query.trim();
    const recent = query.order === 'recent' || hasCitizenInteractionFilter(query.interactions);
    const needsDepartments = !!(
      query.includedDepartmentIds.length || query.excludedDepartmentIds.length
    );
    const needsRequests = needsDepartments || query.requestStatuses.length > 0;
    const fields = [
      'id',
      'name',
      'neighborhood',
      'birthDate',
      'cabinetRating',
      'whatsappCommunicationsOptOut',
      'categories',
      ...(text
        ? ['cra', 'phones', 'observations']
        : query.onlyWhatsappCommunicationsOptOut
          ? ['phones']
          : []),
      ...(recent ? ['interactions'] : []),
    ];
    const editFields = ['categories', 'cabinetRating', ...(text ? ['observations'] : [])];
    await Promise.all([
      ids === undefined
        ? records.find([equals('group', citizens)], {
            select: [...stateFields, ...fields.map((field) => `value.${field}`)],
          })
        : manyBatches(records, citizens, ids, fields),
      ids === undefined
        ? records.find([equals('group', profileEdits)], {
            select: [...stateFields, ...editFields.map((field) => `value.${field}`)],
          })
        : manyBatches(records, profileEdits, ids, editFields),
      records.group(categoryCatalog),
      needsRequests
        ? ids === undefined
          ? records.find([equals('group', requests)], {
              select: [...stateFields, 'value.citizenId', 'value.record.id', 'value.record.status'],
            })
          : inBatches(
              records,
              'value.citizenId',
              ids,
              [equals('group', requests)],
              ['citizenId', 'record.id', 'record.status'],
            )
        : null,
      recent
        ? ids === undefined
          ? records.find(
              [
                { field: 'group', operator: 'greater-than', value: `${contacts}.` },
                { field: 'group', operator: 'at-most', value: `${contacts}/` },
              ],
              {
                order: { field: 'group', direction: 'ascending' },
                select: [...stateFields, 'value.type', 'value.occurredAt'],
              },
            )
          : inBatches(
              records,
              'group',
              ids.map((id) => `${contacts}.${id}`),
              [],
              ['type', 'occurredAt'],
            )
        : null,
    ]);
    if (needsDepartments) {
      const requestIds = [...records.records.values()]
        .filter((record) => record.group === requests && !record.empty)
        .map((record) => record.key);
      await manyBatches(records, requestExtras, requestIds, ['departmentId']);
    }
  };
}

const requestListFields = [
  'citizenId',
  'record.id',
  'record.title',
  'record.protocol',
  'record.status',
  'record.createdAt',
  'record.department',
  'record.address',
  'record.labelIds',
];
export const requestListPageFields = [
  'group',
  'key',
  'position',
  'empty',
  ...requestListFields.map((field) => `value.${field}`),
];

/** Projeção exclusiva de leitura para a listagem e sua busca. */
async function loadRequestList(
  records: WorkspaceRecords,
  searchText: string,
  paged = false,
): Promise<void> {
  const search = !!searchText.trim();
  const select = (group: string, fields: readonly string[]) =>
    records.find([equals('group', group)], {
      select: ['group', 'key', 'position', 'empty', ...fields.map((field) => `value.${field}`)],
    });
  const [, metadata] = await Promise.all([
    select(
      requests,
      !paged || search ? [...requestListFields, 'record.description'] : requestListFields,
    ),
    paged && !search
      ? select(requestExtras, ['departmentId'])
      : records.find([equals('group', requestExtras)]),
    select(citizens, ['id', 'name']),
    select(departments, ['id', 'name', 'parentId']),
    search ? select(taskLabels, ['id', 'name']) : null,
  ]);
  if (!search) return;
  // Comentários legados podem estar na metadata. Os demais estão nas coleções filhas.
  await forEach(
    metadata
      .filter(({ value }) => !!value && (value as Partial<RequestExtras>).comments === undefined)
      .map(({ key }) => key),
    (id) => select(requestGroup(id, 'comments'), ['text']),
  );
}

export function pagedRequestListScope(
  query: RequestListQuery,
  total: { value: number },
): WorkspaceScope {
  return async (records) => {
    const catalog = await records.group<Department>(departments);
    const candidates = new ListQueryCandidates(records.reader);
    const ids = await compatibleCandidates(() => candidates.requests(query, catalog));
    if (ids === undefined) {
      await loadRequestList(records, query.text, true);
      total.value = [...records.records.values()].filter(
        (record) => record.group === requests && !record.empty,
      ).length;
      return;
    }
    total.value = await candidates.countGroup(requests);
    const search = !!query.text.trim();
    const entries = await manyBatches<RequestEntry>(
      records,
      requests,
      ids,
      search ? [...requestListFields, 'record.description'] : requestListFields,
    );
    const requestIds = entries.map(({ record }) => record.id);
    await Promise.all([
      manyBatches<Partial<RequestExtras>>(
        records,
        requestExtras,
        requestIds,
        search ? ['departmentId', 'comments'] : ['departmentId'],
      ),
      manyBatches(
        records,
        citizens,
        entries.flatMap(({ citizenId }) => (citizenId ? [citizenId] : [])),
        ['id', 'name'],
      ),
      search ? records.group(taskLabels) : null,
    ]);
    if (search) {
      const modernIds = requestIds.filter((id) => {
        const record = records.records.get(recordId(requestExtras, id));
        return (
          record && !record.empty && (record.value as Partial<RequestExtras>).comments === undefined
        );
      });
      await inBatches(
        records,
        'group',
        modernIds.map((id) => requestGroup(id, 'comments')),
        [],
        ['text'],
      );
    }
  };
}

export function requestListPageScope(ids: readonly string[]): WorkspaceScope {
  return async (records) => {
    if (!ids.length) return;
    await Promise.all([
      records.many<RequestEntry>(requests, ids, requestListFields).then((entries) =>
        records.many(
          citizens,
          entries.flatMap(({ citizenId }) => (citizenId ? [citizenId] : [])),
          ['id', 'name'],
        ),
      ),
      records.many(requestExtras, ids, ['departmentId']),
      records.group(departments),
    ]);
  };
}

async function loadRequestCitizens(
  records: WorkspaceRecords,
  entries: readonly RequestEntry[],
): Promise<void> {
  await forEach(
    entries.flatMap(({ citizenId }) => (citizenId ? [citizenId] : [])),
    (id) => records.one(citizens, id),
  );
}

async function loadBoard(records: WorkspaceRecords, includeHistory: boolean): Promise<void> {
  const [entries] = await Promise.all([
    records.group<RequestEntry>(requests),
    records.groups(departments, taskLabels, kanbanColumns, requestExtras, independentTasks),
  ]);
  await Promise.all([
    loadRequestCitizens(records, entries),
    forEach(
      entries.map(({ record }) => record.id),
      (id) => loadRequestParts(records, id, 'tasks', 'comments', 'attachments'),
    ),
    findChildren(records, 'crm.taskComments'),
    findChildren(records, 'crm.taskAttachments'),
    includeHistory
      ? records.groups(taskHistory, 'crm.kanbanOrder.status', 'crm.kanbanOrder.custom')
      : null,
  ]);
}

const kanbanRequestFields = [
  'citizenId',
  'record.id',
  'record.title',
  'record.protocol',
  'record.department',
];
const stateFields = ['group', 'key', 'position', 'empty'];
const kanbanMetadataFields = [
  ...stateFields,
  'value.departmentId',
  'value.tasks',
  'value.comments',
  'value.attachments',
];

/** Catálogo leve, carregado apenas quando o editor precisa escolher uma solicitação. */
async function loadTaskRequestChoices(records: WorkspaceRecords): Promise<void> {
  const [requestRecords] = await Promise.all([
    records.find([equals('group', requests)], {
      select: [...stateFields, ...kanbanRequestFields.map((field) => `value.${field}`)],
    }),
    records.find([equals('group', requestExtras)], {
      select: [...stateFields, 'value.departmentId'],
    }),
    records.group(departments),
  ]);
  await records.many(
    citizens,
    requestRecords.flatMap((record) => {
      const entry = record.value as RequestEntry | null;
      return !record.empty && entry?.citizenId ? [entry.citizenId] : [];
    }),
    ['id', 'name'],
  );
}

/**
 * O codec mantém tasks: [] na metadata; só omite o campo quando existem filhos.
 * A leitura do quadro descobre esses pais sem reconstruir os atendimentos do acervo.
 * O contrato legado acrescenta o catálogo e o histórico para o relatório existente.
 */
async function taskMetadata(records: WorkspaceRecords) {
  const filters = [equals('group', requestExtras)];
  const reader = records.reader;
  if (reader.count) {
    try {
      const [total, indexed] = await Promise.all([
        reader.count('crmRecords', { filters }),
        reader.count('crmRecords', { filters: [...filters, equals(TASK_VERSION, 1)] }),
      ]);
      if (total === indexed)
        return records.find([...filters, equals(HAS_TASKS, true)], {
          select: [...stateFields, 'value.departmentId', 'value.tasks'],
        });
    } catch (error: unknown) {
      const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
      if (code !== 9 && code !== 'failed-precondition') throw error;
    }
  }
  return records.find(filters, { select: [...stateFields, 'value.departmentId', 'value.tasks'] });
}

async function readCardStats(
  records: WorkspaceRecords,
  taskId: string,
  requestId: string | null,
  stats?: Map<string, KanbanCardStats>,
  inline?: Partial<RequestExtras>,
): Promise<boolean> {
  if (!stats) return false;
  try {
    const value = await kanbanCardStats(records.reader, taskId, requestId, inline);
    if (!value) return false;
    stats.set(taskId, value);
    return true;
  } catch (error: unknown) {
    const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
    if (code !== 9 && code !== 'failed-precondition') throw error;
    return false;
  }
}

async function loadKanbanRead(
  records: WorkspaceRecords,
  legacy: boolean,
  stats?: Map<string, KanbanCardStats>,
): Promise<void> {
  const [requestRecords, metadata, tasks] = await Promise.all([
    legacy
      ? records.find([equals('group', requests)], {
          select: [...stateFields, ...kanbanRequestFields.map((field) => `value.${field}`)],
        })
      : null,
    legacy
      ? records.find([equals('group', requestExtras)], {
          select: [...stateFields, 'value.departmentId', 'value.tasks'],
        })
      : taskMetadata(records),
    records.group<Task>(independentTasks),
    records.groups(
      departments,
      taskLabels,
      kanbanColumns,
      'crm.kanbanOrder.status',
      'crm.kanbanOrder.custom',
      ...(legacy ? [taskHistory] : []),
    ),
  ]);
  const taskRequestIds = metadata
    .filter(
      (record) => !record.empty && (record.value as Partial<RequestExtras>).tasks?.length !== 0,
    )
    .map((record) => record.key);
  const entries = requestRecords
    ? requestRecords.filter((record) => !record.empty).map((record) => record.value as RequestEntry)
    : await records.many<RequestEntry>(requests, taskRequestIds, kanbanRequestFields);
  const ownersWithTasks = new Set(taskRequestIds);
  await Promise.all([
    records.many(
      citizens,
      entries.flatMap(({ citizenId }) => (citizenId ? [citizenId] : [])),
      ['id', 'name'],
    ),
    forEach(tasks, async (task) => {
      if (await readCardStats(records, task.id, null, stats)) return;
      await records.groups(`crm.taskComments.${task.id}`, `crm.taskAttachments.${task.id}`);
    }),
    forEach(
      entries.filter(({ record }) => ownersWithTasks.has(record.id)),
      async ({ record }) => {
        // Consultar novamente em vez de one/many: o registro já materializado contém
        // apenas a projeção de descoberta, que ainda não inclui dados inline legados.
        const [metadataRecord] = await records.find(
          [equals('group', requestExtras), equals('key', record.id)],
          { select: kanbanMetadataFields },
        );
        const extras = metadataRecord?.value as Partial<RequestExtras> | undefined;
        if (!extras) return;
        const requestTasks =
          extras.tasks ?? (await records.group<Task>(requestGroup(record.id, 'tasks')));
        await forEach(requestTasks, async (task) => {
          if (await readCardStats(records, task.id, record.id, stats, extras)) return;
          await Promise.all([
            extras.comments === undefined
              ? records.group(requestGroup(record.id, 'comments'), [
                  equals('value.taskId', task.id),
                ])
              : null,
            extras.attachments === undefined
              ? records.group(requestGroup(record.id, 'attachments'), [
                  equals('value.taskId', task.id),
                ])
              : null,
          ]);
        });
      },
    ),
  ]);
}

/** Último estado anterior por tarefa e transições do dia, sem percorrer todo o histórico. */
async function loadWorkHoursHistory(
  records: WorkspaceRecords,
  query?: WorkHoursQuery,
): Promise<void> {
  const select = [
    ...stateFields,
    'value.taskId',
    'value.occurredAt',
    'value.status',
    'value.assigneeIds',
  ];
  const full = () => records.find([equals('group', taskHistory)], { select });
  if (!query) {
    await full();
    return;
  }
  const window = reportDayWindow(query.day);
  if (!window) throw new Error('Informe um dia válido para o relatório.');
  const before = new Date(window.start - 1).toISOString();
  const until = new Date(window.end - 1).toISOString();
  try {
    await records.find(
      [
        equals('group', taskHistory),
        { field: 'value.occurredAt', operator: 'greater-than', value: before },
        { field: 'value.occurredAt', operator: 'at-most', value: until },
      ],
      { order: { field: 'value.occurredAt', direction: 'ascending' }, select },
    );
    const ids = new Set<string>();
    for (const record of records.records.values()) {
      if (record.empty) continue;
      if (
        record.group === independentTasks ||
        /^crm\.requestExtras\.[^.]+\.tasks$/u.test(record.group)
      )
        ids.add((record.value as Task).id);
      if (record.group === requestExtras)
        for (const task of (record.value as Partial<RequestExtras>).tasks ?? []) ids.add(task.id);
    }
    await forEach(ids, async (id) => {
      const rows = await records.reader.find<import('./state-records').StateRecord>('crmRecords', {
        filters: [
          equals('group', taskHistory),
          equals('value.taskId', id),
          { field: 'value.occurredAt', operator: 'at-most', value: before },
        ],
        order: { field: 'value.occurredAt', direction: 'descending' },
        secondaryOrder: { field: 'position', direction: 'descending' },
        limit: 1,
        select,
      });
      for (const row of rows) records.include(row.id, row.value, select);
    });
  } catch (error: unknown) {
    const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
    if (code !== 9 && code !== 'failed-precondition') throw error;
    await full();
  }
}

async function loadBoardRequest(records: WorkspaceRecords, requestId: string): Promise<void> {
  const entry = await records.one<RequestEntry>(requests, requestId);
  if (!entry) return;
  await Promise.all([
    loadRequestParts(records, requestId, 'tasks', 'comments', 'attachments'),
    entry.citizenId ? records.one(citizens, entry.citizenId) : null,
    records.group(departments),
  ]);
}

async function loadTask(records: WorkspaceRecords, id: string) {
  const task = await records.one<Task>(independentTasks, id);
  if (task) return { task, requestId: null };
  const matches = await findChildren(records, requestExtras, equals('key', id));
  const match = matches.find(({ group }) => group.endsWith('.tasks'));
  return match ? { task: match.value as Task, requestId: match.group.split('.')[2] } : null;
}

async function loadTaskCollaboration(
  records: WorkspaceRecords,
  id: string,
  includeHistory: boolean,
): Promise<void> {
  const match = await loadTask(records, id);
  if (!match) return;
  await Promise.all([
    includeHistory ? records.group(taskHistory, [equals('value.taskId', id)]) : null,
    match.requestId
      ? loadBoardRequest(records, match.requestId)
      : records.groups(`crm.taskComments.${id}`, `crm.taskAttachments.${id}`),
  ]);
}

export async function loadTaskEdit(
  records: WorkspaceRecords,
  id: string | null,
  draftRequestId?: string,
): Promise<void> {
  const match = id ? await loadTask(records, id) : null;
  const requestId = match?.requestId ?? draftRequestId;
  const [run] = await Promise.all([
    match?.task.automation?.runId
      ? records.one<AutomationRun>(runs, match.task.automation.runId)
      : null,
    records.groups(taskLabels, kanbanColumns),
    lastRecord(records, taskHistory),
    requestId ? loadBoardRequest(records, requestId) : null,
    draftRequestId && draftRequestId !== requestId
      ? loadBoardRequest(records, draftRequestId)
      : null,
    match?.requestId ? loadRequestParts(records, match.requestId, 'changes') : null,
    id === null && !requestId ? lastRecord(records, independentTasks) : null,
  ]);
  if (run) {
    if (run.requestId) await loadRequestParts(records, run.requestId, 'tasks');
    else await records.group(independentTasks);
  }
}

async function loadInteractionAutomation(
  records: WorkspaceRecords,
  requestId: string | null,
): Promise<void> {
  await Promise.all([
    records.groups(templates, sets, rules, runs, taskLabels, kanbanColumns),
    lastRecord(records, taskHistory),
    requestId ? loadRequestParts(records, requestId, 'tasks') : records.group(independentTasks),
  ]);
}

const requestHeaderFields = [
  ...requestListFields,
  'record.description',
  'record.createdBy',
  'record.direction',
  'record.dueAt',
  'record.priority',
];

async function projectedRequestParts(
  records: WorkspaceRecords,
  id: string,
  parts: Partial<Record<RequestChild, readonly string[] | null>>,
): Promise<Partial<RequestExtras> | null> {
  const [extras] = await records.many<Partial<RequestExtras>>(
    requestExtras,
    [id],
    ['departmentId', 'patternId', ...Object.keys(parts)],
  );
  if (!extras) return null;
  await Promise.all(
    Object.entries(parts).map(([part, fields]) =>
      extras[part as RequestChild] === undefined
        ? records.find(
            [equals('group', requestGroup(id, part as RequestChild))],
            fields ? { select: [...stateFields, ...fields.map((field) => `value.${field}`)] } : {},
          )
        : null,
    ),
  );
  return extras;
}

async function requestScreenScope(
  records: WorkspaceRecords,
  id: string,
  section?: RequestDetailSection,
): Promise<void> {
  const [entry] = await records.many<RequestEntry>(
    requests,
    [id],
    section === 'timeline' ? [...requestHeaderFields, 'record.history'] : requestHeaderFields,
  );
  if (!entry) return;
  if (!section) {
    await Promise.all([
      projectedRequestParts(records, id, {
        tasks: ['id', 'completedAt'],
        comments: ['id'],
        attachments: ['id'],
      }),
      records.group(departments),
      entry.citizenId
        ? records.many(
            citizens,
            [entry.citizenId],
            [
              'id',
              'name',
              'address',
              'neighborhood',
              'cra',
              'photos',
              'observations',
              'interactions',
            ],
          )
        : null,
      entry.citizenId ? records.many(profileEdits, [entry.citizenId], ['observations']) : null,
      records.find([equals('group', `${requestContacts}.${id}`)], {
        select: [...stateFields, 'value.id', 'value.type', 'value.requestId'],
      }),
      records.find(
        [
          { field: 'group', operator: 'greater-than', value: `${contacts}.` },
          { field: 'group', operator: 'at-most', value: `${contacts}/` },
          equals('value.requestId', id),
        ],
        {
          order: { field: 'group', direction: 'ascending' },
          select: [...stateFields, 'value.id', 'value.type', 'value.requestId'],
        },
      ),
    ]);
    return;
  }
  const parts: Partial<Record<RequestChild, readonly string[] | null>> =
    section === 'tasks'
      ? { tasks: null }
      : section === 'attachments'
        ? { attachments: null }
        : section === 'awareness'
          ? { awareness: null }
          : section === 'comments'
            ? { comments: null, tasks: null }
            : section === 'timeline'
              ? {
                  tasks: null,
                  comments: null,
                  changes: null,
                  attachments: timelineParts.attachments,
                }
              : {};
  const extras = await projectedRequestParts(records, id, parts);
  if (!extras) return;
  await records.group(departments);
  if (section === 'tasks') await records.group(runs, [equals('value.requestId', id)]);
  if (section === 'awareness') {
    const links =
      extras.awareness ?? (await records.group<RequestAwareness>(requestGroup(id, 'awareness')));
    await records.many(
      citizens,
      links.map((link) => link.citizenId),
      ['id', 'name', 'initials', 'neighborhood', 'phone'],
    );
  }
  if (section === 'timeline' || section === 'interactions') {
    await Promise.all([
      entry.citizenId ? records.many(citizens, [entry.citizenId], ['id', 'interactions']) : null,
      records.group(`${requestContacts}.${id}`),
      findChildren(records, contacts, equals('value.requestId', id)),
    ]);
  }
}

export function citizenActivityScope(id: string, section?: CitizenActivitySection): WorkspaceScope {
  return async (records) => {
    const fields = [
      'id',
      ...(!section || section === 'appointments' ? ['appointments'] : []),
      ...(!section || section === 'interactions' || section === 'conversations'
        ? ['interactions']
        : []),
    ];
    await records.many(citizens, [id], fields);
    await Promise.all([
      !section || section === 'requests'
        ? records.find([equals('group', requests), equals('value.citizenId', id)], {
            select: [
              ...stateFields,
              'value.citizenId',
              'value.record.id',
              'value.record.title',
              'value.record.status',
            ],
          })
        : null,
      !section || section === 'interactions' || section === 'conversations'
        ? records.find([equals('group', `${contacts}.${id}`)], {
            select: [
              ...stateFields,
              'value.id',
              'value.type',
              'value.title',
              'value.occurredAt',
              'value.requestId',
              'value.conversation.status',
            ],
          })
        : null,
    ]);
  };
}

export function operationScope(invocation: ApiInvocation): WorkspaceScope | undefined {
  const { operation, args } = invocation;
  switch (operation) {
    case 'createCitizen':
      return citizenRegistrationScope(args[0]);
    case 'createRequest':
      return requestCreationScope(args[0], args[1].occurredAt);
    case 'updateCitizen':
      return async (records) => {
        await Promise.all([
          citizenRegistrationScope(args[1])(records),
          records.one(profileEdits, args[0]),
        ]);
      };
    case 'registerContact':
      return async (records) => {
        const requestId = args[1].requestId ?? null;
        await Promise.all([
          records.one(citizens, args[0]),
          records.group(`${contacts}.${args[0]}`),
          requestId ? records.one(requests, requestId) : null,
          loadInteractionAutomation(records, requestId),
        ]);
      };
    case 'registerRequestContact':
      return async (records) => {
        const entry = await records.one<RequestEntry>(requests, args[0]);
        await Promise.all([
          records.group(departments),
          loadInteractionAutomation(records, args[0]),
          entry?.citizenId ? records.one(citizens, entry.citizenId) : null,
          entry?.citizenId ? records.group(`${contacts}.${entry.citizenId}`) : null,
          records.group(`${requestContacts}.${args[0]}`),
        ]);
      };
    case 'startRequestAutomation':
      return async (records) => {
        await Promise.all([
          records.one(requests, args[0]),
          loadInteractionAutomation(records, args[0]),
        ]);
      };
    case 'retryAutomationRun':
      return async (records) => {
        const run = await records.one<AutomationRun>(runs, args[0]);
        if (!run) return;
        await Promise.all([
          records.groups(taskLabels, kanbanColumns),
          lastRecord(records, taskHistory),
          run.requestId
            ? loadRequestParts(records, run.requestId, 'tasks')
            : records.group(independentTasks),
        ]);
      };
    case 'saveAutomationTemplate':
      return (records) => records.groups(templates, taskLabels);
    case 'deleteAutomationTemplate':
      return (records) => records.groups(templates, sets);
    case 'saveAutomationSet':
      return (records) => records.groups(templates, sets);
    case 'deleteAutomationSet':
      return (records) => records.groups(sets, rules);
    case 'saveAutomationRule':
      return (records) => records.groups(rules, sets, requestPatterns);
    case 'deleteAutomationRule':
      return (records) => records.groups(rules);
    case 'deleteTaskLabel':
      return async (records) => {
        await records.groups(
          taskLabels,
          independentTasks,
          requests,
          requestExtras,
          templates,
          runs,
        );
        const stored = [...records.records.values()].filter(
          (record) => record.group === requestExtras && !record.empty,
        );
        await forEach(stored, (record) => loadRequestParts(records, record.key, 'tasks'));
      };
    case 'deleteRequestPattern':
      return (records) => records.groups(requestPatterns, requestExtras, rules);
    case 'deleteDepartment':
      return async (records) => {
        await Promise.all([
          records.groups(departments, requestPatterns, requestExtras),
          findChildren(records, contacts),
          findChildren(records, requestContacts),
        ]);
      };
    case 'positionKanbanTask':
      return async (records) => {
        const [metadata] = await Promise.all([
          taskMetadata(records),
          records.groups(
            independentTasks,
            departments,
            taskLabels,
            kanbanColumns,
            'crm.kanbanOrder.status',
            'crm.kanbanOrder.custom',
          ),
        ]);
        const ids = metadata
          .filter(
            (record) =>
              !record.empty && (record.value as Partial<RequestExtras>).tasks?.length !== 0,
          )
          .map((record) => record.key);
        for (let from = 0; from < ids.length; from += 200) {
          const batch = ids.slice(from, from + 200);
          await Promise.all([
            records.many(requestExtras, batch),
            records.many<RequestEntry>(requests, batch, kanbanRequestFields),
          ]);
        }
        await forEach(ids, (id) => loadRequestParts(records, id, 'tasks'));
        const entries = [...records.records.values()]
          .filter((record) => record.group === requests && !record.empty)
          .map((record) => record.value as RequestEntry);
        await manyBatches(
          records,
          citizens,
          entries.flatMap(({ citizenId }) => (citizenId ? [citizenId] : [])),
          ['id', 'name'],
        );
        await loadTaskEdit(records, args[0]);
      };
    case 'loadCitizenRegistration':
      return async (records) => {
        await records.one('config', 'registrationConfiguration');
      };
    case 'correctCitizenAddress':
      return async (records) => {
        await records.one(citizens, args[0]);
      };
    case 'loadCitizenForEdit':
      return (records) => loadCitizenForEdit(records, args[0]);
    case 'loadRequestOverview':
      return (records) => requestScreenScope(records, args[0]);
    case 'loadRequestSection':
      return (records) => requestScreenScope(records, ...args);
    case 'loadCitizenProfile':
      return async (records) => {
        const fields = [
          'id',
          'name',
          'initials',
          'neighborhood',
          'phone',
          'addresses',
          'documents',
          'referrerId',
          'cabinetRating',
          'whatsappCommunicationsOptOut',
          'creationReview',
          'birthDate',
          'cra',
          'observations',
          'categories',
          'phones',
          'emails',
          'socialLinks',
          'address',
          'personalData',
          'photos',
          'registeredAt',
          'responsible',
          'responsibleAccessId',
          'createdByAccessId',
          'responsibleUserId',
          'createdByUserId',
        ];
        const [people] = await Promise.all([
          records.many<CitizenDetail>(citizens, [args[0]], fields),
          records.one(profileEdits, args[0]),
        ]);
        if (people[0]?.referrerId)
          await records.many(citizens, [people[0].referrerId], ['id', 'name']);
      };
    case 'loadCitizenActivityCounts':
      return citizenActivityScope(args[0]);
    case 'loadDetail':
      return (records) => loadCitizenDetailRead(records, args[0]);
    case 'loadActivityDetail':
      return (records) => loadActivity(records, ...args);
    case 'loadCitizenTimeline':
      return (records) => loadCitizenTimeline(records, args[0]);
    case 'loadCitizenList':
      return (records) => loadCitizenList(records, args[0]);
    case 'loadRequestList':
      return (records) => loadRequestList(records, args[0].text);
    case 'loadRequestForEdit':
      return async (records) => {
        const [entries] = await Promise.all([
          records.many<RequestEntry>(
            requests,
            [args[0]],
            [
              'citizenId',
              'record.id',
              'record.protocol',
              'record.title',
              'record.description',
              'record.dueAt',
              'record.priority',
              'record.status',
              'record.address',
              'record.labelIds',
            ],
          ),
          records.many(requestExtras, [args[0]], ['departmentId', 'patternId']),
        ]);
        const citizenId = entries[0]?.citizenId;
        if (citizenId)
          await Promise.all([
            records.many(
              citizens,
              [citizenId],
              ['id', 'name', 'address', 'neighborhood', 'cra', 'photos', 'observations'],
            ),
            records.many(profileEdits, [citizenId], ['observations']),
          ]);
      };
    case 'loadRequestWorkspace':
      return (records) => loadRequestWorkspace(records, args[0]);
    case 'prepareLabelRecipients':
      return async (records) => {
        await Promise.all([
          records.many(citizens, args[0], [
            'id',
            'name',
            'address',
            'neighborhood',
            'phone',
            'cra',
            'categories',
            'observations',
            'birthDate',
          ]),
          records.many(profileEdits, args[0], ['categories', 'observations']),
        ]);
      };
    case 'loadReferralBranch':
      return async (records) => {
        const fields = ['id', 'name', 'initials', 'referrerId', 'cabinetRating'];
        const select = [...stateFields, ...fields.map((field) => `value.${field}`)];
        if (args[0] === null || args[1]) {
          // Os filtros precisam do grafo leve completo; a API devolve só o resultado.
          // A raiz mantém compatibilidade com registros antigos sem referrerId.
          const people = await records.find([equals('group', citizens)], { select });
          await records.many(
            profileEdits,
            people.map((person) => person.key),
            ['cabinetRating'],
          );
          return;
        }
        const visited = new Set<string>();
        let current: string | null = args[0];
        while (current && !visited.has(current)) {
          visited.add(current);
          const people: readonly CitizenDetail[] = await records.many<CitizenDetail>(
            citizens,
            [current],
            fields,
          );
          current = people[0]?.referrerId ?? null;
        }
        const childRecords = await records.find(
          [equals('group', citizens), equals('value.referrerId', args[0])],
          { select },
        );
        const children = childRecords
          .filter((record) => !record.empty)
          .map((record) => record.value as CitizenDetail);
        // O próximo nível informa a quantidade de filhos de cada entrada visível.
        await forEach(children, (child) =>
          records.find([equals('group', citizens), equals('value.referrerId', child.id)], {
            select,
          }),
        );
        const ids = [...records.records.values()]
          .filter((record) => record.group === citizens && !record.empty)
          .map((record) => record.key);
        await records.many(profileEdits, ids, ['cabinetRating']);
      };
    case 'saveLabelTemplate':
      return (records) => records.groups('labels.templates', 'labels.templateHistory');
    case 'saveLabelFormat':
      return (records) => records.groups('labels.customFormats', 'labels.formatHistory');
    case 'loadLabelConfiguration':
      return (records) => records.groups('labels.templates', 'labels.customFormats');
    case 'loadCitizenCategories':
    case 'createCitizenCategory':
      return (records) => records.groups(categoryCatalog);
    case 'listDepartments':
    case 'searchDepartments':
    case 'saveDepartment':
      return (records) => records.groups(departments);
    case 'listTaskLabels':
    case 'saveTaskLabel':
      return (records) => records.groups(taskLabels);
    case 'listRequestPatterns':
      return (records) => records.groups(requestPatterns);
    case 'saveRequestPattern':
      return (records) => records.groups(requestPatterns, departments);
    case 'loadRequestPatternManagement':
      return (records) => records.groups(requestPatterns, departments, requestExtras);
    case 'loadTaskLabelManagement':
      return async (records) => {
        await Promise.all([
          records.group(taskLabels),
          records.one('config', 'taskLabelDefaultColor'),
        ]);
      };
    case 'loadKanbanBoard': {
      const cardStats = new Map<string, KanbanCardStats>();
      return Object.assign(
        async (records: WorkspaceRecords) => {
          cardStats.clear();
          await loadKanbanRead(records, false, cardStats);
        },
        { cardStats },
      );
    }
    case 'listTaskRequestChoices':
      return loadTaskRequestChoices;
    case 'loadWorkHoursData':
      return async (records) => {
        const [requestRecords, metadata] = await Promise.all([
          records.find([equals('group', requests)], {
            select: [...stateFields, 'value.record.id'],
          }),
          records.find([equals('group', requestExtras)], {
            select: [...stateFields, 'value.tasks'],
          }),
          records.find([equals('group', independentTasks)], {
            select: [...stateFields, 'value.id', 'value.title'],
          }),
        ]);
        const requestIds = new Set(
          requestRecords.filter((record) => !record.empty).map((record) => record.key),
        );
        await forEach(
          metadata.filter(
            (record) =>
              !record.empty &&
              requestIds.has(record.key) &&
              (record.value as Partial<RequestExtras>).tasks === undefined,
          ),
          (record) =>
            records.find([equals('group', requestGroup(record.key, 'tasks'))], {
              select: [...stateFields, 'value.id', 'value.title'],
            }),
        );
        await loadWorkHoursHistory(records, args[0]);
      };
    case 'loadKanbanWorkspace':
      return (records) => loadKanbanRead(records, true);
    case 'loadTaskCollaboration':
      return (records) => loadTaskCollaboration(records, args[0], true);
    case 'addTaskComment':
    case 'addTaskAttachments':
      return (records) => loadTaskCollaboration(records, args[0], false);
    case 'resolveTextReferences':
      return async (records) => {
        const targets = args[0].slice(0, 50).flatMap((href) => {
          const target = textReferenceTarget(href);
          return target ? [target] : [];
        });
        await forEach(targets, async (target) => {
          if (target.kind === 'citizen') await records.many(citizens, [target.id], ['id', 'name']);
          else if (target.kind === 'request')
            await records.many(requests, [target.id], ['record.id', 'record.title']);
          else if (target.kind === 'task') {
            if (!(await loadTask(records, target.id)))
              await records.find([equals('group', requestExtras)], {
                select: [...stateFields, 'value.tasks'],
              });
          } else {
            const matches =
              target.kind === 'appointment'
                ? []
                : await Promise.all([
                    findChildren(records, contacts, equals('key', target.id)),
                    findChildren(records, requestContacts, equals('key', target.id)),
                  ]);
            if (!matches.flat().length)
              await records.find([equals('group', citizens)], {
                select: [...stateFields, 'value.id', 'value.interactions', 'value.appointments'],
              });
          }
        });
      };
    case 'listTextReferences':
      return async (records) => {
        await records.group(citizens);
        await Promise.all([
          loadBoard(records, false),
          findChildren(records, contacts),
          findChildren(records, requestContacts),
        ]);
      };
    case 'loadAutomationWorkspace':
      return async (records) => {
        await records.groups(templates, sets, rules, runs, requestPatterns, taskLabels);
        const executions = await records.group<AutomationRun>(runs);
        const taskIds = [
          ...new Set(
            executions.flatMap((run) =>
              run.steps.flatMap((step) => (step.taskId ? [step.taskId] : [])),
            ),
          ),
        ];
        const missing: string[] = [];
        await forEach(taskIds, async (id) => {
          if (!(await loadTask(records, id))) missing.push(id);
        });
        if (missing.length) {
          await records.find([equals('group', requestExtras)], {
            select: [...stateFields, 'value.tasks'],
          });
        }
      };
    case 'listRequestAutomationPlans':
      return async (records) => {
        const requestId = args[1];
        await Promise.all([
          records.groups(sets, rules),
          requestId === undefined ? null : records.one(requestExtras, requestId),
          requestId === undefined
            ? null
            : records.group(runs, [equals('value.requestId', requestId)]),
        ]);
      };
    case 'saveObservations':
    case 'saveCabinetRating':
    case 'removeCategory':
      return async (records) => {
        await loadCitizenProfile(records, args[0]);
      };
    case 'addCitizenCategories':
      return async (records) => {
        if (!args[0].length || args[0].length > 50 || !args[1].length || args[1].length > 20)
          throw new ApplicationError(
            400,
            'INVALID_BATCH_SIZE',
            'Selecione até 50 munícipes e 20 categorias por envio.',
          );
        await Promise.all([
          records.many(citizens, args[0], ['id', 'name', 'categories']),
          records.many(profileEdits, args[0]),
          records.group(categoryCatalog),
        ]);
      };
    case 'addCategory':
      return async (records) => {
        await Promise.all([loadCitizenProfile(records, args[0]), records.group(categoryCatalog)]);
      };
    case 'assignRequestDepartment':
    case 'createAndAssignDepartment':
      return async (records) => {
        await Promise.all([
          loadRequestParts(records, args[0], 'changes'),
          records.group(departments),
        ]);
      };
    case 'assignRequestPattern':
      return async (records) => {
        await Promise.all([
          loadRequestParts(records, args[0], 'changes'),
          records.group(requestPatterns),
        ]);
      };
    case 'saveRequest': {
      const id = args[0];
      const applicant = args[1].citizenId;
      if (!id) return requestCreationScope(applicant, new Date().toISOString());
      return async (records) => {
        const entry = await records.one<RequestEntry>(requests, id);
        await Promise.all([
          loadRequestParts(records, id),
          records.groups(departments, requestPatterns, taskLabels),
          entry?.citizenId ? records.one(citizens, entry.citizenId) : null,
          applicant ? records.one(citizens, applicant) : null,
        ]);
      };
    }
    case 'addRequestComment':
      return async (records) => {
        await Promise.all([
          records.one(requests, args[0]),
          loadRequestParts(
            records,
            args[0],
            'comments',
            ...(args[1].taskId ? (['tasks'] as const) : []),
          ),
        ]);
      };
    case 'addRequestAttachments':
      return (records) => loadRequestParts(records, args[0], 'attachments');
    case 'addRequestAwareness':
      return async (records) => {
        await Promise.all([loadRequestWorkspace(records, args[0]), records.one(citizens, args[1])]);
      };
    case 'removeRequestAwareness':
      return async (records) => {
        const [links] = await Promise.all([
          loadRequestAwareness(records, args[0]),
          loadRequestParts(records, args[0], 'changes'),
        ]);
        const link = links.find(({ id }) => id === args[1]);
        if (link) await records.one(citizens, link.citizenId);
      };
    case 'addRequestTask':
      return async (records) => {
        await Promise.all([
          loadRequestParts(records, args[0], 'tasks'),
          records.groups(taskLabels, kanbanColumns),
          lastRecord(records, taskHistory),
        ]);
      };
    case 'setRequestTaskCompleted':
      return async (records) => {
        await Promise.all([
          loadRequestParts(records, args[0], 'tasks'),
          loadTaskEdit(records, args[1]),
        ]);
      };
    case 'saveKanbanTask':
      return (records) => loadTaskEdit(records, args[0], args[1].requestId);
    case 'moveKanbanTask':
    case 'assignKanbanTaskColumn':
      return (records) => loadTaskEdit(records, args[0]);
    case 'createKanbanColumn':
      return (records) => records.groups(kanbanColumns);
    default:
      return undefined;
  }
}
