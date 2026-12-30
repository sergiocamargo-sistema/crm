import { hasCitizenInteractionFilter } from './citizen-interaction-filter';
import { CITIZEN_INTERACTION_PERIODS } from '../features/citizens/models/citizen-list';
import type {
  RequestOverview,
  RequestDetailSection,
  RequestSectionData,
} from './contracts/request-screen';
import type {
  CitizenProfile,
  CitizenActivityCounts,
  CitizenActivityItem,
  CitizenActivitySection,
} from './contracts/citizen-profile';
import type { CitizenSummary } from '../core/models/citizen-summary';
import { textReferenceTarget } from './text-reference-target';
import { workHoursHistory } from './work-hours-query';
import type { WorkHoursData, WorkHoursQuery } from './contracts/work-hours-data';
import type { CitizenAddressCorrection } from './contracts/citizen-address-review';
import { citizenAddressEntries, editableCitizenAddress } from './citizen-address-review';
import { formatPostalAddress, normalizePostalAddress } from './postal-address';
import { CITIZEN_GENDERS, CITIZEN_DOCUMENT_TYPES } from './registration-catalog';
import {
  departmentOptions,
  type DepartmentOption,
  departmentScopeIds,
} from '../features/requests/models/department-options';
import type { TextReference } from '../core/models/collaboration';
import { isCabinetRating, type CabinetRating } from '../core/models/cabinet-rating';
import type {
  CitizenRegistrationCommand,
  CitizenUpdateCommand,
} from '../features/citizens/models/citizen-registration';
import {
  INTERACTION_CHANNELS,
  INTERACTION_TYPES,
  type CitizenDetail,
  type CitizenRequest,
  type NewCitizenRequest,
  type CitizenInteraction,
  type NewCitizenInteraction,
} from '../features/citizens/models/citizen-detail';
import type {
  CitizenListItem,
  CitizenListQuery,
  CitizenListResult,
} from '../features/citizens/models/citizen-list';
import { currentCitizenCalendarDate } from '../features/citizens/models/citizen-birth-filters';
import {
  citizenListFacetChoices,
  queryCitizens,
  type CitizenFilterRecord,
} from './citizen-list-query';
import type { LabelRecipient } from '../features/labels/models/label-print';
import { TASK_STATUSES, taskStatusLabel, type Task, type TaskStatus } from '../core/models/task';
import type {
  CustomKanbanColumn,
  KanbanBoard,
  KanbanWorkspace,
  TaskDraft,
  TaskRequestChoice,
  TaskCollaboration,
  KanbanMoveTarget,
  KanbanMoveResult,
  KanbanTask,
  KanbanView,
} from '../features/kanban/models/kanban';
import { positionKanbanOrder } from '../features/kanban/models/kanban-order';
import { taskHistoryEvent, type TaskHistoryEvent } from '../core/models/task-history';
import type { ActivityKind, ActivityRecord } from '../features/activities/models/activity-detail';
import type { TimelineEntry } from '../features/activities/models/timeline-entry';
import type {
  Department,
  DepartmentDraft,
  RequestPattern,
  RequestPatternDraft,
  RequestExtras,
  RequestWorkspace,
  RequestEditingData,
  RequestEditorDraft,
  NewRequestComment,
  NewRequestTask,
  RequestAttachment,
  RequestAutomationPlan,
  RequestComment,
} from '../features/requests/models/request-detail';
import { REQUEST_PRIORITIES } from '../features/requests/models/request-detail';
import { requestTimeline } from '../features/requests/models/request-timeline';

import {
  compareRequestListOrder,
  type RequestListQuery,
  type RequestListResult,
} from '../features/requests/models/request-list';
import type { RequestPatternManagementResult } from '../features/requests/models/request-pattern-management';
import type {
  TaskLabel,
  TaskLabelDraft,
  TaskLabelManagementResult,
} from '../core/models/task-label';
import type {
  AutomationCatalog,
  AutomationEvent,
  TaskTemplateDraft,
  TaskSetDraft,
  AutomationRuleDraft,
} from '../features/automations/models/automation';

import { createState, type StateCell, type StateFactory } from './state-cell';
import { CitizenRegistry, type CitizenProfileEdits } from './citizen-registry';
import { CitizenRegistration, type RegistrationMemory } from './citizen-registration';
import type { CitizenRegistrationConfiguration } from '../features/citizens/models/citizen-registration';
import type { TeamContext } from './team-context';
import { AutomationEngine, type AutomationSnapshot } from './automation-engine';
import type { CitizenDetailOperations } from './contracts/citizen-operations';
import type { AutomationOperations } from './contracts/automation-operations';

export interface CrmState {
  readonly citizens: readonly CitizenDetail[];
  readonly profileEdits: CitizenProfileEdits;
  readonly automation: AutomationSnapshot;
  readonly registration: RegistrationMemory;
  readonly registrationConfiguration: CitizenRegistrationConfiguration;
  readonly taskLabelDefaultColor: string;
  readonly taskLabels: readonly TaskLabel[];
  readonly requestPatterns: readonly RequestPattern[];
  readonly taskHistory: readonly TaskHistoryEvent[];
  readonly kanbanOrder: Readonly<Record<KanbanView, readonly string[]>>;
  readonly taskComments: Readonly<Record<string, readonly RequestComment[]>>;
  readonly taskAttachments: Readonly<Record<string, readonly RequestAttachment[]>>;
  readonly kanbanColumns: readonly CustomKanbanColumn[];
  readonly independentTasks: readonly Task[];
  readonly departments: readonly Department[];
  readonly requests: readonly {
    readonly citizenId: string | null;
    readonly record: CitizenRequest;
  }[];
  readonly requestExtras: Readonly<Record<string, RequestExtras>>;
  readonly contacts: Readonly<Record<string, readonly CitizenInteraction[]>>;
  readonly requestContacts: Readonly<Record<string, readonly CitizenInteraction[]>>;
  readonly categoryCatalog: readonly string[];
}

export function emptyCrmState(): CrmState {
  return {
    citizens: [],
    profileEdits: {},
    automation: { templates: [], sets: [], rules: [], runs: [] },
    registration: { completed: [], reviews: [] },
    registrationConfiguration: { genders: CITIZEN_GENDERS, documentTypes: CITIZEN_DOCUMENT_TYPES },
    taskLabelDefaultColor: '#dbeafe',
    taskLabels: [],
    requestPatterns: [],
    taskHistory: [],
    kanbanOrder: { status: [], custom: [] },
    taskComments: {},
    taskAttachments: {},
    kanbanColumns: [],
    independentTasks: [],
    departments: [{ id: 'dept-gabinete', name: 'Gabinete', parentId: null }],
    requests: [],
    requestExtras: {},
    contacts: {},
    requestContacts: {},
    categoryCatalog: [],
  };
}

export class CrmEngine implements CitizenDetailOperations, AutomationOperations {
  private readonly taskLabels: StateCell<readonly TaskLabel[]>;
  private readonly requestPatterns: StateCell<readonly RequestPattern[]>;
  private readonly taskHistory: StateCell<readonly TaskHistoryEvent[]>;
  private readonly kanbanOrder: StateCell<Readonly<Record<KanbanView, readonly string[]>>>;
  private readonly taskComments: StateCell<Readonly<Record<string, readonly RequestComment[]>>>;
  private readonly taskAttachments: StateCell<
    Readonly<Record<string, readonly RequestAttachment[]>>
  >;
  private readonly kanbanColumns: StateCell<readonly CustomKanbanColumn[]>;
  private readonly independentTasks: StateCell<readonly Task[]>;
  private readonly departments: StateCell<readonly Department[]>;
  private readonly requests: StateCell<
    readonly {
      readonly citizenId: string | null;
      readonly record: CitizenRequest;
    }[]
  >;
  private readonly requestExtras: StateCell<Readonly<Record<string, RequestExtras>>>;
  private readonly contacts: StateCell<Readonly<Record<string, readonly CitizenInteraction[]>>>;
  private readonly requestContacts: StateCell<
    Readonly<Record<string, readonly CitizenInteraction[]>>
  >;
  private readonly categoryCatalog: StateCell<readonly string[]>;
  private readonly citizens: CitizenRegistry['citizens'];
  private readonly profileEdits: CitizenRegistry['profileEdits'];
  constructor(
    private readonly registry: CitizenRegistry,
    private readonly registration: CitizenRegistration,
    private readonly team: TeamContext,
    private readonly automation: AutomationEngine,
    private readonly initial: CrmState,
    state: StateFactory = createState,
  ) {
    this.citizens = registry.citizens;
    this.profileEdits = registry.profileEdits;
    this.taskLabels = state(initial.taskLabels);
    this.requestPatterns = state(initial.requestPatterns);
    this.taskHistory = state(initial.taskHistory);
    this.kanbanOrder = state(initial.kanbanOrder);
    this.taskComments = state(initial.taskComments);
    this.taskAttachments = state(initial.taskAttachments);
    this.kanbanColumns = state(initial.kanbanColumns);
    this.independentTasks = state(initial.independentTasks);
    this.departments = state(initial.departments);
    this.requests = state(initial.requests);
    this.requestExtras = state(initial.requestExtras);
    this.contacts = state(initial.contacts);
    this.requestContacts = state(initial.requestContacts);
    this.categoryCatalog = state(initial.categoryCatalog);
  }

  snapshot(): CrmState {
    return {
      citizens: this.citizens(),
      profileEdits: this.profileEdits(),
      automation: this.automation.snapshot(),
      registration: this.registration.snapshot(),
      registrationConfiguration: this.initial.registrationConfiguration,
      taskLabelDefaultColor: this.initial.taskLabelDefaultColor,
      taskLabels: this.taskLabels(),
      requestPatterns: this.requestPatterns(),
      taskHistory: this.taskHistory(),
      kanbanOrder: this.kanbanOrder(),
      taskComments: this.taskComments(),
      taskAttachments: this.taskAttachments(),
      kanbanColumns: this.kanbanColumns(),
      independentTasks: this.independentTasks(),
      departments: this.departments(),
      requests: this.requests(),
      requestExtras: this.requestExtras(),
      contacts: this.contacts(),
      requestContacts: this.requestContacts(),
      categoryCatalog: this.categoryCatalog(),
    };
  }

  initializeTaskHistory(history: readonly TaskHistoryEvent[]): void {
    this.taskHistory.set(history);
  }

  loadCitizenRegistration() {
    return this.registration.configuration();
  }

