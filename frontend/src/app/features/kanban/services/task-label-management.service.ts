import { DataConnection } from '../../../core/backend/data-connection';
import { QueryPageCache } from '../../../core/backend/query-page-cache';
import { SessionContext } from '../../../core/backend/session-context';
import { effect, inject, Service, signal, untracked } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import type { TaskLabel, TaskLabelDraft } from '../../../core/models/task-label';
import { TaskLabelManagementStore } from '../stores/task-label-management.store';

@Service()
export class TaskLabelManagementService {
  private readonly connection = inject(DataConnection);
  private readonly session = inject(SessionContext);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly cache = inject(QueryPageCache);
  private readonly active = signal(false);
  private readonly refresh = signal(0);
  private readonly usageTarget = signal<{ id: string } | null>(null);
  readonly store = new TaskLabelManagementStore();

  constructor() {
    effect((onCleanup) => {
      this.connection.revision();
      if (!this.session.profile() || !this.active()) return;
      const query = this.store.search().text;
      this.refresh();
      let active = true;
      onCleanup(() => {
        active = false;
      });
      untracked(() => this.store.startLoading());
      void this.repository.loadTaskLabelManagement(query).then(
        (result) => {
          if (active && query === this.store.search().text) this.store.receiveResult(result, query);
        },
        () => {
          if (active && query === this.store.search().text) this.store.fail(query);
        },
      );
    });
    effect((onCleanup) => {
      const revision = this.connection.revision();
      const profile = this.session.profile();
      const target = this.usageTarget();
      if (!profile || !target || !this.active()) {
        this.store.requestUsage.set(null);
        return;
      }
      let active = true;
      onCleanup(() => {
        active = false;
      });
      this.store.requestUsage.set({ status: 'loading' });
      const current = () =>
        active &&
        this.usageTarget() === target &&
        this.session.profile() === profile &&
        this.connection.revision() === revision;
      void this.cache
        .read(['loadTaskLabelRequestCount', target.id], () =>
          this.repository.loadTaskLabelRequestCount(target.id),
        )
        .then(
          (count) => {
            if (current()) this.store.requestUsage.set({ status: 'ready', count });
          },
          () => {
            if (current()) this.store.requestUsage.set({ status: 'error' });
          },
        );
    });
  }

  activate(): void {
    this.store.startLoading();
    this.active.set(true);
  }

  deactivate(): void {
    this.active.set(false);
    this.usageTarget.set(null);
  }

  reload(): void {
    this.refresh.update((value) => value + 1);
  }

  loadRequestCount(id: string | null): void {
    this.store.requestUsage.set(id === null ? null : { status: 'loading' });
    this.usageTarget.set(id === null ? null : { id });
  }

  clearActionError(): void {
    this.store.actionError.set('');
  }

  async save(id: string | null, draft: TaskLabelDraft): Promise<TaskLabel | null> {
    if (this.store.saving()) return null;
    this.store.saving.set(true);
    this.clearActionError();
    try {
      const label = await this.repository.saveTaskLabel(id, draft);
      this.reload();
      return label;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar a etiqueta.',
      );
      return null;
    } finally {
      this.store.saving.set(false);
    }
  }

  async remove(id: string): Promise<boolean> {
    if (this.store.saving()) return false;
    this.store.saving.set(true);
    this.clearActionError();
    try {
      await this.repository.deleteTaskLabel(id);
      this.reload();
      return true;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível excluir a etiqueta.',
      );
      return false;
    } finally {
      this.store.saving.set(false);
    }
  }
}
