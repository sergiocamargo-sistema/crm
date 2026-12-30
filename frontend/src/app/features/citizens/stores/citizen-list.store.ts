import { computed, signal } from '@angular/core';
import {
  CITIZEN_LIST_FACETS,
  emptyCitizenInteractionFilter,
  type CitizenInteractionFilter,
  type CitizenListQuery,
  type CitizenListPage,
  type CitizenListItem,
} from '../models/citizen-list';

export const initialQuery = (): CitizenListQuery & { interactions: CitizenInteractionFilter } => ({
  interactions: emptyCitizenInteractionFilter(),
  query: '',
  onlyWhatsappCommunicationsOptOut: false,
  neighborhoods: [],
  cabinetRatings: [],
  includedCategories: [],
  excludedCategories: [],
  categoryMatch: 'all',
  includedDepartmentIds: [],
  excludedDepartmentIds: [],
  ageRanges: [],
  birthdayDays: [],
  birthdayMonths: [],
  requestStatuses: [],
  order: 'name-asc',
});

import type { PagedReadStore } from '../../../core/stores/paged-read-store';
import type { WritableSignal } from '@angular/core';
export class CitizenListStore {
  readonly catalogue = signal<Pick<
    CitizenListPage,
    'total' | 'facetChoices' | 'categories' | 'departments' | 'interactionPeriods'
  > | null>(null);
  readonly results = computed(() => this.pages.items());
  readonly loading = computed(() => this.pages.loading());
  readonly error = computed(() => this.pages.error());
  readonly total = computed(() => this.catalogue()?.total ?? 0);
  readonly matchedTotal = computed(() => this.pages.matchedTotal());
  readonly facetChoices = computed(() => this.catalogue()?.facetChoices);
  readonly interactionPeriods = computed(() => this.catalogue()?.interactionPeriods ?? []);
  readonly categories = computed(() => this.catalogue()?.categories ?? []);
  readonly categoryChoices = computed(() =>
    this.categories().map((name) => ({ value: name, label: name })),
  );
  readonly departmentChoices = computed(() =>
    (this.catalogue()?.departments ?? []).map(({ id, label }) => ({ value: id, label })),
  );
  readonly labelTargets = signal<readonly string[]>([]);
  readonly labelDraft = signal<readonly string[]>([]);
  readonly labelProcessed = signal(0);
  readonly labelUpdated = signal(0);
  readonly labelUnchanged = signal(0);
  readonly labelBusy = signal(false);
  readonly labelError = signal('');
  readonly labelSuccess = signal('');
  readonly selectionMode = signal(false);
  readonly selection = signal<Record<string, boolean>>({});
  readonly bulkBusy = signal(false);
  readonly bulkError = signal('');
  readonly bulkMatches = signal<{ query: CitizenListQuery; ids: readonly string[] } | null>(null);
  readonly selectedIds = computed(() =>
    Object.entries(this.selection())
      .filter(([, selected]) => selected)
      .map(([id]) => id),
  );
  readonly resultIds = computed(() =>
    this.loading() || this.error() ? [] : this.results().map((person) => person.id),
  );
  readonly selectedOutsideResultsCount = computed(() => {
    const bulk = this.bulkMatches();
    const ids = new Set([
      ...this.resultIds(),
      ...(this.pages.response()?.matchingSelectedIds ?? []),
      ...(bulk?.query === this.model() ? bulk.ids : []),
    ]);
    return this.selectedIds().filter((id) => !ids.has(id)).length;
  });
  readonly activeFilterCount = computed(() => {
    const model = this.model();
    return (
      CITIZEN_LIST_FACETS.reduce((count, facet) => count + model[facet].length, 0) +
      model.includedCategories.length +
      model.excludedCategories.length +
      model.includedDepartmentIds.length +
      model.excludedDepartmentIds.length +
      (model.onlyWhatsappCommunicationsOptOut ? 1 : 0) +
      (model.interactions.count !== '' ? 1 : 0) +
      (model.interactions.period !== 'all' ? 1 : 0)
    );
  });
  readonly hasCriteria = computed(
    () => !!this.model().query.trim() || this.activeFilterCount() > 0,
  );
  constructor(
    readonly pages: PagedReadStore<CitizenListItem, CitizenListPage>,
    readonly model: WritableSignal<CitizenListQuery & { interactions: CitizenInteractionFilter }>,
  ) {}
}