  async createCitizen(command: CitizenRegistrationCommand) {
    const before = this.citizens();
    const result = await this.registration.create(command, this.listCategories());
    if (result.kind === 'created' && this.citizens() !== before) {
      const citizen = this.citizens().find(({ id }) => id === result.id);
      if (citizen)
        this.team.notifyMentions('', citizen.observations, {
          kind: 'citizen',
          id: citizen.id,
          title: citizen.name,
        });
    }
    return result;
  }

  loadCitizenForEdit(id: string) {
    return this.registration.loadForEdit(id);
  }

  async updateCitizen(id: string, command: CitizenUpdateCommand) {
    const previous =
      this.profileEdits()[id]?.observations ??
      this.citizens().find((person) => person.id === id)?.observations ??
      '';
    const result = await this.registration.update(id, command, this.listCategories());
    if (result.kind === 'updated') {
      const citizen = this.loadDetail(id);
      if (citizen)
        this.team.notifyMentions(previous, citizen.observations, {
          kind: 'citizen',
          id,
          title: citizen.name,
        });
    }
    return result;
  }

  correctCitizenAddress(id: string, correction: CitizenAddressCorrection): void {
    const citizen = this.citizens().find((person) => person.id === id);
    if (!citizen) throw new Error('Munícipe não encontrado.');
    const entries = citizenAddressEntries(citizen);
    const current = entries[correction.index];
    const expected = correction.expected;
    if (
      !current ||
      Object.entries(editableCitizenAddress(current)).some(
        ([key, value]) => value !== expected[key as keyof typeof expected],
      )
    )
      throw new Error('O endereço foi alterado. Feche a edição e abra a versão atualizada.');
    const next = normalizePostalAddress(correction.address);
    if (!next) throw new Error('Preencha pelo menos um campo do endereço.');
    const previous = editableCitizenAddress(current);
    if (
      Object.entries(next).every(([key, value]) => value === previous[key as keyof typeof previous])
    )
      return;
    const updated = { ...next, street: [next.street, next.number].filter(Boolean).join(', ') };
    const addresses = entries.map((entry, index) => (index === correction.index ? updated : entry));
    this.registry.citizens.update((people) =>
      people.map((person) =>
        person.id !== id
          ? person
          : {
              ...person,
              addresses,
              ...(correction.index === 0
                ? { address: updated, neighborhood: updated.neighborhood }
                : {}),
            },
      ),
    );
  }

  loadRequestList(query: RequestListQuery): RequestListResult {
    const normalize = (value: string): string =>
      value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
    const terms = normalize(query.text).trim().split(/\s+/u).filter(Boolean);
    const requests = this.requests();
    const citizens = new Map(this.citizens().map(({ id, name }) => [id, { id, name }]));
    const extras = this.requestExtras();
    const labels = new Map(this.listTaskLabels().map((label) => [label.id, label.name]));
    const departmentCatalog = this.departments();
    const departments = new Map(departmentCatalog.map((department) => [department.id, department]));
    const departmentLabels = terms.length
      ? new Map(departmentOptions(departmentCatalog).map(({ id, label }) => [id, label]))
      : null;
    const includedDepartments = query.includedDepartmentIds.length
      ? departmentScopeIds(departmentCatalog, query.includedDepartmentIds)
      : null;
    const excludedDepartments = query.excludedDepartmentIds.length
      ? departmentScopeIds(departmentCatalog, query.excludedDepartmentIds)
      : null;
    const items = requests.flatMap(({ record, citizenId }) => {
      const { id, title, description, protocol, status, createdAt } = record;
      const departmentId = extras[id]?.departmentId ?? '';
      if (query.status && status !== query.status) return [];
      if (query.labelIds?.length && !query.labelIds.some((id) => record.labelIds?.includes(id)))
        return [];
      if (excludedDepartments?.has(departmentId)) return [];
      if (includedDepartments && !includedDepartments.has(departmentId)) return [];
      const department = departments.get(departmentId)?.name ?? record.department;
      const citizen = citizenId ? (citizens.get(citizenId) ?? null) : null;
      const address = record.address ?? null;
      if (query.address) {
        for (const key of ['street', 'neighborhood', 'city', 'state'] as const) {
          const requested = normalize(query.address[key]).trim().split(/\s+/u).filter(Boolean);
          const actual = normalize(address?.[key] ?? '');
          if (!requested.every((term) => actual.includes(term))) return [];
        }
        const postalQuery = query.address.postalCode.trim();
        if (postalQuery) {
          const digits = postalQuery.replace(/\D/gu, '');
          if (!digits || !(address?.postalCode ?? '').replace(/\D/gu, '').includes(digits))
            return [];
        }
      }
      if (terms.length) {
        const comments = extras[id]?.comments ?? [];
        const text = normalize(
          [
            protocol,
            title,
            description,
            departmentLabels?.get(departmentId) ?? department,
            citizen?.name,
            ...(record.labelIds ?? []).map((id) => labels.get(id) ?? ''),
            formatPostalAddress(address),
            address?.postalCode.replace(/\D/gu, ''),
            ...comments.map(({ text }) => text),
          ].join(' '),
        );
        if (!terms.every((term) => text.includes(term))) return [];
      }
      return [
        {
          id,
          title,
          description,
          protocol,
          status,
          createdAt,
          departmentId,
          department,
          citizen,
          labelIds: record.labelIds ?? [],
          address,
        },
      ];
    });
    items.sort((a, b) => compareRequestListOrder(a, b, query.order));
    return { items, total: requests.length };
  }

  listTaskRequestChoices(): readonly TaskRequestChoice[] {
    const extras = this.requestExtras();
    const departments = this.departments();
    const citizens = new Map(this.citizens().map((citizen) => [citizen.id, citizen]));
    const requestChoice = (
      request: CitizenDetail['requests'][number],
      citizen: TaskRequestChoice['citizen'],
    ): TaskRequestChoice => ({
      id: request.id,
      title: request.title,
      protocol: request.protocol,
      departmentId: extras[request.id].departmentId,
      department:
        departments.find((item) => item.id === extras[request.id].departmentId)?.name ??
        request.department,
      citizen,
    });
    return this.requests().map(({ record, citizenId }) => {
      const citizen = citizenId ? citizens.get(citizenId) : undefined;
      return requestChoice(record, citizen ? { id: citizen.id, name: citizen.name } : null);
    });
  }

  loadKanbanBoard(): KanbanBoard {
    const { tasks, labels, customColumns, order } = this.loadKanbanWorkspace();
    return { tasks, labels, customColumns, order };
  }

  loadWorkHoursData(query?: WorkHoursQuery): WorkHoursData {
    const extras = this.requestExtras();
    const history = this.taskHistory().map(({ taskId, occurredAt, status, assigneeIds }) => ({
      taskId,
      occurredAt,
      status,
      assigneeIds,
    }));
    const selectedHistory = query ? workHoursHistory(history, query) : history;
    const taskIds = new Set(selectedHistory.map((event) => event.taskId));
    return {
      tasks: [
        ...this.independentTasks(),
        ...this.requests().flatMap(({ record }) => extras[record.id]?.tasks ?? []),
      ]
        .filter((task) => !query || taskIds.has(task.id))
        .map(({ id, title }) => ({ id, title })),
      history: selectedHistory,
    };
  }

  loadKanbanWorkspace(): KanbanWorkspace {
    const extras = this.requestExtras();
    const requests = this.listTaskRequestChoices();
    return {
      history: this.taskHistory(),
      labels: this.listTaskLabels(),
      requests,
      customColumns: this.kanbanColumns(),
      order: this.kanbanOrder(),
      tasks: [
        ...this.independentTasks().map((task) => ({
          ...task,
          request: null,
          commentCount: this.taskComments()[task.id]?.length ?? 0,
          attachmentCount: this.taskAttachments()[task.id]?.length ?? 0,
          cover: this.taskAttachments()[task.id]?.find((item) => item.kind === 'photo') ?? null,
        })),
        ...requests.flatMap((request) =>
          (extras[request.id]?.tasks ?? []).map((task) => ({
            ...task,
            request,
            commentCount: (extras[request.id].comments ?? []).filter(
              (item) => item.taskId === task.id,
            ).length,
            attachmentCount: (extras[request.id].attachments ?? []).filter(
              (item) => item.taskId === task.id,
            ).length,
            cover:
              (extras[request.id].attachments ?? []).find(
                (item) => item.taskId === task.id && item.kind === 'photo',
              ) ?? null,
          })),
        ),
      ],
    };
  }

  saveKanbanTask(id: string | null, draft: TaskDraft): string {
    this.validateTaskDraft(draft);
    const workspace = this.loadKanbanWorkspace();
    const existing = id ? workspace.tasks.find((task) => task.id === id) : undefined;
    if (id && !existing) throw new Error('Tarefa não encontrada.');
    if (draft.requestId && !workspace.requests.some((request) => request.id === draft.requestId))
      throw new Error('Solicitação não encontrada.');
    if (existing && (existing.request?.id ?? '') !== draft.requestId)
      throw new Error('O vínculo da tarefa não pode ser alterado nesta tela.');
    if (
      draft.customColumnId &&
      !this.kanbanColumns().some((column) => column.id === draft.customColumnId)
    )
      throw new Error('Coluna não encontrada.');
    const now = new Date().toISOString();
    const { requestId, customColumnId, ...values } = draft;
    const task: Task = {
      ...values,
      assigneeIds: this.team.validateAssignees(values.assigneeIds),
      labelIds: this.validateTaskLabelIds(values.labelIds),
      automation: existing?.automation,
      createdBy: existing?.createdBy ?? this.team.actor.name,
      customColumnId: customColumnId || null,
      id: existing?.id ?? `task-${crypto.randomUUID()}`,
      createdAt: existing?.createdAt ?? now,
      completedAt: draft.status === 'completed' ? (existing?.completedAt ?? now) : null,
    };
    if (requestId && !existing) {
      return this.addRequestTask(requestId, { ...values, customColumnId: customColumnId || null });
    }
    const event = taskHistoryEvent(
      existing ?? null,
      task,
      this.team.actor,
      this.team.users,
      this.kanbanColumns(),
      now,
      this.taskLabels(),
    );
    if (!event) return task.id;
    if (!requestId) {
      this.independentTasks.update((tasks) =>
        id ? tasks.map((item) => (item.id === id ? task : item)) : [...tasks, task],
      );
      this.taskHistory.update((events) => [...events, event]);
      this.team.notifyMentions(
        `${existing?.title ?? ''}\n${existing?.description ?? ''}`,
        `${task.title}\n${task.description}`,
        { taskId: task.id, taskTitle: task.title },
      );
      this.advanceAfterCompletion(existing ?? null, task);
      return task.id;
    }
    if (!existing) throw new Error('Tarefa não encontrada.');
    const statusChanged = existing.status !== task.status;
    const columnChanged = existing.customColumnId !== task.customColumnId;
    const columnName = (columnId: string | null): string =>
      this.kanbanColumns().find((column) => column.id === columnId)?.name ?? 'Sem coluna';
    this.updateRequest(requestId, (extras) => ({
      ...extras,
      tasks: extras.tasks.map((item) => (item.id === id ? task : item)),
      changes: [
        ...extras.changes,
        {
          author: this.team.actor.name,
          id: crypto.randomUUID(),
          type: 'task',
          taskId: task.id,
          title: statusChanged
            ? `Tarefa: ${taskStatusLabel(existing.status)} → ${taskStatusLabel(task.status)}`
            : columnChanged
              ? 'Coluna da tarefa alterada'
              : 'Tarefa atualizada',
          description: columnChanged
            ? `${task.title} · ${columnName(existing.customColumnId)} → ${columnName(task.customColumnId)}`
            : task.title,
          occurredAt: now,
        },
      ],
    }));
    this.taskHistory.update((events) => [...events, event]);
    this.team.notifyMentions(
      `${existing.title}\n${existing.description}`,
      `${task.title}\n${task.description}`,
      { taskId: task.id, taskTitle: task.title, requestId },
    );
    this.advanceAfterCompletion(existing, task);
    return task.id;
  }

