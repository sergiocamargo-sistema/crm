import { signal } from '@angular/core';
import type { PostalStreetSuggestion } from '../../../shared/repositories/postal-code.repository';

export class CitizenAddressReviewStore {
  readonly query = signal('');
  readonly suggestions = signal<readonly PostalStreetSuggestion[]>([]);
  readonly lookupPending = signal(false);
  readonly lookupMessage = signal('');
  readonly saving = signal(false);
  readonly saveError = signal('');
}
