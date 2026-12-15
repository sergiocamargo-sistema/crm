import { PagedReadStore } from '../../../core/stores/paged-read-store';
import type { TaskRequestChoice } from '../models/kanban';
import { FILES_REPOSITORY } from '../../../core/repositories/files.repository';
import { computed, DestroyRef, inject, Service, signal, type Signal } from '@angular/core';
import { TeamCollaborationService } from '../../../core/services/team-collaboration.service';
import { TASK_PRIORITIES, TASK_STATUSES } from '../../../core/models/task';
import { attachmentType, MAX_ATTACHMENT_SIZE } from '../../requests/models/attachment-files';
import type { RequestAttachment } from '../../requests/models/request-detail';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import type { KanbanMoveTarget, KanbanTask, TaskDraft } from '../models/kanban';

import { RemoteReadStore } from '../../../core/stores/read-store';
import { KanbanStore, initialQuery } from '../stores/kanban.store';

@Service()
export class KanbanService {
  private readonly fileUrls = new Set<string>();
  private readonly files = inject(FILES_REPOSITORY);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly team = inject(TeamCollaborationService);
  get currentUserId(): string {
    return this.team.actor.id;
  }
  private readonly active = signal(false);
  private readonly workspaceRead = new RemoteReadStore(
    () => this.repository.loadKanbanBoard(),
    {
      tasks: [],
      customColumns: [],
      labels: [],
      order: { status: [], custom: [] },
    },
    undefined,
    () => this.active(),
  );
  private readonly departmentsRequested = signal(false);
  private readonly departmentsRetry = signal(0);
  private readonly departmentsRead = new RemoteReadStore(
    () => {
      this.departmentsRetry();
      return this.repository.listDepartments();
    },
    [],
    undefined,
    () => this.active() && this.departmentsRequested(),
  );
  readonly departmentsLoading = this.departmentsRead.loading.asReadonly();
  readonly departmentsError = this.departmentsRead.error.asReadonly();
  private readonly editorActive = signal(false);
  private readonly requestChoiceQuery = signal('');
  private readonly canChooseRequest = signal(false);
  private readonly requestChoicesRead = new PagedReadStore<TaskRequestChoice>(
    (page) => this.repository.searchTaskRequestChoices(this.requestChoiceQuery(), page),
    {
      key: this.requestChoiceQuery,
      enabled: () => this.active() && this.editorActive() && this.canChooseRequest(),
      debounceMs: 250,
      limit: 20,
      topics: ['requests', 'citizens', 'catalogs'],
    },
  );
  readonly requestChoices = this.requestChoicesRead.items;
  readonly requestChoicesLoading = this.requestChoicesRead.loading;
  readonly requestChoicesError = computed(
    () => this.requestChoicesRead.error() || this.requestChoicesRead.moreError(),
  );
  readonly requestChoicesLoadingMore = this.requestChoicesRead.loadingMore.asReadonly();
  readonly requestChoicesHasMore = this.requestChoicesRead.hasMore;
  searchRequestChoices(query: string): void {
    this.requestChoiceQuery.set(query);
  }
  loadMoreRequestChoices(): void {
    this.requestChoicesRead.loadMore();
  }
  readonly store = new KanbanStore(
    this.workspaceRead.state,
    this.departmentsRead.state,
    this.team.users,
  );
  readonly query = this.store.query;
  readonly viewSettings = this.store.viewSettings;
  readonly workspace = this.store.workspace;
  readonly departments = this.store.departments;
  readonly assignees = this.store.assignees;
  readonly activeFilterCount = this.store.activeFilterCount;
  readonly results = this.store.results;
  readonly columns = this.store.columns;
  readonly overdueCount = this.store.overdueCount;
  readonly firstCoverTaskId = this.store.firstCoverTaskId;
  readonly loading = computed(
    () =>
      this.workspaceRead.loading() ||
      (!!this.query().departmentId && this.departmentsRead.loading()),
  );
  readonly error = computed(
    () =>
      this.workspaceRead.error() || (this.query().departmentId ? this.departmentsRead.error() : ''),
  );