  loadTaskCollaboration(id: string): TaskCollaboration | null {
    const task = this.loadKanbanWorkspace().tasks.find((item) => item.id === id);
    if (!task) return null;
    const extras = task.request ? this.requestExtras()[task.request.id] : null;
    return {
      task,
      history: this.taskHistory().filter((event) => event.taskId === id),
      comments: extras
        ? extras.comments.filter((item) => item.taskId === id)
        : (this.taskComments()[id] ?? []),
      attachments: extras
        ? extras.attachments.filter((item) => item.taskId === id)
        : (this.taskAttachments()[id] ?? []),
    };
  }

  addTaskComment(id: string, text: string, parentId: string | null): void {
    if (!text.trim() || text.length > 5000)
      throw new Error('Escreva um comentário de até 5.000 caracteres.');
    const activity = this.loadTaskCollaboration(id);
    if (!activity) throw new Error('Tarefa não encontrada.');
    if (parentId && !activity.comments.some((item) => item.id === parentId))
      throw new Error('O comentário original não pertence a esta tarefa.');
    if (activity.task.request) {
      this.addRequestComment(activity.task.request.id, { text, taskId: id, parentId });
      return;
    }
    const comment: RequestComment = {
      id: `comment-${crypto.randomUUID()}`,
      text,
      taskId: id,
      parentId,
      author: this.team.actor.name,
      createdAt: new Date().toISOString(),
    };
    this.taskComments.update((items) => ({ ...items, [id]: [...(items[id] ?? []), comment] }));
    this.team.notifyMentions('', text, {
      taskId: id,
      taskTitle: activity.task.title,
      commentId: comment.id,
    });
  }

  addTaskAttachments(id: string, attachments: readonly RequestAttachment[]): void {
    const activity = this.loadTaskCollaboration(id);
    if (!activity) throw new Error('Tarefa não encontrada.');
    const values = attachments.map((attachment) => ({ ...attachment, taskId: id }));
    if (activity.task.request) {
      this.addRequestAttachments(activity.task.request.id, values);
      return;
    }
    this.taskAttachments.update((items) => ({ ...items, [id]: [...(items[id] ?? []), ...values] }));
  }

  resolveTextReferences(hrefs: readonly string[]): readonly TextReference[] {
    if (hrefs.length > 50) throw new Error('Resolva até 50 links por lote.');
    return [...new Set(hrefs)].flatMap((href): TextReference[] => {
      const target = textReferenceTarget(href);
      if (!target) return [];
      let title: string | undefined;
      if (target.kind === 'citizen')
        title = this.citizens().find((person) => person.id === target.id)?.name;
      else if (target.kind === 'request')
        title = this.requests().find(({ record }) => record.id === target.id)?.record.title;
      else if (target.kind === 'task')
        title = [
          ...this.independentTasks(),
          ...Object.values(this.requestExtras()).flatMap((extras) => extras.tasks ?? []),
        ].find((task) => task.id === target.id)?.title;
      else if (target.kind === 'appointment')
        title = this.citizens()
          .flatMap((person) => person.appointments ?? [])
          .find((item) => item.id === target.id)?.title;
      else
        title = [
          ...Object.values(this.contacts()).flat(),
          ...Object.values(this.requestContacts()).flat(),
          ...this.citizens().flatMap((person) => person.interactions ?? []),
        ].find(
          (item) =>
            item.id === target.id &&
            (target.kind === 'conversation' ? !!item.conversation : !item.conversation),
        )?.title;
      return title === undefined ? [] : [{ ...target, title }];
    });
  }

  listTextReferences(): readonly TextReference[] {
    const workspace = this.loadKanbanWorkspace();
    return [
      ...workspace.tasks.map((task): TextReference => ({
        id: task.id,
        kind: 'task',
        title: task.title,
        href: `/kanban?tarefa=${encodeURIComponent(task.id)}`,
      })),
      ...workspace.requests.map((request): TextReference => ({
        id: request.id,
        kind: 'request',
        title: request.title,
        href: `/solicitacoes/${encodeURIComponent(request.id)}`,
      })),
      ...this.citizens().flatMap((citizen): TextReference[] => [
        { id: citizen.id, kind: 'citizen', title: citizen.name, href: `/municipes/${citizen.id}` },
        ...(this.contacts()[citizen.id] ?? citizen.interactions).map(
          (interaction): TextReference => ({
            id: interaction.id,
            kind: interaction.conversation ? 'conversation' : 'interaction',
            title: interaction.title,
            href: `/${interaction.conversation ? 'conversas' : 'interacoes'}/${encodeURIComponent(interaction.id)}`,
          }),
        ),
        ...citizen.appointments.map((appointment): TextReference => ({
          id: appointment.id,
          kind: 'appointment',
          title: appointment.title,
          href: `/agendamentos/${encodeURIComponent(appointment.id)}`,
        })),
      ]),
      ...Object.values(this.requestContacts()).flatMap((contacts) =>
        contacts.map((contact): TextReference => ({
          id: contact.id,
          kind: contact.conversation ? 'conversation' : 'interaction',
          title: contact.title,
          href: `/${contact.conversation ? 'conversas' : 'interacoes'}/${encodeURIComponent(contact.id)}`,
        })),
      ),
    ];
  }

  moveKanbanTask(id: string, status: TaskStatus): void {
    const task = this.loadKanbanWorkspace().tasks.find((item) => item.id === id);
    if (!task) throw new Error('Tarefa não encontrada.');
    if (task.status === status) return;
    this.saveKanbanTask(id, {
      title: task.title,
      description: task.description,
      assigneeIds: task.assigneeIds,
      labelIds: task.labelIds,
      dueAt: task.dueAt,
      priority: task.priority,
      status,
      requestId: task.request?.id ?? '',
      customColumnId: task.customColumnId ?? '',
    });
  }

  assignKanbanTaskColumn(id: string, columnId: string | null): void {
    const task = this.loadKanbanWorkspace().tasks.find((item) => item.id === id);
    if (!task) throw new Error('Tarefa não encontrada.');
    if (task.customColumnId === columnId) return;
    this.saveKanbanTask(id, {
      title: task.title,
      description: task.description,
      assigneeIds: task.assigneeIds,
      labelIds: task.labelIds,
      dueAt: task.dueAt,
      priority: task.priority,
      status: task.status,
      requestId: task.request?.id ?? '',
      customColumnId: columnId ?? '',
    });
  }

  positionKanbanTask(
    id: string,
    target: KanbanMoveTarget,
    beforeId: string | null,
  ): KanbanMoveResult {
    const workspace = this.loadKanbanWorkspace();
    const task = workspace.tasks.find((item) => item.id === id);
    if (!task) throw new Error('Tarefa não encontrada.');
    if (target.kind === 'status' && !TASK_STATUSES.some((item) => item.value === target.status))
      throw new Error('Status inválido.');
    if (
      target.kind === 'custom' &&
      target.columnId !== null &&
      !workspace.customColumns.some((column) => column.id === target.columnId)
    )
      throw new Error('Coluna não encontrada.');
    const taskValue = ({ request, commentCount, attachmentCount, cover, ...task }: KanbanTask) =>
      task;
    if (beforeId === id) return { changedTasks: [], order: workspace.order };
    const previous = new Map(
      workspace.tasks.map((task) => [task.id, JSON.stringify(taskValue(task))]),
    );
    const view = target.kind;
    const ids = positionKanbanOrder(workspace.tasks, workspace.order[view], id, target, beforeId);
    // Validar todo o comando antes de alterar dados ou a ordem do quadro.
    if (target.kind === 'status') this.moveKanbanTask(id, target.status);
    else this.assignKanbanTaskColumn(id, target.columnId);
    this.kanbanOrder.update((order) => ({ ...order, [view]: ids }));
    const updated = this.loadKanbanWorkspace();
    return {
      changedTasks: updated.tasks
        .filter((task) => previous.get(task.id) !== JSON.stringify(taskValue(task)))
        .map((task) => ({ task: taskValue(task), request: task.request })),
      order: updated.order,
    };
  }

  createKanbanColumn(name: string): void {
    const normalized = (value: string): string =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('pt-BR')
        .trim()
        .replace(/\s+/g, ' ');
    const value = name.trim().replace(/\s+/g, ' ');
    if (!value || value.length > 60) throw new Error('Informe um nome de até 60 caracteres.');
    if (
      normalized(value) === 'sem coluna' ||
      this.kanbanColumns().some((column) => normalized(column.name) === normalized(value))
    )
      throw new Error('Já existe uma coluna com esse nome.');
    this.kanbanColumns.update((columns) => [
      ...columns,
      { id: `column-${crypto.randomUUID()}`, name: value },
    ]);
  }

