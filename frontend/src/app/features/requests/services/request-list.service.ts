import { TaskLabelCatalogService } from '../../../shared/services/task-label-catalog.service';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import { QueryPageCache } from '../../../core/backend/query-page-cache';
import type { RequestListItem, RequestListPage } from '../models/request-list';
import { RemoteReadStore } from '../../../core/stores/read-store';
import { inject, Service, signal } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import {
  departmentOptions,
  updateDepartmentFilter,
  type DepartmentFilterMode,
} from '../models/department-options';
import { initialRequestListQuery } from '../models/request-list';
import { RequestListStore } from '../stores/request-list.store';

@Service()
export class RequestListService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly query = signal(initialRequestListQuery());
  private readonly cache = inject(QueryPageCache);
  readonly labels = inject(TaskLabelCatalogService).store;
  readonly pages = new PagedReadStore<RequestListItem, RequestListPage>(
    (page) => {
      const query = this.query();
      return this.cache.read(['loadRequestListPage', query, page], () =>
        this.repository.loadRequestListPage(query, page),
      );
    },
    { key: () => this.query(), debounceMs: () => (this.query().text.trim() ? 200 : 0) },
  );
  readonly store = new RequestListStore(
    this.query,
    this.pages,
    this.labels.state,
    new RemoteReadStore(
      async () =>
        departmentOptions(
          await this.cache.read(['listDepartments'], () => this.repository.listDepartments()),
        ),
      [],
    ).state,
  );
  ensureFresh(): void {
    this.pages.ensureFresh();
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
    if (selected && !this.labels.state().some((label) => label.id === id)) return;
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
