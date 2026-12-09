export interface TeamUser {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly initials: string;
}
interface NotificationState {
  readonly id: string;
  readonly recipientId: string;
  readonly createdAt: string;
  readonly readAt: string | null;
}
export interface TaskMentionTarget {
  readonly taskId: string;
  readonly taskTitle: string;
  readonly commentId?: string;
  readonly requestId?: string;
}
export interface RecordMentionTarget {
  readonly kind: 'citizen' | 'request' | 'interaction' | 'conversation' | 'template';
  readonly id: string;
  readonly title: string;
  readonly commentId?: string;
}
/** taskId/taskTitle continuam disponíveis para as notificações de tarefas legadas. */
export interface TaskMentionNotification extends NotificationState {
  readonly actor: string;
  readonly taskId: string;
  readonly taskTitle: string;
  readonly commentId: string | null;
  readonly requestId?: string;
}
export interface RecordMentionNotification extends NotificationState {
  readonly actor: string;
  readonly target: RecordMentionTarget;
}
export type MentionNotification = TaskMentionNotification | RecordMentionNotification;
export interface BackupNotification extends NotificationState {
  readonly kind: 'backup';
  readonly lastCompletedAt: string | null;
}
export type CrmNotification = MentionNotification | BackupNotification;
export interface NotificationLink {
  readonly href: string;
  /** Outra rota do mesmo registro quando a tarefa está dentro de uma solicitação. */
  readonly fallbackHref?: string;
}

export function notificationLink(item: CrmNotification): NotificationLink {
  if ('kind' in item) return { href: '/configuracoes/backups' };
  if ('taskId' in item) {
    const query = new URLSearchParams({ tarefa: item.taskId });
    if (item.commentId) query.set('comentario', item.commentId);
    return {
      href: `/kanban?${query}`,
      ...(item.requestId
        ? { fallbackHref: `/solicitacoes/${encodeURIComponent(item.requestId)}#request-timeline` }
        : {}),
    };
  }
  const { kind, id, commentId } = item.target;
  const segment = encodeURIComponent(id);
  switch (kind) {
    case 'citizen':
      return { href: `/municipes/${segment}` };
    case 'request':
      return { href: `/solicitacoes/${segment}${commentId ? '#request-timeline' : ''}` };
    case 'interaction':
      return { href: `/interacoes/${segment}` };
    case 'conversation':
      return { href: `/conversas/${segment}`, fallbackHref: `/interacoes/${segment}` };
    case 'template':
      return { href: '/automacoes?aba=templates' };
  }
}

export interface TextReference {
  readonly id: string;
  readonly kind: 'citizen' | 'request' | 'interaction' | 'conversation' | 'appointment' | 'task';
  readonly title: string;
  readonly href: string;
}
export type RichTextPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'mention'; readonly text: string; readonly userId: string }
  | {
      readonly kind: 'link';
      readonly text: string;
      readonly href: string;
      readonly internal: boolean;
    };

export const userMentionPattern = (): RegExp =>
  /(?<![\p{L}\p{N}._@/])@([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)/giu;
