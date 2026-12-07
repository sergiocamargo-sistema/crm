import { InjectionToken } from '@angular/core';
import type { CitizenSearchResult } from '../models/citizen-summary';
import type { CursorPage, PageRequest } from '../../domain/contracts/pagination';

export interface CitizenSearchRepository {
  search(query: string): Promise<readonly CitizenSearchResult[]>;
  searchPage(
    query: string,
    page: PageRequest,
    excludedIds: readonly string[],
  ): Promise<CursorPage<CitizenSearchResult>>;
}

export const CITIZEN_SEARCH_REPOSITORY = new InjectionToken<CitizenSearchRepository>(
  'CitizenSearchRepository',
);
