import type { CursorPage, PageRequest } from './pagination';

export interface RecordHistorySubject {
  readonly kind: 'citizen' | 'request';
  readonly id: string;
}
export interface RecordHistoryEntry {
  readonly id: string;
  readonly summary: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly createdAt: string;
  readonly revision: number;
  readonly revertsEventId: string | null;
  readonly revertsSummary: string | null;
  readonly revertsActorName: string | null;
  readonly revertsCreatedAt: string | null;
  readonly canRevert: boolean;
  readonly revertRestriction: string;
}
export interface RecordHistoryChange {
  readonly id: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}
export interface RecordHistoryOperations {
  loadRecordHistory(
    subject: RecordHistorySubject,
    page: PageRequest,
  ): Promise<CursorPage<RecordHistoryEntry>>;
  loadRecordHistoryChanges(
    subject: RecordHistorySubject,
    eventId: string,
    page: PageRequest,
  ): Promise<CursorPage<RecordHistoryChange>>;
  revertRecordHistory(subject: RecordHistorySubject, eventId: string): Promise<void>;
}
