import { InjectionToken } from '@angular/core';
import type { CrmNotification } from '../models/collaboration';
export interface NotificationsRepository {
  load(): Promise<readonly CrmNotification[]>;
  markRead(id: string | null): Promise<void>;
}
export const NOTIFICATIONS_REPOSITORY = new InjectionToken<NotificationsRepository>(
  'NotificationsRepository',
);