  prepareLabelRecipients(citizenIds: readonly string[]): readonly LabelRecipient[] {
    const ids = [...new Set(citizenIds)];
    if (ids.length > 5000) throw new Error('Selecione até 5.000 munícipes por geração.');
    const people = new Map(this.citizens().map((person) => [person.id, person]));
    return ids.map((id) => {
      const person = people.get(id);
      if (!person) throw new Error('Um dos munícipes selecionados não foi encontrado.');
      return {
        id,
        name: person.name,
        street: person.address.street,
        complement: person.address.complement,
        neighborhood: person.neighborhood,
        city: person.address.city,
        state: person.address.state,
        postalCode: person.address.postalCode,
        phone: person.phone,
        cra: person.cra ?? '',
        categories: this.profileEdits()[id]?.categories ?? person.categories,
        observations: this.profileEdits()[id]?.observations ?? person.observations,
        birthDate: person.birthDate,
      };
    });
  }

  async loadCitizenList(query: CitizenListQuery): Promise<CitizenListResult> {
    // Capturar o estado antes da fronteira assíncrona preserva a reatividade do mock.
    const citizens = this.citizenFilterRecords(query);
    const departments = this.departments();
    const matches = queryCitizens(citizens, departments, query, currentCitizenCalendarDate());
    return {
      items: this.citizenListItems(matches.map((person) => person.id)),
      total: citizens.length,
      facetChoices: citizenListFacetChoices(citizens),
      interactionPeriods: CITIZEN_INTERACTION_PERIODS,
      categories: [...this.listCategories()].sort((a, b) => a.localeCompare(b, 'pt-BR')),
      departments: departmentOptions(departments),
    };
  }

  citizenListIndex(query: CitizenListQuery): readonly string[] {
    return queryCitizens(
      this.citizenFilterRecords(query),
      this.departments(),
      query,
      currentCitizenCalendarDate(),
    ).map((person) => person.id);
  }

  private citizenFilterRecords(query: CitizenListQuery): readonly CitizenFilterRecord[] {
    const needsInteractions =
      query.order === 'recent' || hasCitizenInteractionFilter(query.interactions);
    const needsRequests =
      query.requestStatuses.length > 0 ||
      query.includedDepartmentIds.length > 0 ||
      query.excludedDepartmentIds.length > 0;
    const edits = this.profileEdits();
    const contacts = this.contacts();
    const extras = this.requestExtras();
    return this.citizens().map((citizen) => {
      const rating = edits[citizen.id]?.cabinetRating;
      const requests = needsRequests ? this.requestsForCitizen(citizen.id) : [];
      const interactions = needsInteractions
        ? (contacts[citizen.id] ?? citizen.interactions ?? [])
        : [];
      return {
        id: citizen.id,
        name: citizen.name,
        neighborhood: citizen.neighborhood,
        cra: citizen.cra,
        birthDate: citizen.birthDate,
        cabinetRating: rating === undefined ? (citizen.cabinetRating ?? null) : rating,
        observations: edits[citizen.id]?.observations ?? citizen.observations,
        whatsappCommunicationsOptOut: citizen.whatsappCommunicationsOptOut ?? false,
        phoneNumbers: (citizen.phones ?? []).map((phone) => phone.number),
        categories: edits[citizen.id]?.categories ?? citizen.categories,
        requests: requests.map((request) => ({
          departmentId: extras[request.id]?.departmentId ?? '',
          status: request.status,
        })),
        interactionDates: interactions
          .filter((item) => item.type !== 'request')
          .map((item) => item.occurredAt),
        lastInteractionAt: interactions
          .filter((item) => item.type !== 'request')
          .reduce<string | null>(
            (latest, item) =>
              !latest || Date.parse(item.occurredAt) > Date.parse(latest)
                ? item.occurredAt
                : latest,
            null,
          ),
      };
    });
  }

  /** Projeta só a página já filtrada, preservando a ordem dos IDs sem consultar atividades. */
  citizenListItems(ids: readonly string[]): readonly CitizenListItem[] {
    const people = new Map(this.citizens().map((person) => [person.id, person]));
    return ids.flatMap((id) => {
      const citizen = people.get(id);
      if (!citizen) return [];
      const original = citizen.photos[0];
      const thumbnail = original ? new URL(original.src) : null;
      if (
        thumbnail &&
        !original?.src.startsWith('blob:') &&
        !original?.src.startsWith('crm-file://')
      ) {
        thumbnail.searchParams.set('w', '120');
        thumbnail.searchParams.set('h', '120');
        thumbnail.searchParams.set('q', '70');
      }
      return [
        {
          id: citizen.id,
          name: citizen.name,
          neighborhood: citizen.neighborhood,
          initials: citizen.initials,
          phone: citizen.phone,
          photo:
            original && thumbnail ? { src: thumbnail.toString(), label: original.label } : null,
          whatsappUrl: citizen.phones.find((phone) => phone.whatsappUrl)?.whatsappUrl ?? '',
          socialLinks: citizen.socialLinks,
          categories: this.profileEdits()[id]?.categories ?? citizen.categories,
        },
      ];
    });
  }

  loadCitizenProfile(id: string): CitizenProfile | null {
    const detail = this.loadDetail(id);
    if (!detail) return null;
    const { interactions, requests, appointments, ...profile } = detail;
    return profile;
  }

  loadCitizenActivityCounts(id: string): CitizenActivityCounts | null {
    const person = this.citizens().find((person) => person.id === id);
    if (!person) return null;
    const interactions = this.contacts()[id] ?? person.interactions ?? [];
    const requests = this.requests().filter((entry) => entry.citizenId === id);
    return {
      pendingRequests: requests.filter(({ record }) => record.status === 'pending').length,
      completedRequests: requests.filter(({ record }) => record.status === 'completed').length,
      interactions: interactions.length,
      conversations: interactions.filter((item) => !!item.conversation).length,
      appointments: person.appointments?.length ?? 0,
    };
  }

