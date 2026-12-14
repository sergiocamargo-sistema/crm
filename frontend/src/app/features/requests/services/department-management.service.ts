import { RemoteReadStore } from '../../../core/stores/read-store';
import { computed, inject, Service, signal } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import type { Department, DepartmentDraft } from '../models/request-detail';
import { DepartmentManagementStore } from '../stores/department-management.store';

@Service()
export class DepartmentManagementService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly query = signal({ text: '' });
  private readonly active = signal(false);
  private readonly departmentsRead = new RemoteReadStore(
    () => this.repository.listDepartments(),
    [],
    undefined,
    this.active,
  );
  private readonly resultsRead = new RemoteReadStore(
    () => this.repository.searchDepartments(this.query().text),
    [],
    this.query,
    this.active,
  );
  readonly loading = computed(() => this.departmentsRead.loading() || this.resultsRead.loading());
  readonly error = computed(() => this.departmentsRead.error() || this.resultsRead.error());
  readonly store = new DepartmentManagementStore(
    this.departmentsRead.state,
    this.resultsRead.state,
    this.query,
  );

  activate(): void {
    this.active.set(true);
  }

  deactivate(): void {
    this.active.set(false);
  }

  async save(id: string | null, draft: DepartmentDraft): Promise<Department> {
    return await this.repository.saveDepartment(id, draft);
  }

  async remove(id: string): Promise<void> {
    await this.repository.deleteDepartment(id);
  }
}
