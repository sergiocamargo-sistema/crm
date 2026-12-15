import type { CrmNotification } from '../../core/models/collaboration';

export interface NotificationAlert {
  readonly id: string;
  readonly href: string | null;
  readonly kind: 'mention' | 'backup';
  readonly unread: boolean;
}
export interface NotificationSummary {
  readonly unread: number;
  readonly alerts: readonly NotificationAlert[];
}
export interface NotificationPage {
  readonly items: readonly CrmNotification[];
  readonly nextCursor: string | null;
}