  citizenActivityItems(
    id: string,
    section: CitizenActivitySection,
  ): readonly CitizenActivityItem[] {
    const person = this.citizens().find((person) => person.id === id);
    if (!person) return [];
    if (section === 'requests')
      return this.requests()
        .filter((entry) => entry.citizenId === id)
        .map(({ record }) => ({
          id: record.id,
          title: record.title,
          href: `/solicitacoes/${encodeURIComponent(record.id)}`,
          occurredAt: null,
          status: record.status,
        }));
    if (section === 'appointments')
      return (person.appointments ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        href: `/agendamentos/${encodeURIComponent(item.id)}`,
        occurredAt: item.startsAt,
        status: null,
      }));
    return (this.contacts()[id] ?? person.interactions ?? [])
      .filter((item) => section !== 'conversations' || !!item.conversation)
      .map((item) => ({
        id: item.id,
        title: item.title,
        href:
          item.type === 'request' && item.requestId
            ? `/solicitacoes/${encodeURIComponent(item.requestId)}`
            : `/${item.conversation ? 'conversas' : 'interacoes'}/${encodeURIComponent(item.id)}`,
        occurredAt: item.occurredAt,
        status: null,
      }));
  }

  loadDetail(citizenId: string): CitizenDetail | null {
    const citizen = this.citizens().find((citizen) => citizen.id === citizenId);
    if (!citizen) return null;
    const contacts = this.contacts()[citizenId];
    const referrerName = citizen.referrerId
      ? this.citizens().find(({ id }) => id === citizen.referrerId)?.name
      : undefined;
    // O campo antigo não é exposto nem reinterpretado como avaliação.
    const { voteEstimate: _legacyCitizenEstimate, ...profile } = citizen as CitizenDetail & {
      voteEstimate?: unknown;
    };
    const { voteEstimate: _legacyEditEstimate, ...edits } = (this.profileEdits()[citizenId] ??
      {}) as CitizenProfileEdits[string] & { voteEstimate?: unknown };
    const rating = edits.cabinetRating === undefined ? profile.cabinetRating : edits.cabinetRating;
    return {
      ...profile,
      ...edits,
      cabinetRating: isCabinetRating(rating) ? rating : null,
      personalData: referrerName
        ? citizen.personalData.map((field) =>
            field.label === 'Indicado por' ? { ...field, value: referrerName } : field,
          )
        : citizen.personalData,
      interactions: contacts ?? citizen.interactions,
      requests: this.requestsForCitizen(citizenId),
    };
  }

  private requestsForCitizen(citizenId: string): readonly CitizenRequest[] {
    return this.requests()
      .filter((entry) => entry.citizenId === citizenId)
      .map(({ record }) => this.requestWithDepartment(record));
  }

  private requestWithDepartment(request: CitizenRequest): CitizenRequest {
    const departmentId = this.requestExtras()[request.id]?.departmentId;
    const department = this.departments().find((item) => item.id === departmentId);
    return department ? { ...request, department: department.name } : request;
  }

  saveRequest(id: string | null, draft: RequestEditorDraft): string {
    const title = draft.title.trim();
    const description = draft.description.trim();
    if (!title || title.length > 120 || !description || description.length > 5000)
      throw new Error('Informe título de até 120 caracteres e descrição de até 5.000 caracteres.');
    const department = this.departments().find((item) => item.id === draft.departmentId);
    if (draft.departmentId && !department) throw new Error('Selecione um departamento válido.');
    if (draft.patternId && !this.listRequestPatterns().some((item) => item.id === draft.patternId))
      throw new Error('Selecione um padrão de solicitação válido.');
    if (
      !REQUEST_PRIORITIES.some((priority) => priority === draft.priority) ||
      !['pending', 'completed'].includes(draft.status)
    )
      throw new Error('Informe uma prioridade e situação válidas.');
    if (draft.dueAt && !Number.isFinite(Date.parse(draft.dueAt)))
      throw new Error('Informe um prazo válido.');
    const dueAt = draft.dueAt ? new Date(draft.dueAt).toISOString() : '';
    const address =
      draft.address === undefined && id
        ? (this.requests().find(({ record }) => record.id === id)?.record.address ?? null)
        : normalizePostalAddress(draft.address);
    const previousLabels = id
      ? (this.requests().find(({ record }) => record.id === id)?.record.labelIds ?? [])
      : [];
    const selectedLabels =
      draft.labelIds === undefined ? previousLabels : this.validateTaskLabelIds(draft.labelIds);
    const labelsChanged =
      [...new Set(previousLabels)].sort().join('|') !== [...selectedLabels].sort().join('|');
    const fields = {
      ...(labelsChanged ? { labelIds: selectedLabels } : {}),
      address,
      title,
      description,
      dueAt,
      priority: draft.priority,
      status: draft.status,
      department: department?.name ?? '',
    };
    const departmentId = department?.id ?? '';
    if (!id) {
      return this.createRequest(draft.citizenId, {
        ...fields,
        departmentId,
        patternId: draft.patternId,
        occurredAt: new Date().toISOString(),
        direction: draft.citizenId ? 'passive' : 'active',
      });
    }
    const entry = this.requests().find(({ record }) => record.id === id);
    const extras = this.requestExtras()[id];
    if (!entry || !extras) throw new Error('Solicitação não encontrada.');
    if (draft.citizenId && !this.citizens().some((citizen) => citizen.id === draft.citizenId))
      throw new Error('Selecione um munícipe válido.');
    const previous = entry.record;
    const updated: CitizenRequest = { ...previous, ...fields };
    const changed = [
      entry.citizenId !== draft.citizenId && 'Munícipe solicitante',
      labelsChanged && 'Categorias',
      previous.title !== title && 'Título',
      previous.description !== description && 'Descrição',
      JSON.stringify(previous.address ?? null) !== JSON.stringify(address) &&
        'Endereço da solicitação',
      (previous.dueAt || dueAt) && Date.parse(previous.dueAt) !== Date.parse(dueAt) && 'Prazo',
      previous.priority !== draft.priority && 'Prioridade',
      previous.status !== draft.status && 'Situação',
      extras.departmentId !== departmentId && 'Departamento',
      extras.patternId !== draft.patternId && 'Padrão',
    ].filter(Boolean);
    if (!changed.length) return id;
    this.requests.update((entries) =>
      entries.map((item) =>
        item.record.id === id ? { ...item, citizenId: draft.citizenId, record: updated } : item,
      ),
    );
    this.updateRequest(id, (value) => ({ ...value, departmentId, patternId: draft.patternId }));
    this.team.notifyMentions(
      `${previous.title}\n${previous.description}`,
      `${title}\n${description}`,
      { kind: 'request', id, title },
    );
    return id;
  }

  createRequest(citizenId: string | null, request: NewCitizenRequest): string {
    const address = normalizePostalAddress(request.address);
    const labelIds = this.validateTaskLabelIds(request.labelIds ?? []);
    if (
      !request.title.trim() ||
      request.title.length > 120 ||
      !request.description.trim() ||
      request.description.length > 5000 ||
      !Number.isFinite(Date.parse(request.occurredAt)) ||
      (request.dueAt && !Number.isFinite(Date.parse(request.dueAt)))
    )
      throw new Error('Revise título, descrição e datas da solicitação.');
    if (citizenId && !this.citizens().some(({ id }) => id === citizenId))
      throw new Error('Munícipe não encontrado.');
    if (request.patternId && !this.requestPatterns().some(({ id }) => id === request.patternId))
      throw new Error('Padrão não encontrado.');
    const department = this.departments().find(({ id, name }) =>
      request.departmentId ? id === request.departmentId : name === request.department,
    );
    if ((request.departmentId || request.department) && !department)
      throw new Error('Departamento não encontrado.');
    const year = request.occurredAt.slice(0, 4);
    const latest = this.requests().reduce((max, { record }) => {
      const [protocolYear, serial] = record.protocol.split('-');
      return protocolYear === year ? Math.max(max, Number(serial) || 0) : max;
    }, 0);
    const id = `request-${crypto.randomUUID()}`;
    const record: CitizenRequest = {
      labelIds,
      address,
      id,
      title: request.title,
      description: request.description,
      department: department?.name ?? '',
      protocol: `${year}-${String(latest + 1).padStart(4, '0')}`,
      createdAt: request.occurredAt,
      createdBy: this.team.actor.name,
      direction: request.direction,
      status: request.status ?? 'pending',
      priority: request.priority ?? 'Normal',
      dueAt: request.dueAt ?? '',
      history: [],
    };
    this.requestExtras.update((extras) => ({
      ...extras,
      [id]: {
        departmentId: department?.id ?? '',
        patternId: request.patternId ?? null,
        awareness: [],
        attachments: [],
        tasks: [],
        comments: [],
        changes: [],
      },
    }));
    this.requests.update((entries) => [{ citizenId, record }, ...entries]);
    this.team.notifyMentions('', `${record.title}\n${record.description}`, {
      kind: 'request',
      id,
      title: record.title,
    });
    this.startAutomations({
      kind: 'request-created',
      id,
      title: record.title,
      patternId: request.patternId ?? null,
    });
    return id;
  }

  loadActivityDetail(kind: ActivityKind, id: string): ActivityRecord | null {
    if (kind === 'request') {
      const entry = this.requests().find(({ record }) => record.id === id);
      if (!entry) return null;
      const person = this.citizens().find((item) => item.id === entry.citizenId);
      const citizen = person ? activityCitizenSummary(person) : null;
      return {
        kind,
        citizen,
        record: this.requestWithDepartment(entry.record),
        interactions: [
          ...new Map(
            [
              ...(this.contacts()[entry.citizenId ?? ''] ?? person?.interactions ?? []),
              ...Object.values(this.contacts()).flat(),
              ...(this.requestContacts()[id] ?? []),
            ]
              .filter((item) => item.requestId === id)
              .map((item) => [item.id, item]),
          ).values(),
        ],
      };
    }
    for (const summary of this.citizens()) {
      const citizen = activityCitizenSummary(summary);
      const interactions = this.contacts()[summary.id] ?? summary.interactions ?? [];
      if (kind === 'appointment') {
        const record = (summary.appointments ?? []).find((item) => item.id === id);
        if (record) return { kind, citizen, record };
      } else {
        const record = interactions.find((item) => item.id === id);
        if (!record) continue;
        const linkedRequest = this.requests().find(
          (item) => item.record.id === record.requestId,
        )?.record;
        const request = linkedRequest ? this.requestWithDepartment(linkedRequest) : null;
        if (kind === 'interaction') return { kind, citizen, record, request };
        if (record.conversation)
          return {
            kind,
            citizen,
            record,
            request,
            messages: record.conversation.messages,
            status: record.conversation.status,
          };
      }
    }
    if (kind !== 'appointment') {
      for (const [requestId, contacts] of Object.entries(this.requestContacts())) {
        const record = contacts.find((item) => item.id === id);
        if (!record) continue;
        const detail = this.loadActivityDetail('request', requestId);
        if (detail?.kind !== 'request') continue;
        if (kind === 'interaction')
          return { kind, citizen: detail.citizen, record, request: detail.record };
        if (record.conversation) {
          return {
            kind,
            citizen: detail.citizen,
            record,
            request: detail.record,
            messages: record.conversation.messages,
            status: record.conversation.status,
          };
        }
      }
    }
    return null;
  }

  loadRequestForEdit(id: string): RequestEditingData | null {
    const entry = this.requests().find(({ record }) => record.id === id);
    if (!entry) return null;
    const record = entry.record;
    const person = this.citizens().find((item) => item.id === entry.citizenId);
    const extras = this.requestExtras()[id];
    return {
      citizen: person
        ? {
            id: person.id,
            name: person.name,
            address: person.address,
            neighborhood: person.neighborhood,
            cra: person.cra,
            photos: person.photos.slice(0, 1),
            observations: this.profileEdits()[person.id]?.observations ?? person.observations,
          }
        : null,
      request: {
        id: record.id,
        protocol: record.protocol,
        title: record.title,
        description: record.description,
        dueAt: record.dueAt,
        priority: record.priority,
        status: record.status,
        address: record.address,
        labelIds: record.labelIds,
      },
      extras: { departmentId: extras?.departmentId ?? '', patternId: extras?.patternId ?? null },
    };
  }

  loadRequestOverview(id: string): RequestOverview | null {
    const entry = this.requests().find((entry) => entry.record.id === id);
    if (!entry) return null;
    const extras = this.requestExtras()[id];
    if (!extras) return null;
    const { history, ...request } = this.requestWithDepartment(entry.record);
    const interactions = this.loadActivityDetail('request', id);
    return {
      citizen: this.loadRequestForEdit(id)?.citizen ?? null,
      request,
      departmentId: extras.departmentId,
      patternId: extras.patternId,
      taskIds: (extras.tasks ?? []).map((task) => task.id),
      counts: {
        comments: extras.comments?.length ?? 0,
        attachments: extras.attachments?.length ?? 0,
        tasks: extras.tasks?.length ?? 0,
        completedTasks: (extras.tasks ?? []).filter((task) => !!task.completedAt).length,
        interactions:
          interactions?.kind === 'request'
            ? interactions.interactions.filter(
                (item) =>
                  item.type !== 'request' &&
                  INTERACTION_TYPES.some((type) => type.value === item.type),
              ).length
            : 0,
      },
    };
  }

  loadRequestSection(id: string, section: RequestDetailSection): RequestSectionData | null {
    const entry = this.requests().find((entry) => entry.record.id === id);
    const stored = this.requestExtras()[id];
    if (!entry || !stored) return null;
    const extras: RequestExtras = {
      ...stored,
      tasks: stored.tasks ?? [],
      comments: stored.comments ?? [],
      attachments: stored.attachments ?? [],
      changes: stored.changes ?? [],
      awareness: stored.awareness ?? [],
    };
    switch (section) {
      case 'tasks':
        return { section, tasks: extras.tasks, automations: this.requestAutomationSummaries(id) };
      case 'attachments':
        return { section, attachments: extras.attachments };
      case 'awareness':
        return { section, awareness: this.requestAwarenessViews(id) };
      default: {
        const detail = this.loadActivityDetail('request', id);
        if (!detail || detail.kind !== 'request') return null;
        const timeline = requestTimeline(
          { ...detail.record, history: detail.record.history ?? [] },
          extras,
          detail.interactions,
        );
        return {
          section,
          timeline:
            section === 'comments'
              ? timeline.filter((item) => item.type === 'comment')
              : section === 'interactions'
                ? timeline.filter(
                    (item) =>
                      item.type !== 'request' &&
                      INTERACTION_TYPES.some((type) => type.value === item.type),
                  )
                : timeline,
          comments: extras.comments,
          tasks: extras.tasks,
        };
      }
    }
  }

  private requestAwarenessViews(id: string): RequestWorkspace['awareness'] {
    const extras = this.requestExtras()[id];
    return extras.awareness.flatMap((link) => {
      const person = this.citizens().find((item) => item.id === link.citizenId);
      return person
        ? [
            {
              ...link,
              citizen: {
                id: person.id,
                name: person.name,
                initials: person.initials,
                neighborhood: person.neighborhood,
                phone: person.phone,
              },
            },
          ]
        : [];
    });
  }

  private requestAutomationSummaries(id: string): RequestWorkspace['automations'] {
    return this.automation.requestRuns(id).map((run) => ({
      id: run.id,
      name: run.ruleName,
      pendingCount: run.steps.filter((step) => !step.taskId).length,
      totalCount: run.steps.length,
      error: run.error,
    }));
  }

  loadRequestWorkspace(id: string): RequestWorkspace | null {
    const detail = this.loadActivityDetail('request', id);
    if (!detail || detail.kind !== 'request') return null;
    const citizen = detail.citizen ? this.loadDetail(detail.citizen.id) : null;
    const extras = this.requestExtras()[id];
    return {
      citizen,
      request: detail.record,
      extras,
      awareness: this.requestAwarenessViews(id),
      automations: this.requestAutomationSummaries(id),
      timeline: requestTimeline(detail.record, extras, detail.interactions),
    };
  }

  loadCitizenTimeline(citizenId: string): readonly TimelineEntry[] {
    const citizen = this.loadDetail(citizenId);
    if (!citizen) return [];
    const requestIds = new Set(citizen.requests.map((request) => request.id));
    return [
      ...citizen.interactions.filter((item) => !item.requestId || !requestIds.has(item.requestId)),
      ...citizen.requests.flatMap((request) =>
        requestTimeline(request, this.requestExtras()[request.id], citizen.interactions),
      ),
      ...Object.entries(this.requestExtras()).flatMap(([requestId, extras]): TimelineEntry[] => {
        const link = (extras.awareness ?? []).find((item) => item.citizenId === citizenId);
        if (!link) return [];
        const entry = this.requests().find(({ record }) => record.id === requestId);
        if (!entry) return [];
        const request = this.requestWithDepartment(entry.record);
        return [
          {
            id: link.id,
            type: 'request-update',
            title: `Vinculado para ciência: ${request.title}`,
            description: 'Munícipe vinculado para receber ciência desta propositura.',
            department: request.department,
            author: link.author,
            occurredAt: link.createdAt,
            protocol: request.protocol,
            requestId,
            route: ['/solicitacoes', requestId],
            fragment: 'request-awareness',
            contextLabel: 'Vínculo de ciência',
          },
        ];
      }),
    ].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  }

  listTaskLabels(): readonly TaskLabel[] {
    return [...this.taskLabels()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async loadTaskLabelManagement(query: string): Promise<TaskLabelManagementResult> {
    const labels = this.listTaskLabels();
    const terms = this.normalizeDepartmentName(query).split(/\s+/u).filter(Boolean);
    const items = labels.filter((label) => {
      const text = this.normalizeDepartmentName(label.name);
      return terms.every((term) => text.includes(term));
    });
    return { items, total: labels.length, defaultColor: this.initial.taskLabelDefaultColor };
  }

  async saveTaskLabel(id: string | null, draft: TaskLabelDraft): Promise<TaskLabel> {
    const labels = this.taskLabels();
    const name = draft.name.trim().replace(/\s+/gu, ' ');
    if (!name || name.length > 60) throw new Error('Informe um nome com até 60 caracteres.');
    const existing = id === null ? null : labels.find((label) => label.id === id);
    if (id !== null && !existing) throw new Error('Categoria não encontrada.');
    if (!/^#[0-9a-f]{6}$/i.test(draft.color)) throw new Error('Escolha uma cor válida.');
    if (
      labels.some(
        (label) =>
          label.id !== id &&
          this.normalizeDepartmentName(label.name) === this.normalizeDepartmentName(name),
      )
    ) {
      throw new Error('Já existe uma categoria com esse nome.');
    }
    const color = draft.color.toLowerCase();
    if (existing?.name === name && existing.color === color) return existing;
    const label: TaskLabel = { id: id ?? `task-label-${crypto.randomUUID()}`, name, color };
    this.taskLabels.set(
      id === null ? [...labels, label] : labels.map((item) => (item.id === id ? label : item)),
    );
    return label;
  }

  async deleteTaskLabel(id: string): Promise<void> {
    const labels = this.taskLabels();
    if (!labels.some((label) => label.id === id)) throw new Error('Categoria não encontrada.');
    if (this.automation.usesLabel(id))
      throw new Error(
        'Esta categoria está em uma tarefa modelo ou etapa pendente de automação. Remova os vínculos antes de excluir.',
      );
    if (
      [
        ...this.independentTasks(),
        ...Object.values(this.requestExtras()).flatMap((extras) => extras.tasks ?? []),
      ].some((task) => task.labelIds.includes(id))
    ) {
      throw new Error(
        'Esta categoria está vinculada a tarefas. Remova os vínculos antes de excluir.',
      );
    }
    if (this.requests().some(({ record }) => record.labelIds?.includes(id)))
      throw new Error(
        'Esta categoria está vinculada a solicitações. Remova os vínculos antes de excluir.',
      );
    this.taskLabels.set(labels.filter((label) => label.id !== id));
  }

  private validateTaskLabelIds(ids: readonly string[]): readonly string[] {
    if (!Array.isArray(ids)) throw new Error('Confira as categorias selecionadas.');
    const unique = [...new Set(ids)];
    if (unique.some((id) => !this.taskLabels().some((label) => label.id === id))) {
      throw new Error(
        'Uma categoria selecionada não existe mais. Revise as categorias selecionadas.',
      );
    }
    return unique;
  }

  listDepartments(): readonly Department[] {
    return this.departments();
  }
  searchDepartments(query: string): readonly DepartmentOption[] {
    const terms = this.normalizeDepartmentName(query).split(/\s+/u).filter(Boolean);
    return departmentOptions(this.departments()).filter(({ label }) => {
      const text = this.normalizeDepartmentName(label);
      return terms.every((term) => text.includes(term));
    });
  }

  listRequestPatterns(): readonly RequestPattern[] {
    return this.requestPatterns();
  }

  async loadRequestPatternManagement(query: string): Promise<RequestPatternManagementResult> {
    const patterns = this.requestPatterns();
    const departments = departmentOptions(this.departments());
    const departmentLabels = new Map(departments.map(({ id, label }) => [id, label]));
    const counts = new Map<string, number>();
    for (const { patternId } of Object.values(this.requestExtras())) {
      if (patternId) counts.set(patternId, (counts.get(patternId) ?? 0) + 1);
    }
    const terms = this.normalizeDepartmentName(query).split(/\s+/u).filter(Boolean);
    const items = patterns
      .map((pattern) => ({
        ...pattern,
        departmentLabel:
          departmentLabels.get(pattern.departmentId) ?? 'Departamento não encontrado',
        requestCount: counts.get(pattern.id) ?? 0,
      }))
      .filter((pattern) => {
        const text = this.normalizeDepartmentName(`${pattern.name} ${pattern.departmentLabel}`);
        return terms.every((term) => text.includes(term));
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return { items, total: patterns.length, departments };
  }

  async saveRequestPattern(id: string | null, draft: RequestPatternDraft): Promise<RequestPattern> {
    const patterns = this.requestPatterns();
    const name = draft.name.trim().replace(/\s+/gu, ' ');
    if (!name || name.length > 120) throw new Error('Informe um nome com até 120 caracteres.');
    const existing = id === null ? null : patterns.find((pattern) => pattern.id === id);
    if (id !== null && !existing) throw new Error('Padrão não encontrado.');
    if (!this.departments().some((department) => department.id === draft.departmentId)) {
      throw new Error('Selecione um departamento existente.');
    }
    if (
      patterns.some(
        (pattern) =>
          pattern.id !== id &&
          this.normalizeDepartmentName(pattern.name) === this.normalizeDepartmentName(name),
      )
    ) {
      throw new Error('Já existe um padrão com esse nome.');
    }
    if (existing?.name === name && existing.departmentId === draft.departmentId) return existing;
    const pattern: RequestPattern = {
      id: id ?? `pattern-${crypto.randomUUID()}`,
      name,
      departmentId: draft.departmentId,
    };
    this.requestPatterns.set(
      id === null
        ? [...patterns, pattern]
        : patterns.map((item) => (item.id === id ? pattern : item)),
    );
    return pattern;
  }

  async deleteRequestPattern(id: string): Promise<void> {
    const patterns = this.requestPatterns();
    if (!patterns.some((pattern) => pattern.id === id)) throw new Error('Padrão não encontrado.');
    if (this.automation.usesPattern(id))
      throw new Error('Este padrão está em uma automação. Remova o vínculo antes de excluir.');
    if (Object.values(this.requestExtras()).some((extras) => extras.patternId === id)) {
      throw new Error(
        'Este padrão está vinculado a solicitações. Remova os vínculos antes de excluir.',
      );
    }
    this.requestPatterns.set(patterns.filter((pattern) => pattern.id !== id));
  }

  assignRequestDepartment(requestId: string, departmentId: string): void {
    const department = this.departments().find((item) => item.id === departmentId);
    if (!department) throw new Error('Departamento não encontrado.');
    if (this.requestExtras()[requestId]?.departmentId === departmentId) return;
    this.updateRequest(requestId, (extras) => ({ ...extras, departmentId }));
  }

  saveDepartment(id: string | null, draft: DepartmentDraft): Department {
    const name = draft.name.trim().replace(/\s+/gu, ' ');
    const departments = this.departments();
    if (!name || name.length > 120) {
      throw new Error('Informe um nome com até 120 caracteres.');
    }
    if (id && !departments.some((item) => item.id === id)) {
      throw new Error('Departamento não encontrado.');
    }
    if (id === 'dept-gabinete') {
      throw new Error('O Gabinete é a unidade interna padrão do sistema.');
    }
    if (draft.parentId && !departments.some((item) => item.id === draft.parentId)) {
      throw new Error('A unidade superior selecionada não existe.');
    }
    if (id && draft.parentId && departmentScopeIds(departments, [id]).has(draft.parentId)) {
      throw new Error('A unidade superior não pode ser a própria unidade nem uma subordinada.');
    }
    if (
      departments.some(
        (item) =>
          item.id !== id &&
          item.parentId === draft.parentId &&
          this.normalizeDepartmentName(item.name) === this.normalizeDepartmentName(name),
      )
    ) {
      throw new Error('Já existe uma unidade com esse nome sob a mesma unidade superior.');
    }
    const department = { id: id ?? `dept-${crypto.randomUUID()}`, name, parentId: draft.parentId };
    this.departments.set(
      id
        ? departments.map((item) => (item.id === id ? department : item))
        : [...departments, department],
    );
    return department;
  }

  deleteDepartment(id: string): void {
    const departments = this.departments();
    if (!departments.some((item) => item.id === id)) {
      throw new Error('Departamento não encontrado.');
    }
    if (id === 'dept-gabinete') {
      throw new Error('O Gabinete é a unidade interna padrão do sistema.');
    }
    if (departments.some((item) => item.parentId === id)) {
      throw new Error('Mova ou remova as unidades subordinadas antes de excluir.');
    }
    if (
      Object.values(this.requestExtras()).some((item) => item.departmentId === id) ||
      this.listRequestPatterns().some((item) => item.departmentId === id)
    ) {
      throw new Error('Este departamento está vinculado a solicitações ou padrões.');
    }
    if (
      [...Object.values(this.contacts()), ...Object.values(this.requestContacts())].some(
        (contacts) => contacts.some((contact) => contact.departmentId === id),
      )
    ) {
      throw new Error('Este departamento está vinculado a contatos.');
    }
    this.departments.set(departments.filter((item) => item.id !== id));
  }

  createAndAssignDepartment(requestId: string, name: string): void {
    if (!this.requestExtras()[requestId]) throw new Error('Solicitação não encontrada.');
    const normalized = this.normalizeDepartmentName(name);
    const existing = this.departments().find(
      (item) => item.parentId === null && this.normalizeDepartmentName(item.name) === normalized,
    );
    this.assignRequestDepartment(
      requestId,
      (existing ?? this.saveDepartment(null, { name, parentId: null })).id,
    );
  }

  private normalizeDepartmentName(value: string): string {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
  }

  assignRequestPattern(requestId: string, patternId: string | null): void {
    const pattern = this.requestPatterns().find((item) => item.id === patternId);
    if (patternId && !pattern) throw new Error('Padrão não encontrado.');
    if (this.requestExtras()[requestId]?.patternId === patternId) return;
    this.updateRequest(requestId, (extras) => ({ ...extras, patternId }));
  }

  addRequestComment(requestId: string, comment: NewRequestComment): void {
    if (!comment.text.trim() || comment.text.length > 5000)
      throw new Error('Escreva um comentário de até 5.000 caracteres.');
    const commentId = `comment-${crypto.randomUUID()}`;
    this.updateRequest(requestId, (extras) => {
      if (comment.taskId && !extras.tasks.some((task) => task.id === comment.taskId))
        throw new Error('Tarefa não encontrada.');
      if (
        comment.parentId &&
        !extras.comments.some(
          (parent) => parent.id === comment.parentId && parent.taskId === comment.taskId,
        )
      )
        throw new Error('O comentário original não pertence a este contexto.');
      return {
        ...extras,
        comments: [
          ...extras.comments,
          {
            ...comment,
            id: commentId,
            author: this.team.actor.name,
            createdAt: new Date().toISOString(),
          },
        ],
      };
    });
    if (comment.taskId) {
      const task = this.requestExtras()[requestId].tasks.find(
        (item) => item.id === comment.taskId,
      )!;
      this.team.notifyMentions('', comment.text, {
        taskId: task.id,
        taskTitle: task.title,
        commentId,
        requestId,
      });
    } else {
      const request = this.requests().find(({ record }) => record.id === requestId)?.record;
      if (request)
        this.team.notifyMentions('', comment.text, {
          kind: 'request',
          id: requestId,
          title: request.title,
          commentId,
        });
    }
  }

  addRequestAttachments(requestId: string, attachments: readonly RequestAttachment[]): void {
    this.updateRequest(requestId, (extras) => ({
      ...extras,
      attachments: [...extras.attachments, ...attachments],
    }));
  }

  addRequestAwareness(requestId: string, citizenId: string): void {
    const detail = this.loadRequestWorkspace(requestId);
    if (!detail) throw new Error('Solicitação não encontrada.');
    const citizen = this.citizens().find((item) => item.id === citizenId);
    if (!citizen) throw new Error('Munícipe não encontrado.');
    if (detail.citizen?.id === citizenId)
      throw new Error('O solicitante já está vinculado à solicitação.');
    this.updateRequest(requestId, (extras) => {
      if (extras.awareness.some((item) => item.citizenId === citizenId))
        throw new Error('Este munícipe já está vinculado para ciência.');
      const now = new Date().toISOString();
      const id = `awareness-${crypto.randomUUID()}`;
      return {
        ...extras,
        awareness: [
          ...extras.awareness,
          { id, citizenId, createdAt: now, author: this.team.actor.name },
        ],
        changes: [
          ...extras.changes,
          {
            author: this.team.actor.name,
            id: `${id}-created`,
            title: 'Munícipe vinculado para ciência',
            description: citizen.name,
            occurredAt: now,
          },
        ],
      };
    });
  }

  removeRequestAwareness(requestId: string, awarenessId: string): void {
    this.updateRequest(requestId, (extras) => {
      const link = extras.awareness.find((item) => item.id === awarenessId);
      if (!link) throw new Error('Vínculo de ciência não encontrado.');
      const citizen = this.citizens().find((item) => item.id === link.citizenId);
      return {
        ...extras,
        awareness: extras.awareness.filter((item) => item.id !== awarenessId),
        changes: [
          ...extras.changes,
          {
            author: this.team.actor.name,
            id: crypto.randomUUID(),
            title: 'Vínculo de ciência removido',
            description: citizen?.name ?? 'Munícipe',
            occurredAt: new Date().toISOString(),
          },
        ],
      };
    });
  }

  registerRequestContact(requestId: string, contact: NewCitizenInteraction): void {
    if (contact.type === 'request') throw new Error('Use a criação de solicitação.');
    const entry = this.requests().find(({ record }) => record.id === requestId);
    const extras = this.requestExtras()[requestId];
    if (!entry || !extras) throw new Error('Solicitação não encontrada.');
    const request = this.requestWithDepartment(entry.record);
    const citizen = this.citizens().find((person) => person.id === entry.citizenId);
    const value = {
      ...contact,
      requestId,
      protocol: request.protocol,
      ...(extras.departmentId
        ? { department: request.department, departmentId: extras.departmentId }
        : {}),
    };
    if (citizen) {
      this.registerContact(citizen.id, value);
      return;
    }
    const interaction = this.createInteractionRecord(value);
    this.requestContacts.update((items) => ({
      ...items,
      [requestId]: [interaction, ...(items[requestId] ?? [])],
    }));
    this.notifyInteractionMentions(interaction);
    this.startInteractionAutomations(interaction);
  }

  addRequestTask(requestId: string, task: NewRequestTask): string {
    return this.appendTasks(requestId, [task])[0].id;
  }

  private appendTasks(
    requestId: string | null,
    drafts: readonly (NewRequestTask & { automation?: Task['automation'] })[],
  ): readonly Task[] {
    drafts.forEach((draft) => this.validateTaskDraft(draft));
    const now = new Date().toISOString();
    // Valida o lote completo antes de criar qualquer tarefa.
    const tasks: readonly Task[] = drafts.map((draft) => ({
      ...draft,
      id: `task-${crypto.randomUUID()}`,
      assigneeIds: this.team.validateAssignees(draft.assigneeIds),
      labelIds: this.validateTaskLabelIds(draft.labelIds),
      createdBy: this.team.actor.name,
      createdAt: now,
      completedAt: draft.status === 'completed' ? now : null,
      status: draft.status ?? 'todo',
      priority: draft.priority ?? 'normal',
      customColumnId: draft.customColumnId ?? null,
    }));
    const history = tasks.flatMap((task) => {
      const event = taskHistoryEvent(
        null,
        task,
        this.team.actor,
        this.team.users,
        this.kanbanColumns(),
        now,
        this.taskLabels(),
      );
      return event ? [event] : [];
    });
    if (requestId === null) {
      this.independentTasks.update((items) => [...items, ...tasks]);
    } else {
      this.updateRequest(requestId, (extras) => ({
        ...extras,
        tasks: [...extras.tasks, ...tasks],
      }));
    }
    this.taskHistory.update((events) => [...events, ...history]);
    for (const task of tasks) {
      this.team.notifyMentions('', `${task.title}\n${task.description}`, {
        taskId: task.id,
        taskTitle: task.title,
        ...(requestId ? { requestId } : {}),
      });
    }
    return tasks;
  }

  private automationCatalog(): AutomationCatalog {
    return {
      patterns: this.requestPatterns(),
      interactionTypes: INTERACTION_TYPES.flatMap(({ value, label }) =>
        value === 'request' ? [] : [{ value, label }],
      ),
      interactionChannels: INTERACTION_CHANNELS,
      users: this.team.users,
      labels: this.taskLabels(),
      defaultAssigneeIds: [this.team.actor.id],
    };
  }

  listRequestAutomationPlans(
    patternId: string | null,
    requestId?: string,
  ): readonly RequestAutomationPlan[] {
    if (requestId !== undefined && this.requestExtras()[requestId]?.patternId !== patternId) {
      return [];
    }
    return this.automation.requestPlans(patternId, requestId);
  }

  startRequestAutomation(requestId: string, ruleId: string): void {
    const entry = this.requests().find(({ record }) => record.id === requestId);
    const extras = this.requestExtras()[requestId];
    if (!entry || !extras) throw new Error('Solicitação não encontrada.');
    this.startAutomations(
      {
        kind: 'request-created',
        id: requestId,
        title: entry.record.title,
        patternId: extras.patternId,
      },
      ruleId,
    );
  }

  async loadAutomationWorkspace(query: string) {
    return this.automation.workspace(query, this.automationCatalog(), [
      ...this.independentTasks(),
      ...Object.values(this.requestExtras()).flatMap((extras) => extras.tasks ?? []),
    ]);
  }
  async saveAutomationTemplate(
    id: string | null,
    version: number | null,
    draft: TaskTemplateDraft,
  ) {
    const previous = this.automation.snapshot().templates.find((template) => template.id === id);
    const saved = this.automation.saveTemplate(id, version, draft, this.automationCatalog());
    this.team.notifyMentions(
      `${previous?.title ?? ''}\n${previous?.description ?? ''}`,
      `${saved.title}\n${saved.description}`,
      { kind: 'template', id: saved.id, title: saved.title },
    );
    return saved;
  }
  async deleteAutomationTemplate(id: string, version: number) {
    this.automation.deleteTemplate(id, version);
  }
  async saveAutomationSet(id: string | null, version: number | null, draft: TaskSetDraft) {
    return this.automation.saveSet(id, version, draft);
  }
  async deleteAutomationSet(id: string, version: number) {
    this.automation.deleteSet(id, version);
  }
  async saveAutomationRule(id: string | null, version: number | null, draft: AutomationRuleDraft) {
    return this.automation.saveRule(id, version, draft, this.automationCatalog());
  }
  async deleteAutomationRule(id: string, version: number) {
    this.automation.deleteRule(id, version);
  }
  async retryAutomationRun(id: string) {
    this.advanceAutomation(id);
    const { error } = this.automation.run(id);
    if (error) throw new Error(error);
  }

  private startAutomations(event: AutomationEvent, ruleId?: string): void {
    for (const run of this.automation.start(event, this.team.actor.name, ruleId)) {
      this.advanceAutomation(run.id);
    }
  }

  private startInteractionAutomations(interaction: CitizenInteraction): void {
    if (interaction.type === 'request') return;
    this.startAutomations({
      kind: 'interaction-created',
      id: interaction.id,
      title: interaction.title,
      interactionType: interaction.type,
      channel: interaction.channel ?? null,
      requestId: interaction.requestId ?? null,
    });
  }

  private advanceAfterCompletion(before: Task | null, task: Task): void {
    if (task.automation && before?.status !== 'completed' && task.status === 'completed') {
      this.advanceAutomation(task.automation.runId);
    }
  }

  private advanceAutomation(runId: string): void {
    const run = this.automation.run(runId);
    const requestId = run.requestId;
    try {
      const existingTasks =
        requestId === null
          ? this.independentTasks()
          : (this.requestExtras()[requestId]?.tasks ?? []);
      // Recupera a associação mesmo se houver falha após gravar as tarefas.
      const existing = new Map(
        existingTasks
          .filter((task) => task.automation?.runId === run.id)
          .map((task) => [task.automation!.stepId, task.id]),
      );
      this.automation.record(run.id, existing);
      const ready = this.automation.ready(this.automation.run(run.id), existingTasks);
      if (!ready.length) return;
      const drafts = ready.map((step) => {
        let dueAt = '';
        if (step.template.dueInDays !== null) {
          const date = new Date();
          date.setUTCDate(date.getUTCDate() + step.template.dueInDays);
          // Prazo em dias corridos no calendário de São Paulo, contado da criação desta tarefa.
          dueAt =
            new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(date) +
            'T23:59:00-03:00';
        }
        return {
          title: step.template.title,
          description: step.template.description,
          assigneeIds: step.template.assigneeIds,
          labelIds: step.template.labelIds,
          priority: step.template.priority,
          dueAt,
          automation: {
            runId: run.id,
            ruleId: run.ruleId,
            ruleName: run.ruleName,
            stepId: step.id,
            templateId: step.template.id,
            templateVersion: step.template.version,
          },
        };
      });
      const tasks = this.appendTasks(requestId, drafts);
      this.automation.record(
        run.id,
        new Map(ready.map((step, index) => [step.id, tasks[index].id])),
      );
    } catch (error: unknown) {
      // A solicitação ou conclusão já gravada continua válida. A execução pode ser retomada sem repetir etapas criadas.
      this.automation.record(
        run.id,
        new Map(),
        error instanceof Error ? error.message : 'Não foi possível criar as próximas tarefas.',
      );
    }
  }

  setRequestTaskCompleted(requestId: string, taskId: string, completed: boolean): void {
    const task = this.requestExtras()[requestId]?.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error('Tarefa não encontrada.');
    if (!!task.completedAt === completed) return;
    this.moveKanbanTask(taskId, completed ? 'completed' : 'todo');
  }

  private updateRequest(id: string, update: (extras: RequestExtras) => RequestExtras): void {
    this.requestExtras.update((items) => {
      if (!items[id]) throw new Error('Solicitação não encontrada.');
      return { ...items, [id]: update(items[id]) };
    });
  }

  saveObservations(citizenId: string, text: string): void {
    if (text.length > 5000) throw new Error('A observação deve ter até 5.000 caracteres.');
    const citizen = this.loadDetail(citizenId);
    if (!citizen) throw new Error('Munícipe não encontrado.');
    this.profileEdits.update((edits) => ({
      ...edits,
      [citizenId]: { ...edits[citizenId], observations: text },
    }));
    this.team.notifyMentions(citizen.observations, text, {
      kind: 'citizen',
      id: citizenId,
      title: citizen.name,
    });
  }

  saveCabinetRating(citizenId: string, rating: CabinetRating | null): void {
    if (!this.citizens().some(({ id }) => id === citizenId))
      throw new Error('Munícipe não encontrado.');
    if (rating !== null && !isCabinetRating(rating))
      throw new Error('Selecione uma avaliação de 1 a 5 estrelas.');
    this.profileEdits.update((edits) => ({
      ...edits,
      [citizenId]: { ...edits[citizenId], cabinetRating: rating },
    }));
  }

  listCategories(): readonly string[] {
    return this.categoryCatalog();
  }

  async loadCitizenCategories(): Promise<readonly string[]> {
    return [...this.categoryCatalog()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }

  async createCitizenCategory(name: string): Promise<string> {
    await Promise.resolve();
    return this.upsertCitizenCategory(name);
  }

  private upsertCitizenCategory(name: string): string {
    const value = name.trim().replace(/\s+/gu, ' ');
    if (!value || value.length > 80) throw new Error('Informe uma categoria de até 80 caracteres.');
    const normalize = (value: string): string =>
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('pt-BR')
        .trim()
        .replace(/\s+/gu, ' ');
    const category =
      this.categoryCatalog().find((item) => normalize(item) === normalize(value)) ?? value;
    if (!this.categoryCatalog().includes(category))
      this.categoryCatalog.update((items) => [...items, category]);
    return category;
  }

  async addCitizenCategories(
    citizenIds: readonly string[],
    names: readonly string[],
  ): Promise<{ readonly updatedIds: readonly string[]; readonly unchangedIds: readonly string[] }> {
    const ids = [...new Set(citizenIds)];
    const labels = [...new Set(names)];
    if (!ids.length || citizenIds.length > 50 || !labels.length || names.length > 20)
      throw new Error('Selecione de 1 a 50 munícipes por envio e até 20 categorias.');
    if (ids.some((id) => !this.citizens().some((citizen) => citizen.id === id)))
      throw new Error('Um dos munícipes selecionados não foi encontrado. Atualize a seleção.');
    if (labels.some((name) => !this.categoryCatalog().includes(name)))
      throw new Error('Uma categoria não está disponível. Atualize a seleção de categorias.');
    const updatedIds: string[] = [];
    const unchangedIds: string[] = [];
    for (const id of ids) {
      const current =
        this.profileEdits()[id]?.categories ??
        this.citizens().find((citizen) => citizen.id === id)!.categories;
      if (labels.every((name) => current.includes(name))) {
        unchangedIds.push(id);
        continue;
      }
      for (const name of labels) await this.addCategory(id, name);
      updatedIds.push(id);
    }
    return { updatedIds, unchangedIds };
  }

  async addCategory(citizenId: string, name: string): Promise<string> {
    await Promise.resolve();
    const citizen = this.loadDetail(citizenId);
    if (!citizen) throw new Error('Munícipe não encontrado.');
    const category = this.upsertCitizenCategory(name);
    if (citizen.categories.includes(category)) return category;
    this.profileEdits.update((edits) => ({
      ...edits,
      [citizenId]: { ...edits[citizenId], categories: [...citizen.categories, category] },
    }));
    return category;
  }

  async removeCategory(citizenId: string, name: string): Promise<void> {
    await Promise.resolve();
    const citizen = this.loadDetail(citizenId);
    if (!citizen) throw new Error('Munícipe não encontrado.');
    this.profileEdits.update((edits) => ({
      ...edits,
      [citizenId]: {
        ...edits[citizenId],
        categories: citizen.categories.filter((category) => category !== name),
      },
    }));
  }

  registerContact(citizenId: string, contact: NewCitizenInteraction): void {
    if (contact.type === 'request') throw new Error('Use a criação de solicitação.');
    const citizen = this.citizens().find((citizen) => citizen.id === citizenId);
    if (!citizen) {
      throw new Error('Munícipe não encontrado.');
    }
    if (
      contact.requestId &&
      !this.requests().some(
        (entry) => entry.record.id === contact.requestId && entry.citizenId === citizenId,
      )
    )
      throw new Error('A solicitação não pertence a este munícipe.');
    const interaction = this.createInteractionRecord(contact);
    this.contacts.update((contacts) => ({
      ...contacts,
      [citizenId]: [interaction, ...(contacts[citizenId] ?? citizen.interactions)],
    }));
    this.notifyInteractionMentions(interaction);
    this.startInteractionAutomations(interaction);
  }

  private notifyInteractionMentions(interaction: CitizenInteraction): void {
    this.team.notifyMentions('', `${interaction.title}\n${interaction.description}`, {
      kind: interaction.conversation ? 'conversation' : 'interaction',
      id: interaction.id,
      title: interaction.title,
    });
  }

  private validateTaskDraft(draft: NewRequestTask): void {
    if (
      !draft.title.trim() ||
      draft.title.length > 120 ||
      draft.description.length > 1500 ||
      (draft.dueAt && !Number.isFinite(Date.parse(draft.dueAt)))
    )
      throw new Error('Revise título, descrição e prazo da tarefa.');
  }

  private createInteractionRecord(contact: NewCitizenInteraction): CitizenInteraction {
    if (
      !INTERACTION_TYPES.some((item) => item.value === contact.type) ||
      !['active', 'passive'].includes(contact.direction) ||
      !contact.title.trim() ||
      contact.title.length > 120 ||
      !contact.description.trim() ||
      contact.description.length > 1500 ||
      !Number.isFinite(Date.parse(contact.occurredAt))
    )
      throw new Error('Revise os dados do contato.');
    if (
      contact.departmentId &&
      !this.departments().some((item) => item.id === contact.departmentId)
    )
      throw new Error('Departamento não encontrado.');
    return {
      ...contact,
      id: `contact-${crypto.randomUUID()}`,
      author: this.team.actor.name,
      conversation: contact.type === 'conversation' ? { status: 'open', messages: [] } : undefined,
    };
  }
}

export function createCrmEngine(
  initial: CrmState,
  team: TeamContext,
  state: StateFactory = createState,
): CrmEngine {
  const registry = new CitizenRegistry(initial.citizens, initial.profileEdits, state);
  const registration = new CitizenRegistration(
    registry,
    team,
    initial.registrationConfiguration,
    initial.registration,
  );
  return new CrmEngine(
    registry,
    registration,
    team,
    new AutomationEngine(initial.automation, state),
    initial,
    state,
  );
}

/** O contrato de atividade expõe identificação, sem transportar a ficha inteira. */
function activityCitizenSummary(person: CitizenDetail): CitizenSummary {
  const { id, name, initials, neighborhood, phone } = person;
  return { id, name, initials, neighborhood, phone };
}
