import { TEAM_REPOSITORY } from '../repositories/team.repository';
import { TeamStore } from '../stores/team.store';
import { effect, inject, Service } from '@angular/core';
import { SessionContext } from '../backend/session-context';
import { validateTaskAssignees } from '../../domain/team-context';

@Service()
export class TeamCollaborationService {
  private readonly store = inject(TeamStore);
  private readonly repository = inject(TEAM_REPOSITORY);
  private readonly session = inject(SessionContext);
  get users() {
    return this.repository.load().users;
  }
  get actor() {
    return this.repository.load().actor;
  }
  constructor() {
    effect(() => {
      const profile = this.session.profile();
      if (profile) this.store.setTeam(profile);
    });
  }
  assigneeNames(ids: readonly string[]): string[] {
    return ids.flatMap((id) => {
      const user = this.users.find((item) => item.id === id);
      return user ? [user.name] : [];
    });
  }
  validateAssignees(ids: readonly string[]): readonly string[] {
    return validateTaskAssignees(ids, this.users);
  }
}
