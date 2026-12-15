import {
  SEARCH_VERSION,
  SEARCH_KEYS,
  SEARCH_OVERFLOW,
  querySearchKeys,
} from './performance-projections';
import type { ApiResult, SearchCachePage } from '../../../src/app/domain/contracts/backend-api';
import type { CitizenSearchResult } from '../../../src/app/core/models/citizen-summary';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import type {
  DatabaseDocument,
  DatabaseReader,
  DocumentDatabase,
} from '../ports/document-database';
import type { WorkspaceVersion } from './workspace-repository';
import { ApplicationError, RevisionConflict } from './error';
import { recordId } from './state-records';

export const matchesSearch = (text: string, query: string): boolean => {
  const value = normalizeSearch(query.trim());
  if (value.length < 2) return false;
  const digits = value.replace(/\D/gu, '');
  return (
    value.split(/\s+/u).every((term) => text.includes(term)) ||
    (/^[\d\s()+.-]+$/u.test(value) && digits.length >= 2 && text.includes(digits))
  );
};

export const normalizeSearch = (value: string): string =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

type SearchPerson = Pick<
  CitizenDetail,
  'id' | 'name' | 'initials' | 'neighborhood' | 'phone' | 'phones' | 'socialLinks'
>;
type SearchRecord = SearchCachePage['records'][number];
interface SearchDocument {
  readonly value?: SearchPerson;
}
interface Cursor {
  readonly epoch: string;
  readonly revision: number;
  readonly since: number;
  readonly reset: boolean;
  readonly after: string | null;
}

const SEARCH_FIELDS = [
  'value.id',
  'value.name',
  'value.initials',
  'value.neighborhood',
  'value.phone',
  'value.phones',
  'value.socialLinks',
] as const;
const PAGE_SIZE = 200;
const searchRecord = (person: SearchPerson): SearchRecord => ({
  id: person.id,
  name: person.name,
  initials: person.initials,
  neighborhood: person.neighborhood,
  phone: person.phone,
  whatsappUrl: person.phones.find((phone) => phone.whatsappUrl)?.whatsappUrl ?? '',
  socialLinks: person.socialLinks,
  searchText: normalizeSearch(
    [
      person.name,
      person.neighborhood,
      ...person.phones.flatMap(({ number }) => [number, number.replace(/\D/gu, '')]),
    ].join(' '),
  ),
});

export class SearchCache {
  constructor(private readonly database: DocumentDatabase) {}

  /** Índice leve somente no servidor; leitura consistente em páginas internas de 200. */
  async index(query?: string): Promise<{
    readonly result: readonly SearchRecord[];
    readonly version: WorkspaceVersion;
  }> {
    return this.withSnapshot(async (reader, version) => {
      if (query && reader.count) {
        const filters = [{ field: 'group', operator: 'equals', value: 'crm.citizens' }] as const;
        try {
          const [total, indexed] = await Promise.all([
            reader.count('crmRecords', { filters }),
            reader.count('crmRecords', {
              filters: [...filters, { field: SEARCH_VERSION, operator: 'equals', value: 1 }],
            }),
          ]);
          if (total === indexed) {
            const selected = new Map<string, SearchRecord>();
            const candidateFilters = [
              ...querySearchKeys(query).map((key) => ({
                field: SEARCH_KEYS,
                operator: 'array-contains' as const,
                value: key,
              })),
              { field: SEARCH_OVERFLOW, operator: 'equals' as const, value: true },
            ];
            for (const candidateFilter of candidateFilters) {
              let after: string | undefined;
              for (;;) {
                const rows = await reader.find<SearchDocument>('crmRecords', {
                  filters: [...filters, candidateFilter],
                  order: { field: '__name__', direction: 'ascending' },
                  startAfterId: after,
                  select: SEARCH_FIELDS,
                  limit: PAGE_SIZE,
                });
                for (const row of rows)
                  if (row.value.value) selected.set(row.id, searchRecord(row.value.value));
                if (rows.length < PAGE_SIZE) break;
                after = rows.at(-1)!.id;
              }
            }
            return { result: [...selected.values()], version };
          }
        } catch (error: unknown) {
          const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
          if (code !== 9 && code !== 'failed-precondition') throw error;
        }
      }
      const result: SearchRecord[] = [];
      let after: string | null = null;
      for (;;) {
        const rows = await this.citizenPage(reader, after, PAGE_SIZE);
        for (const row of rows) if (row.value.value) result.push(searchRecord(row.value.value));
        if (rows.length < PAGE_SIZE) break;
        after = rows.at(-1)!.id;
      }
      return { result, version };
    });
  }

