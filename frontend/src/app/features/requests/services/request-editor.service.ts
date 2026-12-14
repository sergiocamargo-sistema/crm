import { TaskLabelCatalogService } from '../../../shared/services/task-label-catalog.service';
import { ModuleAccessService } from '../../../core/services/module-access.service';
import { computed, inject, Service, type Signal } from '@angular/core';
import { RemoteReadStore } from '../../../core/stores/read-store';
import { CITIZEN_DETAIL_REPOSITORY } from '../../citizens/repositories/citizen-detail-repository';
import { departmentOptions } from '../models/department-options';
import type { RequestEditorDraft, RequestEditingData } from '../models/request-detail';

@Service()
export class RequestEditorService {
  private readonly access = inject(ModuleAccessService);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  readonly labels = inject(TaskLabelCatalogService).observe();
  readonly departments = new RemoteReadStore(
    async () => departmentOptions(await this.repository.listDepartments()),
    [],
  );
  readonly patterns = new RemoteReadStore(
    async () => await this.repository.listRequestPatterns(),
    [],
  );

  observeRequest(id: Signal<string | undefined>) {
    return new RemoteReadStore(
      () => {
        const requestId = id();
        return requestId ? this.repository.loadRequestForEdit(requestId) : null;
      },
      null,
      id,
    );
  }

  observeCitizen(id: Signal<string>, workspace: Signal<RequestEditingData | null>) {
    return new RemoteReadStore(
      () => {
        const citizenId = id();
        const current = workspace()?.citizen;
        if (current?.id === citizenId) return current;
        return citizenId && this.access.canOpen('/municipes')
          ? this.repository.loadDetail(citizenId)
          : null;
      },
      null,
      id,
    );
  }

  async save(id: string | null, draft: RequestEditorDraft): Promise<string> {
    return await this.repository.saveRequest(id, draft);
  }
}
