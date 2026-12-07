import { signal } from '@angular/core';
import type {
  RecordHistorySubject,
  RecordHistoryEntry,
} from '../../domain/contracts/record-history';
export class RecordHistoryStore {
  readonly subject = signal<RecordHistorySubject | null>(null);
  readonly selected = signal<RecordHistoryEntry | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly success = signal('');
}