  async sync(
    epoch: string | null,
    revision: number,
    page: string | null,
  ): Promise<SearchCachePage> {
    const continuation = page ? this.readCursor(page) : null;
    return this.withSnapshot(async (reader, version) => {
      // Ordering changed from citizen IDs to storage document IDs. Old clients reset once.
      const searchEpoch = `search-v3:${version.epoch}`;
      let cursor: Cursor = {
        epoch: searchEpoch,
        revision: version.revision,
        since: revision,
        reset:
          epoch !== searchEpoch ||
          revision < 0 ||
          revision > version.revision ||
          version.revision - revision > 100,
        after: null,
      };
      if (page) {
        if (
          continuation?.epoch === searchEpoch &&
          continuation.revision === version.revision &&
          continuation.since === revision
        )
          cursor = continuation;
        else cursor = { ...cursor, reset: true };
      }

      let changed: readonly string[] = [];
      if (!cursor.reset && revision < version.revision) {
        const events = await reader.find<{
          readonly revision: number;
          readonly citizensChanged: readonly string[];
        }>('crmJournal', {
          filters: [
            { field: 'revision', operator: 'greater-than', value: revision },
            { field: 'revision', operator: 'at-most', value: version.revision },
          ],
          order: { field: 'revision', direction: 'ascending' },
          limit: 101,
          select: ['revision', 'citizensChanged'],
        });
        if (
          events.length !== version.revision - revision ||
          events.at(-1)?.value.revision !== version.revision
        )
          cursor = { ...cursor, reset: true, after: null };
        else changed = [...new Set(events.flatMap(({ value }) => value.citizensChanged))].sort();
      }

      const records: SearchRecord[] = [];
      const removedIds: string[] = [];
      let after: string | null = null;
      let hasMore: boolean;
      if (cursor.reset) {
        const rows = await this.citizenPage(reader, cursor.after, PAGE_SIZE + 1);
        const selected = rows.slice(0, PAGE_SIZE);
        for (const row of selected)
          if (row.value.value) records.push(searchRecord(row.value.value));
        hasMore = rows.length > PAGE_SIZE;
        after = selected.at(-1)?.id ?? null;
      } else {
        const remaining =
          cursor.after === null ? changed : changed.filter((id) => id > cursor.after!);
        const selected = remaining.slice(0, PAGE_SIZE);
        // Bound concurrent document reads while returning only the lightweight projection.
        for (let offset = 0; offset < selected.length; offset += 25) {
          const batch = selected.slice(offset, offset + 25);
          const people = await Promise.all(batch.map((id) => this.citizen(reader, id)));
          people.forEach((person, index) => {
            if (person) records.push(searchRecord(person));
            else removedIds.push(batch[index]);
          });
        }
        hasMore = remaining.length > PAGE_SIZE;
        after = selected.at(-1) ?? null;
      }
      return {
        epoch: searchEpoch,
        revision: version.revision,
        reset: cursor.reset,
        records,
        removedIds,
        nextPage: hasMore
          ? Buffer.from(JSON.stringify({ ...cursor, after })).toString('base64url')
          : null,
      };
    });
  }

  async search(query: string, limit: number): Promise<ApiResult<readonly CitizenSearchResult[]>> {
    const maximum = Math.min(100, Math.max(1, limit));
    return this.searchMatches(query, maximum);
  }

