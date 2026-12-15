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

async function loadRequestActivity(records: WorkspaceRecords, id: string): Promise<boolean> {
  const entry = await records.one<RequestEntry>(requests, id);
  if (!entry) return false;
  await Promise.all([
    records.one(requestExtras, id),
    records.group(departments),
    entry.citizenId ? loadCitizenDetail(records, entry.citizenId) : null,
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
    records.one(requestExtras, contact.requestId),
  ]);
}

async function loadActivity(
  records: WorkspaceRecords,
  kind: 'request' | 'interaction' | 'conversation' | 'appointment',
  id: string,
): Promise<void> {
  if (kind === 'request') {
    await loadRequestActivity(records, id);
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
        loadCitizenDetail(records, matchingContact.group.slice(contacts.length + 1)),
        loadContactRequest(records, matchingContact.value as CitizenInteraction),
      ]);
      return;
    }
    const standalone = standaloneContacts[0];
    if (standalone) {
      await loadRequestActivity(records, standalone.group.slice(requestContacts.length + 1));
      return;
    }
  }
  // Agendamentos e contatos antigos podem existir dentro do documento do munícipe.
  const people = await records.group<CitizenDetail>(citizens);
  const owner = people.find((person) =>
    (kind === 'appointment' ? person.appointments : person.interactions).some(
      (item) => item.id === id,
    ),
  );
  if (owner)
    await Promise.all([
      loadCitizenDetail(records, owner.id),
      kind === 'appointment'
        ? null
        : loadContactRequest(
            records,
            owner.interactions.find((item) => item.id === id),
          ),
    ]);
}

async function loadCitizenList(records: WorkspaceRecords): Promise<void> {
  await Promise.all([
    records.groups(citizens, profileEdits, requests, requestExtras, departments, categoryCatalog),
    findChildren(records, contacts),
  ]);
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

export function pagedRequestListScope(text: string): WorkspaceScope {
  return (records) => loadRequestList(records, text, true);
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

async function loadKanbanRead(records: WorkspaceRecords, legacy: boolean): Promise<void> {
  const [requestRecords, metadata, tasks] = await Promise.all([
    legacy
      ? records.find([equals('group', requests)], {
          select: [...stateFields, ...kanbanRequestFields.map((field) => `value.${field}`)],
        })
      : null,
    taskMetadata(records),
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
    forEach(tasks, (task) =>
      records.groups(`crm.taskComments.${task.id}`, `crm.taskAttachments.${task.id}`),
    ),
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
        await records.groups(
          requests,
          requestExtras,
          independentTasks,
          departments,
          taskLabels,
          kanbanColumns,
          'crm.kanbanOrder.status',
          'crm.kanbanOrder.custom',
        );
        const stored = [...records.records.values()].filter(
          (record) => record.group === requestExtras && !record.empty,
        );
        await forEach(stored, (record) => loadRequestParts(records, record.key, 'tasks'));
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
    case 'loadDetail':
      return (records) => loadCitizenDetailRead(records, args[0]);
    case 'loadActivityDetail':
      return (records) => loadActivity(records, ...args);
    case 'loadCitizenTimeline':
      return (records) => loadCitizenTimeline(records, args[0]);
    case 'loadCitizenList':
      return loadCitizenList;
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
        await Promise.all([
          records.find([equals('group', citizens)], {
            select: [
              ...stateFields,
              'value.id',
              'value.name',
              'value.initials',
              'value.referrerId',
              'value.cabinetRating',
            ],
          }),
          records.find([equals('group', profileEdits)], {
            select: [...stateFields, 'value.cabinetRating'],
          }),
        ]);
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
    case 'loadKanbanBoard':
      return (records) => loadKanbanRead(records, false);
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
          records.find([equals('group', taskHistory)], {
            select: [
              ...stateFields,
              'value.taskId',
              'value.occurredAt',
              'value.status',
              'value.assigneeIds',
            ],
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
      };
    case 'loadKanbanWorkspace':
      return (records) => loadKanbanRead(records, true);
    case 'loadTaskCollaboration':
      return (records) => loadTaskCollaboration(records, args[0], true);
    case 'addTaskComment':
    case 'addTaskAttachments':
      return (records) => loadTaskCollaboration(records, args[0], false);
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
