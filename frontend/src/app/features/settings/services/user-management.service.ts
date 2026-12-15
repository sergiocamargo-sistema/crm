import { ReadRequestContext } from '../../../core/backend/read-request-context';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import type {
  UserAccessHistory,
  UserAccessLookup,
} from '../../../domain/contracts/user-management';
import { effect, inject, Service, signal, untracked } from '@angular/core';
import { ApiError } from '../../../core/backend/api-client';
import { DataConnection } from '../../../core/backend/data-connection';
import { SessionContext } from '../../../core/backend/session-context';
import type {
  UserAccessBatchPatch,
  UserAccessBatchResult,
  UserAccessBatchTarget,
  UserAccessDraft,
  UserAccessRecord,
} from '../../../domain/contracts/user-management';
import { USER_MANAGEMENT_REPOSITORY } from '../repositories/user-management.repository';
import { UserManagementStore } from '../stores/user-management.store';

@Service()
export class UserManagementService {
  private readonly readContext = inject(ReadRequestContext);
  private readonly repository = inject(USER_MANAGEMENT_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly active = signal(false);
  private readonly refresh = signal(0);
  readonly store = new UserManagementStore();
  private readonly historyRequested = signal(false);
  readonly history = new PagedReadStore<UserAccessHistory>(
    (page) => this.repository.loadUserAccessHistory(page),
    {
      key: () => 'access-history',
      enabled: () =>
        this.active() &&
        this.historyRequested() &&
        this.session.profile()?.access?.canManageUsers === true,
      limit: 20,
      topics: ['team'],
    },
  );
  loadHistory(): void {
    this.historyRequested.set(true);
  }

  constructor() {
    let previousScope = '';
    effect((cleanup) => {
      const profile = this.session.profile();
      const allowed = profile?.access?.canManageUsers === true;
      const query = this.store.search().text;
      const revision = this.connection.version(['team']);
      const refresh = this.refresh();
      const controller = new AbortController();
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      cleanup(() => {
        active = false;
        controller.abort();
        clearTimeout(timer);
      });
      if (!allowed) {
        previousScope = '';
        untracked(() => this.store.clear());
        return;
      }
      if (!this.active()) {
        previousScope = '';
        return;
      }
      untracked(() => this.store.startLoading());
      const scope = JSON.stringify([profile?.actor.id, profile?.access, revision, refresh]);
      const delay = scope === previousScope ? 250 : 0;
      previousScope = scope;
      timer = setTimeout(() => {
        void this.readContext
          .run(controller.signal, () => this.repository.loadUserManagement(query, false))
          .then(
            (result) => {
              if (active) this.store.receive(result, query);
            },
            (error: unknown) => {
              if (!active) return;
              if (error instanceof ApiError && error.status === 403) this.store.clear();
              else
                this.store.fail(
                  query,
                  error instanceof Error ? error.message : 'Não foi possível carregar os usuários.',
                );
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
    this.historyRequested.set(false);
  }

  reload(): void {
    this.refresh.update((value) => value + 1);
  }
  clearActionError(): void {
    this.store.actionError.set('');
    this.store.conflict.set(false);
  }
  latest(id: string, email: string): Promise<UserAccessRecord | null> {
    return this.loadLatest(
      (users) => {
        const user = users.find(
          (entry) => entry.id === id || entry.email.toLowerCase() === email.toLowerCase(),
        );
        if (!user)
          throw new Error(
            'Este acesso não está mais disponível. Feche o editor e atualize a lista.',
          );
        return user;
      },
      [{ id, email }],
    );
  }
  latestBatch(ids: readonly string[]): Promise<readonly UserAccessRecord[] | null> {
    return this.loadLatest(
      (users) => {
        const byId = new Map(users.map((user) => [user.id, user]));
        return ids.map((id) => {
          const user = byId.get(id);
          if (!user)
            throw new Error(
              'Um acesso não está mais disponível. Feche o editor e selecione novamente.',
            );
          return user;
        });
      },
      ids.map((id) => ({ id })),
    );
  }
  private async loadLatest<T>(
    select: (users: readonly UserAccessRecord[]) => T,
    targets: readonly UserAccessLookup[],
  ): Promise<T | null> {
    try {
      const result = await this.repository.loadUserAccessTargets(targets);
      const latest = select(result);
      this.clearActionError();
      return latest;
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 403) this.store.clear();
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível atualizar os dados.',
      );
      return null;
    }
  }
  save(
    id: string | null,
    version: number | null,
    draft: UserAccessDraft,
  ): Promise<UserAccessRecord | null> {
    return this.commit(
      () => this.repository.saveUserAccess(id, version, draft),
      (saved) => [saved],
    );
  }
  saveBatch(
    targets: readonly UserAccessBatchTarget[],
    patch: UserAccessBatchPatch,
  ): Promise<UserAccessBatchResult | null> {
    return this.commit(
      () => this.repository.saveUserAccessBatch(targets, patch),
      (saved) => saved.users,
    );
  }
  private async commit<T>(
    action: () => Promise<T>,
    users: (result: T) => readonly UserAccessRecord[],
  ): Promise<T | null> {
    if (this.store.saving()) return null;
    this.store.saving.set(true);
    this.clearActionError();
    const profileAtStart = this.session.profile();
    try {
      const saved = await action();
      const profile = this.session.profile();
      const ownAccess = users(saved).find(({ uid }) => uid === profile?.actor.id);
      if (profile && profile === profileAtStart && ownAccess) {
        // A resposta confirmada atualiza o cache local de permissões sem reiniciar o login.
        this.session.set({
          ...profile,
          access: {
            canManageUsers: profile.access?.canManageUsers === true,
            permissions: ownAccess.effectivePermissions,
          },
        });
      }
      return saved;
    } catch (error: unknown) {
      this.store.conflict.set(
        error instanceof ApiError && error.status === 409 && error.code === 'VERSION_CONFLICT',
      );
      if (error instanceof ApiError && error.status === 403) this.store.clear();
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar o acesso.',
      );
      return null;
    } finally {
      this.store.saving.set(false);
    }
  }
}
