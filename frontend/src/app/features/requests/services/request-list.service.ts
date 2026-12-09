import { TaskLabelCatalogService } from '../../../shared/services/task-label-catalog.service';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import { QueryPageCache } from '../../../core/backend/query-page-cache';
import type { RequestListPage, RequestListRow } from '../models/request-list';
import { RemoteReadStore } from '../../../core/stores/read-store';
import { inject, Service, signal } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import {
  departmentOptions,
  updateDepartmentFilter,
  type DepartmentFilterMode,
  type DepartmentOption,
} from '../models/department-options';
import { initialRequestListQuery } from '../models/request-list';
import { RequestListStore } from '../stores/request-list.store';

@Service()
export class RequestListService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly query = signal(initialRequestListQuery());
  private readonly cache = inject(QueryPageCache);
  private readonly labels = inject(TaskLabelCatalogService).store;
  private readonly filtersOpened = signal(false);
  readonly pages = new PagedReadStore<RequestListRow, RequestListPage>(
    (page) => {
      const query = this.query();
      return this.cache.read(['loadRequestListPage', query, page], () =>
        this.repository.loadRequestListPage(query, page),
      );
    },
    { key: () => this.query(), debounceMs: () => (this.query().text.trim() ? 200 : 0) },
  );
  private readonly departments = new RemoteReadStore<readonly DepartmentOption[]>(
    async () =>
      departmentOptions(
        await this.cache.read(['listDepartments'], () => this.repository.listDepartments()),
      ),
    [],
    undefined,
    this.filtersOpened,
  );
  readonly store = new RequestListStore(
    this.query,
    this.pages,
    this.labels.state,
    this.labels.loading,
    this.departments.state,
    this.departments.loading,
  );
  ensureFresh(): void {
    this.pages.ensureFresh();
  }

  loadFilters(): void {
    this.filtersOpened.set(true);
  }

  setDepartmentFilter(mode: DepartmentFilterMode, id: string, selected: boolean): void {
    if (selected && !this.store.departmentChoices().some((department) => department.value === id))
      return;
    this.query.update((value) => ({
      ...value,
      ...updateDepartmentFilter(value, mode, id, selected),
    }));
  }

  setLabelFilter(id: string, selected: boolean): void {
    if (selected && !this.store.labels().some((label) => label.id === id)) return;
    this.query.update((query) => ({
      ...query,
      labelIds: selected
        ? [...new Set([...query.labelIds, id])]
        : query.labelIds.filter((value) => value !== id),
    }));
  }
  reset(): void {
    this.query.set(initialRequestListQuery());
  }
}
