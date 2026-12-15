import type { CitizenDetail } from '../../features/citizens/models/citizen-detail';

export type CitizenProfile = Omit<CitizenDetail, 'interactions' | 'requests' | 'appointments'>;
export type CitizenActivitySection = 'requests' | 'interactions' | 'conversations' | 'appointments';
export interface CitizenActivityCounts {
  readonly pendingRequests: number;
  readonly completedRequests: number;
  readonly interactions: number;
  readonly conversations: number;
  readonly appointments: number;
}
export interface CitizenActivityItem {
  readonly id: string;
  readonly title: string;
  readonly href: string;
  readonly occurredAt: string | null;
  readonly status: 'pending' | 'completed' | null;
}
