import { randomUUID } from 'node:crypto';
import {
  userMentionPattern,
  type MentionNotification,
} from '../../../src/app/core/models/collaboration';
import { validateTaskAssignees, type TeamContext } from '../../../src/app/domain/team-context';
import type { RequestContext } from './access';

/** Mesmo contexto de equipe para ações HTTP e entradas administrativas. */
export function workspaceTeam(
  context: RequestContext,
  notifications: MentionNotification[],
): TeamContext {
  return {
    actor: context.actor,
    users: context.users,
    validateAssignees: (ids) => validateTaskAssignees(ids, context.users),
    notifyMentions: (previousText, text, record) => {
      const handles = (value: string): Set<string> =>
        new Set(
          [
            ...value
              .replace(
                /https?:\/\/\S+|\/(?:municipes|solicitacoes|interacoes|conversas|agendamentos)\/\S+|\/kanban\?\S+/giu,
                ' ',
              )
              .matchAll(userMentionPattern()),
          ].map((match) => match[1]!.toLowerCase()),
        );
      const old = handles(previousText);
      const current = handles(text);
      context.users
        .filter((user) => current.has(user.handle) && !old.has(user.handle))
        .forEach((user) =>
          notifications.push({
            id: randomUUID(),
            recipientId: user.id,
            actor: context.actor.name,
            ...('taskId' in record
              ? { ...record, commentId: record.commentId ?? null }
              : { target: record }),
            createdAt: new Date().toISOString(),
            readAt: null,
          }),
        );
    },
  };
}