  /** Projeção mínima para a consulta paginada; nunca enviada integralmente ao navegador. */
  async allMatches(query: string): Promise<ApiResult<readonly CitizenSearchResult[]>> {
    return this.searchMatches(query, Infinity);
  }

  private async searchMatches(
    query: string,
    maximum: number,
  ): Promise<ApiResult<readonly CitizenSearchResult[]>> {
    return this.withSnapshot(async (reader, version) => {
      const matches: SearchRecord[] = [];
      if (normalizeSearch(query.trim()).length >= 2) {
        let after: string | null = null;
        while (true) {
          const rows = await this.citizenPage(reader, after, PAGE_SIZE);
          for (const row of rows) {
            const person = row.value.value;
            if (!person) continue;
            const record = searchRecord(person);
            if (matchesSearch(record.searchText, query)) matches.push(record);
          }
          if (Number.isFinite(maximum))
            matches.sort(
              (first, second) =>
                first.name.localeCompare(second.name, 'pt-BR') || first.id.localeCompare(second.id),
            );
          if (Number.isFinite(maximum)) matches.splice(maximum);
          if (rows.length < PAGE_SIZE) break;
          after = rows.at(-1)!.id;
        }
      }
      matches.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id));
      return {
        result: matches.map(({ searchText: _text, ...person }) => person),
        revision: version.revision,
      };
    });
  }

  private citizenPage(
    reader: DatabaseReader,
    after: string | null,
    limit: number,
  ): Promise<readonly DatabaseDocument<SearchDocument>[]> {
    return reader.find<SearchDocument>('crmRecords', {
      filters: [{ field: 'group', operator: 'equals', value: 'crm.citizens' }],
      order: { field: '__name__', direction: 'ascending' },
      ...(after === null ? {} : { startAfterId: after }),
      select: SEARCH_FIELDS,
      limit,
    });
  }

  private async citizen(reader: DatabaseReader, id: string): Promise<SearchPerson | null> {
    const rows = await reader.find<SearchDocument>('crmRecords', {
      filters: [{ field: '__name__', operator: 'equals', value: recordId('crm.citizens', id) }],
      select: SEARCH_FIELDS,
      limit: 1,
    });
    return rows[0]?.value.value ?? null;
  }

  private async withSnapshot<T>(
    action: (reader: DatabaseReader, version: WorkspaceVersion) => Promise<T>,
  ): Promise<T> {
    const version = async (reader: DatabaseReader): Promise<WorkspaceVersion> =>
      (await reader.get<WorkspaceVersion>('crmMeta', 'head')) ?? {
        epoch: 'uninitialized',
        revision: 0,
      };
    if (this.database.readSnapshot)
      return this.database.readSnapshot(async (reader) => action(reader, await version(reader)));
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = await version(this.database);
      const result = await action(this.database, before);
      const after = await version(this.database);
      if (before.epoch === after.epoch && before.revision === after.revision) return result;
    }
    throw new RevisionConflict();
  }

  private readCursor(page: string): Cursor | null {
    try {
      if (page.length > 4096) throw new Error();
      const data = JSON.parse(Buffer.from(page, 'base64url').toString()) as Record<string, unknown>;
      if (
        typeof data['epoch'] !== 'string' ||
        !Number.isSafeInteger(data['revision']) ||
        !Number.isSafeInteger(data['since']) ||
        typeof data['reset'] !== 'boolean'
      )
        throw new Error();
      // Accept an in-flight v2 cursor only to restart it with the new ordering.
      if (
        data['epoch'].startsWith('search-v2:') &&
        Number.isSafeInteger(data['offset']) &&
        Number(data['offset']) >= 0
      )
        return null;
      if (
        data['after'] !== null &&
        (typeof data['after'] !== 'string' || !/^[\w-]{1,160}$/u.test(data['after']))
      )
        throw new Error();
      return data as unknown as Cursor;
    } catch {
      throw new ApplicationError(
        400,
        'INVALID_CURSOR',
        'A continuação da sincronização é inválida.',
      );
    }
  }
}
