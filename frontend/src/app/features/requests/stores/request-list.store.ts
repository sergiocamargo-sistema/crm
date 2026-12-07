import type { PagedReadStore } from '../../../core/stores/paged-read-store';
import { computed, type Signal, type WritableSignal } from '@angular/core';
import type { RequestListFilters, RequestListItem, RequestListPage } from '../models/request-list';
import type { DepartmentOption } from '../models/department-options';

export class RequestListStore {
  readonly activeFilterCount = computed(() => {
    const { text, status, includedDepartmentIds, excludedDepartmentIds, order, address } =
      this.query();
    return (
      [
        text.trim(),
        status,
        order === 'oldest',
        ...Object.values(address).map((value) => value.trim()),
      ].filter(Boolean).length +
      includedDepartmentIds.length +
      excludedDepartmentIds.length
    );
  });
  readonly departmentChoices = computed(() =>
    this.departments().map(({ id, label }) => ({ value: id, label })),
  );
  readonly results = computed(() => this.pages.items());
  readonly matchedTotal = computed(() => this.pages.matchedTotal());
  readonly total = computed(() => this.pages.response()?.total ?? 0);

  constructor(
    readonly query: WritableSignal<RequestListFilters>,
    readonly pages: PagedReadStore<RequestListItem, RequestListPage>,
    private readonly departments: Signal<readonly DepartmentOption[]>,
  ) {}
}
