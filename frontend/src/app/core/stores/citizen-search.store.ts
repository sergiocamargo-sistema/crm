import { computed, signal, type Signal } from '@angular/core';
import type { CitizenSearchResult } from '../models/citizen-summary';
import type { PagedReadStore } from './paged-read-store';

export class CitizenSearchStore {
  readonly hasQuery = computed(() => this.model().query.trim().length >= 2);
  readonly results = computed(() => this.matches());
  readonly loading = computed(() => this.pages?.loading() ?? false);
  readonly loadingMore = computed(() => this.pages?.loadingMore() ?? false);
  readonly hasMore = computed(() => this.pages?.hasMore() ?? false);
  readonly error = computed(() => this.pages?.error() || this.pages?.moreError() || '');
  readonly total = computed(() => this.pages?.matchedTotal() ?? this.matches().length);

  constructor(
    readonly matches: Signal<readonly CitizenSearchResult[]>,
    readonly model = signal({ query: '' }),
    private readonly pages?: PagedReadStore<CitizenSearchResult>,
    readonly active = signal(true),
  ) {}
  loadMore(): void {
    this.pages?.loadMore();
  }
  retry(): void {
    this.pages?.retry();
  }
  ensureFresh(): void {
    this.pages?.ensureFresh();
  }
}
