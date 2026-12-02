import { effect, inject, Service, signal, untracked } from '@angular/core';
import { ApiError } from '../../../core/backend/api-client';
import { DataConnection } from '../../../core/backend/data-connection';
import { SessionContext } from '../../../core/backend/session-context';
import type { UserAccessDraft, UserAccessRecord } from '../../../domain/contracts/user-management';
import { USER_MANAGEMENT_REPOSITORY } from '../repositories/user-management.repository';
import { UserManagementStore } from '../stores/user-management.store';

@Service()
export class UserManagementService {
  private readonly repository = inject(USER_MANAGEMENT_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly refresh = signal(0);
  readonly store = new UserManagementStore();

  constructor() {
    effect((cleanup) => {
      const allowed = this.session.profile()?.access?.canManageUsers === true;
      const query = this.store.search().text;
      this.connection.revision();
      this.refresh();
      let active = true;
      cleanup(() => {
        active = false;
      });
      if (!allowed) {
        untracked(() => this.store.clear());
        return;
      }
      untracked(() => this.store.startLoading());
      void this.repository.loadUserManagement(query).then(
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
    });
  }
  reload(): void {
    this.refresh.update((value) => value + 1);
  }
  clearActionError(): void {
    this.store.actionError.set('');
    this.store.conflict.set(false);
  }
  async latest(id: string, email: string): Promise<UserAccessRecord | null> {
    try {
      const result = await this.repository.loadUserManagement('');
      const user = result.users.find(
        (user) => user.id === id || user.email.toLowerCase() === email.toLowerCase(),
      );
      if (!user)
        throw new Error('Este acesso não está mais disponível. Feche o editor e atualize a lista.');
      this.clearActionError();
      this.reload();
      return user;
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 403) this.store.clear();
      this.store.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível atualizar os dados.',
      );
      return null;
    }
  }
  async save(
    id: string | null,
    version: number | null,
    draft: UserAccessDraft,
  ): Promise<UserAccessRecord | null> {
    if (this.store.saving()) return null;
    this.store.saving.set(true);
    this.clearActionError();
    const profileAtStart = this.session.profile();
    try {
      const saved = await this.repository.saveUserAccess(id, version, draft);
      this.reload();
      const profile = this.session.profile();
      if (profile && profile === profileAtStart && saved.uid === profile.actor.id) {
        // A resposta confirmada atualiza o cache local de permissões sem reiniciar o login.
        this.session.set({
          ...profile,
          access: {
            canManageUsers: profile.access?.canManageUsers === true,
            permissions: saved.effectivePermissions,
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
