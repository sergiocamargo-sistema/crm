import { DestroyRef, computed, effect, inject, Service, untracked } from '@angular/core';
import type { TeamProfile } from '../../domain/contracts/backend-api';
import {
  WORKSPACE_SYNC_REPOSITORY,
  type WorkspaceVersion,
} from '../repositories/workspace-sync.repository';
import { SessionContext } from '../backend/session-context';
import { DataConnection } from '../backend/data-connection';

@Service()
export class WorkspaceSyncService {
  private readonly repository = inject(WORKSPACE_SYNC_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly owner = computed(() => this.session.profile()?.actor.id ?? null);
  private previousOwner: string | null = null;
  private previous: WorkspaceVersion | null = null;
  private pending: TeamProfile | null = null;
  constructor() {
    effect(() => {
      const owner = this.owner();
      const version = this.session.workspaceVersion();
      if (owner !== this.previousOwner) {
        this.previousOwner = owner;
        this.previous = null;
        this.connection.resetVersion();
        this.pending = null;
      }
      if (!owner) return;
      if (version) this.updateVersion(version);
      else untracked(() => void this.check());
    });
    // A confirmação periódica da sessão normalmente já traz a revisão.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.check();
    }, 60_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.pending = null;
    });
  }
  private updateVersion(version: WorkspaceVersion): void {
    if (
      this.previous &&
      (version.epoch !== this.previous.epoch || version.revision !== this.previous.revision) &&
      !this.connection.hasVersion(version)
    )
      this.connection.refresh(version);
    this.previous = version;
  }
  private async check(): Promise<void> {
    const profile = this.session.profile();
    if (!profile || this.session.workspaceVersion() || this.pending === profile) return;
    this.pending = profile;
    try {
      const version = await this.repository.loadVersion();
      if (
        this.pending === profile &&
        this.session.profile() === profile &&
        !this.session.workspaceVersion()
      )
        this.updateVersion(version);
    } catch {
      /* As consultas da tela apresentam os erros; o próximo ciclo retoma a sincronização. */
    } finally {
      if (this.pending === profile) this.pending = null;
    }
  }
}
