import type { TeamUser } from '../core/models/collaboration';

/** Tarefas podem ficar sem responsável; IDs informados devem pertencer à equipe. */
export function validateTaskAssignees(
  ids: readonly string[],
  users: readonly Pick<TeamUser, 'id'>[],
): readonly string[] {
  const unique = [...new Set(ids)];
  if (unique.some((id) => !users.some((user) => user.id === id)))
    throw new Error('Selecione responsáveis válidos da equipe.');
  return unique;
}

export interface TeamContext {
  readonly actor: TeamUser;
  readonly users: readonly TeamUser[];
  validateAssignees(ids: readonly string[]): readonly string[];
  notifyMentions(
    previousText: string,
    text: string,
    context: {
      readonly taskId: string;
      readonly taskTitle: string;
      readonly commentId?: string;
    },
  ): void;
}
