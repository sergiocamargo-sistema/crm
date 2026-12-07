import { effect, inject, Service } from '@angular/core';
import type { CitizenSearchRepository } from '../repositories/citizen-search-repository';
import type { CitizenSearchResult } from '../models/citizen-summary';
import type { CursorPage, PageRequest } from '../../domain/contracts/pagination';
import { SessionContext } from './session-context';
import { ApiClient } from './api-client';
import { QueryPageCache } from './query-page-cache';
import { SearchCacheCipher } from './search-cache-cipher';

/** Busca autoritativa no backend; cache limitado de páginas em memória. */
@Service()
export class CachedCitizenSearch implements CitizenSearchRepository {
  private readonly api = inject(ApiClient);
  private readonly cache = inject(QueryPageCache);
  private readonly session = inject(SessionContext);
  constructor() {
    let owner: string | undefined;
    effect(() => {
      const current = this.session.profile()?.actor.id;
      if (current === owner) return;
      if (owner) this.clearLegacy(owner);
      owner = current;
      if (current) this.clearLegacy(current);
    });
  }
  async search(query: string): Promise<readonly CitizenSearchResult[]> {
    return (await this.searchPage(query, { cursor: null, limit: 20 }, [])).items;
  }
  searchPage(
    query: string,
    page: PageRequest,
    excludedIds: readonly string[],
  ): Promise<CursorPage<CitizenSearchResult>> {
    return this.cache.read(['searchCitizenPage', query, page, excludedIds], () =>
      this.api.call('searchCitizenPage', query, page, excludedIds),
    );
  }
  private clearLegacy(owner: string): void {
    try {
      new SearchCacheCipher().clear(owner);
    } catch {
      /* Armazenamento indisponível. */
    }
    if (typeof indexedDB === 'undefined') return;
    // As versões anteriores eram cópias derivadas, sem gravações offline.
    for (const version of [1, 2]) {
      try {
        indexedDB.deleteDatabase(`gabinete-search-v${version}-${owner}`);
      } catch {
        /* Outra aba pode manter o banco bloqueado; ele não será reutilizado. */
      }
    }
  }
}
