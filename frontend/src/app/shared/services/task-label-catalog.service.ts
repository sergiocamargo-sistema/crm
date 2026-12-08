import { inject, Service } from '@angular/core';
import { QueryPageCache } from '../../core/backend/query-page-cache';
import { RemoteReadStore } from '../../core/stores/read-store';
import { CITIZEN_DETAIL_REPOSITORY } from '../../features/citizens/repositories/citizen-detail-repository';

/** Fonte compartilhada das opções de etiquetas, invalidada por sessão/permissões/revisão. */
@Service()
export class TaskLabelCatalogService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly cache = inject(QueryPageCache);
  readonly store = new RemoteReadStore(
    () => this.cache.read(['listTaskLabels'], () => this.repository.listTaskLabels()),
    [],
  );
}
