import { computed, Service, signal } from '@angular/core';
import type { TeamProfile } from '../../domain/contracts/backend-api';
import type { WorkspaceVersion } from '../repositories/workspace-sync.repository';

@Service()
export class SessionContext {
  private readonly state = signal<{
    profile: TeamProfile | null;
    workspaceVersion: WorkspaceVersion | null;
  }>({ profile: null, workspaceVersion: null });
  readonly profile = computed(() => this.state().profile);
  readonly workspaceVersion = computed(() => this.state().workspaceVersion);

  set(profile: TeamProfile | null, workspaceVersion: WorkspaceVersion | null = null): void {
    this.state.set({ profile, workspaceVersion });
  }
  require(): TeamProfile {
    const profile = this.profile();
    if (!profile) throw new Error('Entre novamente para continuar.');
    return profile;
  }
}
