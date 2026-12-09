import { Service, signal } from '@angular/core';
import type { TeamUser } from '../models/collaboration';

@Service()
export class TeamStore {
  private readonly profile = signal<{ actor: TeamUser; users: readonly TeamUser[] } | null>(null);
  readonly current = this.profile.asReadonly();

  setTeam(team: { actor: TeamUser; users: readonly TeamUser[] }): void {
    this.profile.set(team);
  }
}