  constructor() {
    const timer = setInterval(() => this.store.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.fileUrls.forEach((url) => URL.revokeObjectURL(url));
    });
  }
  isOverdue(task: KanbanTask): boolean {
    return this.store.isOverdue(task);
  }
  activate(): void {
    if (this.active()) return;
    // Impedir anúncio de vazio antes de o effect retomar a consulta/cache da página.
    this.workspaceRead.loading.set(true);
    this.active.set(true);
  }
  deactivate(): void {
    this.active.set(false);
    this.editorActive.set(false);
  }
  clearFilters(): void {
    this.query.set(initialQuery());
  }
  loadDepartments(): void {
    this.departmentsRequested.set(true);
  }
  retryDepartments(): void {
    this.departmentsRetry.update((value) => value + 1);
  }
  prepareEditor(canChooseRequest = true): void {
    this.requestChoiceQuery.set('');
    this.canChooseRequest.set(canChooseRequest);
    this.editorActive.set(true);
  }
  releaseEditor(): void {
    this.editorActive.set(false);
  }
  retryRequestChoices(): void {
    this.requestChoicesRead.retry();
  }
  async saveTask(id: string | null, draft: TaskDraft): Promise<string> {
    const title = draft.title.trim();
    const assigneeIds = this.team.validateAssignees(draft.assigneeIds);
    if (!title || title.length > 120) throw new Error('Informe um título de até 120 caracteres.');
    if (draft.description.length > 1500)
      throw new Error('Descreva a tarefa em até 1.500 caracteres.');
    if (draft.dueAt && !Number.isFinite(Date.parse(draft.dueAt)))
      throw new Error('Informe um prazo válido.');
    if (
      !TASK_STATUSES.some((item) => item.value === draft.status) ||
      !TASK_PRIORITIES.some((item) => item.value === draft.priority)
    )
      throw new Error('Confira a etapa e a prioridade.');
    return await this.repository.saveKanbanTask(id, {
      ...draft,
      title,
      assigneeIds,
      description: draft.description.trim(),
      dueAt: draft.dueAt ? new Date(draft.dueAt).toISOString() : '',
    });
  }
  observeTask(id: Signal<string>) {
    return new RemoteReadStore(() => this.loadTask(id()), null, id);
  }
  private async loadTask(id: string) {
    return await this.repository.loadTaskCollaboration(id);
  }
  async addComment(id: string, text: string, parentId: string | null): Promise<void> {
    const value = text.trim();
    if (!value || value.length > 5000)
      throw new Error('Escreva um comentário de até 5.000 caracteres.');
    await this.repository.addTaskComment(id, value, parentId);
  }
  async addAttachments(id: string, files: readonly File[]): Promise<void> {
    if (!files.length) return;
    for (const file of files) {
      if (!attachmentType(file.name, file.type))
        throw new Error(`O formato de “${file.name}” não é aceito.`);
      if (!file.size || file.size > MAX_ATTACHMENT_SIZE)
        throw new Error('Escolha arquivos não vazios de até 20 MB cada.');
    }
    const attachments: RequestAttachment[] = [];
    try {
      for (const file of files) {
        const type = attachmentType(file.name, file.type)!;
        const url = await this.files.upload(file);

        attachments.push({
          id: `attachment-${crypto.randomUUID()}`,
          name: file.name,
          kind: type.kind,
          mimeType: type.mime,
          size: file.size,
          url,
          taskId: id,
          author: this.team.actor.name,
          createdAt: new Date().toISOString(),
        });
      }
      await this.repository.addTaskAttachments(id, attachments);
    } catch (error: unknown) {
      for (const attachment of attachments) {
        URL.revokeObjectURL(attachment.url);
        this.fileUrls.delete(attachment.url);
      }
      throw error;
    }
  }
  async positionTask(id: string, target: KanbanMoveTarget, beforeId: string | null): Promise<void> {
    await this.repository.positionKanbanTask(id, target, beforeId);
  }
  async createColumn(name: string): Promise<void> {
    await this.repository.createKanbanColumn(name);
    this.viewSettings.set({ mode: 'custom' });
  }
}
