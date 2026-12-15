import { ReadRequestContext } from '../../../core/backend/read-request-context';
import { DataConnection } from '../../../core/backend/data-connection';
import { SessionContext } from '../../../core/backend/session-context';
import { effect, inject, Service, signal, untracked } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import type { RequestPattern, RequestPatternDraft } from '../models/request-detail';
import { RequestPatternManagementStore } from '../stores/request-pattern-management.store';

@Service()
export class RequestPatternManagementService {
  private readonly connection = inject(DataConnection);
  private readonly session = inject(SessionContext);
  private readonly readContext = inject(ReadRequestContext);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly active = signal(false);
  private readonly refresh = signal(0);
  readonly store = new RequestPatternManagementStore();

  constructor() {
    let previousScope = '';
    effect((onCleanup) => {
      const revision = this.connection.version(['requests', 'catalogs']);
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
          .run(controller.signal, () => this.repository.loadRequestPatternManagement(query))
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
  }

  activate(): void {
    this.store.startLoading();
    this.active.set(true);
  }

  deactivate(): void {
    this.active.set(false);
  }

  reload(): void {
    this.refresh.update((value) => value + 1);
  }

  clearActionError(): void {
    this.store.actionError.set('');
  }

  async save(id: string | null, draft: RequestPatternDraft): Promise<RequestPattern | null> {
    if (this.store.saving()) return null;
    this.store.saving.set(true);
    this.clearActionError();
    try {
      const pattern = await this.repository.saveRequestPattern(id, draft);
      return pattern;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar o padrão.',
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
      await this.repository.deleteRequestPattern(id);
      return true;
    } catch (error: unknown) {
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível excluir o padrão.',
      );
      return false;
    } finally {
      this.store.saving.set(false);
    }
  }
}
