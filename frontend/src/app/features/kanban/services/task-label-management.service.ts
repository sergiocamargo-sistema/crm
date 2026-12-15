import { ReadRequestContext } from '../../../core/backend/read-request-context';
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
  private readonly readContext = inject(ReadRequestContext);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly cache = inject(QueryPageCache);
  private readonly active = signal(false);
  private readonly refresh = signal(0);
  private readonly usageTarget = signal<{ id: string } | null>(null);
  readonly store = new TaskLabelManagementStore();

  constructor() {
    let previousScope = '';
    effect((onCleanup) => {
      const revision = this.connection.version(['tasks', 'requests', 'catalogs', 'automations']);
      const profile = this.session.profile();
      if (!profile || !this.active()) {
        previousScope = '';
        return;
      }
      const query = this.store.search().text;
      const refresh = this.refresh();
      const controller = new AbortController();
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      onCleanup(() => {
        active = false;
        controller.abort();
        clearTimeout(timer);
      });
      untracked(() => this.store.startLoading());
      const scope = JSON.stringify([profile?.actor.id, profile?.access, revision, refresh]);
      const delay = scope === previousScope ? 250 : 0;
      previousScope = scope;
      timer = setTimeout(() => {
        void this.readContext
          .run(controller.signal, () => this.repository.loadTaskLabelManagement(query))
          .then(
            (result) => {
              if (active && query === this.store.search().text)
                this.store.receiveResult(result, query);
            },
            () => {
              if (active && query === this.store.search().text) this.store.fail(query);
            },
          );
      }, delay);
    });
    effect((onCleanup) => {
      const revision = this.connection.version(['tasks', 'requests', 'catalogs', 'automations']);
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
        this.connection.version(['tasks', 'requests', 'catalogs', 'automations']) === revision;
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
      return label;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar a categoria.',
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
      return true;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível excluir a categoria.',
      );
      return false;
    } finally {
      this.store.saving.set(false);
    }
  }
}
