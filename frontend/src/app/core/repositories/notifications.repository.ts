import type {
  NotificationSummary,
  NotificationPage,
} from '../../domain/contracts/notification-center';
import type { PageRequest } from '../../domain/contracts/pagination';
import { InjectionToken } from '@angular/core';
import type { CrmNotification } from '../models/collaboration';
export interface NotificationsRepository {
  load(): Promise<readonly CrmNotification[]>;
  loadSummary(): Promise<NotificationSummary>;
  loadPage(page: PageRequest): Promise<NotificationPage>;
  markRead(id: string | null): Promise<void>;
}
export const NOTIFICATIONS_REPOSITORY = new InjectionToken<NotificationsRepository>(
  'NotificationsRepository',
);
