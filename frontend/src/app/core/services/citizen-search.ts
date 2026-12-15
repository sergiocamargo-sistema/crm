import { ModuleAccessService } from './module-access.service';
import { computed, inject, Service, type Signal } from '@angular/core';
import { CITIZEN_SEARCH_REPOSITORY } from '../repositories/citizen-search-repository';
import { PagedReadStore } from '../stores/paged-read-store';
import type { CitizenSearchResult } from '../models/citizen-summary';
import { signal } from '@angular/core';
import { CitizenSearchStore } from '../stores/citizen-search.store';

@Service()
export class CitizenSearchService {
  private readonly access = inject(ModuleAccessService);
  private readonly repository = inject(CITIZEN_SEARCH_REPOSITORY);
  readonly store = this.createStore();
  readonly model = this.store.model;
  readonly hasQuery = this.store.hasQuery;
  readonly results = this.store.results;

  createStore(excludedIds?: Signal<ReadonlySet<string>>): CitizenSearchStore {
    const model = signal({ query: '' });
    const active = signal(true);
    const response = new PagedReadStore<CitizenSearchResult>(
      (page) =>
        this.repository.searchPage(model().query, page, [...(excludedIds?.() ?? [])].sort()),
      {
        key: () => [model().query, [...(excludedIds?.() ?? [])].sort()],
        enabled: () =>
          active() &&
          model().query.trim().length >= 2 &&
          this.access.has('records.read') &&
          (this.access.has('citizens.access') ||
            this.access.has('requests.access') ||
            this.access.has('tasks.access')),
        topics: ['citizens'],
        limit: 20,
        debounceMs: 250,
      },
    );
    const store = new CitizenSearchStore(
      computed(() => {
        const results = response.items();
        const excluded = excludedIds?.();
        return excluded?.size ? results.filter((citizen) => !excluded.has(citizen.id)) : results;
      }),
      model,
      response,
      active,
    );
    return store;
  }

  clear(): void {
    this.model.set({ query: '' });
  }
}
