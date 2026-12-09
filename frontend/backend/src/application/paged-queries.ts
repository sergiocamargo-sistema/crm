import type { CitizenAddressReviewItem } from '../../../src/app/domain/contracts/citizen-address-review';
import {
  addressReviewSearchKey,
  pendingCitizenAddresses,
} from '../../../src/app/domain/citizen-address-review';
import { createHash } from 'node:crypto';
import type { CitizenSearchResult } from '../../../src/app/core/models/citizen-summary';
import type {
  CitizenListQuery,
  CitizenListResult,
  CitizenListPage,
} from '../../../src/app/features/citizens/models/citizen-list';
import {
  compareRequestListOrder,
  type RequestListItem,
  type RequestListQuery,
  type RequestListResult,
  type RequestListPage,
} from '../../../src/app/features/requests/models/request-list';
import type { CursorPage, PageRequest } from '../../../src/app/domain/contracts/pagination';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import { currentCitizenCalendarDate } from '../../../src/app/features/citizens/models/citizen-birth-filters';
import type { DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import { ApplicationError } from './error';
import { SearchCache, matchesSearch } from './search-cache';
import { WorkspaceRepository, type WorkspaceVersion } from './workspace-repository';
import { operationScope, requestListPageScope } from './workspace-scope';
import { workspaceTeam } from './workspace-team';

interface Snapshot<T> {
  readonly value: T;
  readonly version: WorkspaceVersion;
}
interface CacheEntry {
  readonly data: Snapshot<unknown>;
  readonly expiresAt: number;
  readonly bytes: number;
}
interface Cursor {
  readonly epoch: string;
  readonly revision: number;
  readonly query: string;
  readonly after: string;
}
type RequestIndexEntry = Pick<RequestListItem, 'id' | 'createdAt'>;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

/** Páginas de projeções, com cache limitado e cursores vinculados à consulta e revisão. */
export class PagedQueries {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<Snapshot<unknown>>>();
  private readonly workspaces: WorkspaceRepository;
  private readonly search: SearchCache;
  constructor(private readonly database: DocumentDatabase) {
    this.workspaces = new WorkspaceRepository(database);
    this.search = new SearchCache(database);
  }

  async citizens(
    context: RequestContext,
    query: CitizenListQuery,
    page: PageRequest,
    selectedBatches: readonly (readonly string[])[],
  ): Promise<CitizenListPage> {
    this.validatePage(page);
    const data = await this.citizenSnapshot(context, query);
    const selected = new Set(selectedBatches.flat());
    return {
      ...data.value,
      ...this.page(
        data.value.items,
        page,
        data.version,
        this.queryKey(context, 'citizens', query),
        (item) => item.id,
      ),
      matchingSelectedIds: data.value.items
        .filter((item) => selected.has(item.id))
        .map((item) => item.id),
    };
  }

  async citizenAddressReview(
    context: RequestContext,
    query: string,
    page: PageRequest,
  ): Promise<CursorPage<CitizenAddressReviewItem>> {
    this.validatePage(page);
    const terms = addressReviewSearchKey(query).split(/\s+/u).filter(Boolean);
    const data = await this.cached(
      this.queryKey(context, 'citizen-address-review-source', ''),
      async () => {
        const snapshot = await this.workspaces.load((records) => records.groups('crm.citizens'));
        return {
          value: pendingCitizenAddresses(snapshot.state.crm.citizens),
          version: { epoch: snapshot.epoch, revision: snapshot.revision },
        };
      },
    );
    const results = terms.length
      ? data.value.filter(({ citizenName, address }) => {
          const text = addressReviewSearchKey(
            [
              citizenName,
              address.street,
              address.neighborhood,
              address.city,
              address.state,
              address.postalCode,
            ].join(' '),
          );
          return terms.every((term) => text.includes(term));
        })
      : data.value;
    return this.page(
      results,
      page,
      data.version,
      this.queryKey(context, 'citizen-address-review', terms),
      (item) => item.id,
    );
  }

  async citizenIds(
    context: RequestContext,
    query: CitizenListQuery,
    page: PageRequest,
  ): Promise<CursorPage<string>> {
    this.validatePage(page);
    const data = await this.citizenSnapshot(context, query);
    return this.page(
      data.value.items.map((item) => item.id),
      page,
      data.version,
      this.queryKey(context, 'citizen-ids', query),
      (id) => id,
    );
  }

  async requests(
    context: RequestContext,
    query: RequestListQuery,
    page: PageRequest,
  ): Promise<RequestListPage> {
    this.validatePage(page);
    const key = this.queryKey(context, 'requests', query);
    if (
      !query.text.trim() &&
      !query.status &&
      !query.labelIds?.length &&
      !query.includedDepartmentIds.length &&
      !query.excludedDepartmentIds.length &&
      !Object.values(query.address ?? {}).some((value) => value.trim())
    ) {
      const result = await this.unfilteredRequests(context, query, page, key);
      if (result) return result;
    }
    const data = await this.cached<RequestListResult>(key, async () => {
      const source = await this.cached(
        this.queryKey(context, 'request-source', !!query.text.trim()),
        async () => {
          const snapshot = await this.workspaces.load(
            operationScope({
              operation: 'loadRequestList',
              args: [query],
              requestId: 'paged-request-list',
            }),
          );
          return {
            value: snapshot.state.crm,
            version: { epoch: snapshot.epoch, revision: snapshot.revision },
          };
        },
      );
      const engine = createCrmEngine(source.value, workspaceTeam(context, []));
      return { value: engine.loadRequestList(query), version: source.version };
    });
    return {
      ...data.value,
      ...this.page(data.value.items, page, data.version, key, (item) => item.id),
    };
  }

  private async unfilteredRequests(
    context: RequestContext,
    query: RequestListQuery,
    page: PageRequest,
    key: string,
  ): Promise<RequestListPage | null> {
    const readSnapshot = this.database.readSnapshot?.bind(this.database);
    if (!readSnapshot) return null;
    const index = await this.cached('request-date-index', () =>
      readSnapshot(async (reader) => {
        const [head, rows] = await Promise.all([
          reader.get<WorkspaceVersion>('crmMeta', 'head'),
          reader.find<{
            empty?: boolean;
            position: number;
            value: { record: RequestIndexEntry };
          }>('crmRecords', {
            filters: [{ field: 'group', operator: 'equals', value: 'crm.requests' }],
            select: ['empty', 'position', 'value.record.id', 'value.record.createdAt'],
          }),
        ]);
        return {
          value: rows
            .filter(({ value }) => !value.empty)
            .sort((a, b) => a.value.position - b.value.position)
            .map(({ value }) => value.value.record),
          version: head ?? { epoch: 'uninitialized', revision: 0 },
        };
      }),
    );
    const ordered = [...index.value].sort((a, b) => compareRequestListOrder(a, b, query.order));
    const selected = this.page(ordered, page, index.version, key, (item) => item.id);
    if (!selected.items.length) return { ...selected, items: [], total: index.value.length };
    const snapshot = await this.workspaces.load(
      requestListPageScope(selected.items.map(({ id }) => id)),
    );
    // If a write landed between the index and the details, re-evaluate against a single snapshot.
    if (snapshot.epoch !== index.version.epoch || snapshot.revision !== index.version.revision)
      return null;
    const engine = createCrmEngine(snapshot.state.crm, workspaceTeam(context, []));
    const { items } = engine.loadRequestList(query);
    return { ...selected, items, total: index.value.length };
  }

  async searchCitizens(
    context: RequestContext,
    query: string,
    page: PageRequest,
    excludedIds: readonly string[],
  ): Promise<CursorPage<CitizenSearchResult>> {
    this.validatePage(page);
    if (query.trim().length < 2)
      return this.page(
        [],
        page,
        await this.version(),
        this.queryKey(context, 'search-page', [query.trim(), [...excludedIds].sort()]),
        (item: CitizenSearchResult) => item.id,
      );
    if (excludedIds.length > 10_000)
      throw new ApplicationError(
        400,
        'TOO_MANY_EXCLUSIONS',
        'Há vínculos demais para este seletor.',
      );
    const key = this.queryKey(context, 'search', query.trim());
    const data = await this.cached<readonly CitizenSearchResult[]>(key, async () => {
      const index = await this.cached(this.queryKey(context, 'search-source', ''), async () => {
        const data = await this.search.index();
        return { value: data.result, version: data.version };
      });
      const matches = index.value
        .filter((item) => matchesSearch(item.searchText, query))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id))
        .map(({ searchText: _text, ...item }) => item);
      return { value: matches, version: index.version };
    });
    const excluded = new Set(excludedIds);
    return this.page(
      data.value.filter((item) => !excluded.has(item.id)),
      page,
      data.version,
      this.queryKey(context, 'search-page', [query.trim(), [...excluded].sort()]),
      (item) => item.id,
    );
  }

  private citizenSnapshot(
    context: RequestContext,
    query: CitizenListQuery,
  ): Promise<Snapshot<CitizenListResult>> {
    return this.cached(this.queryKey(context, 'citizens', query), async () => {
      const source = await this.cached(this.queryKey(context, 'citizen-source', ''), async () => {
        const snapshot = await this.workspaces.load(
          operationScope({
            operation: 'loadCitizenList',
            args: [query],
            requestId: 'paged-citizen-list',
          }),
        );
        return {
          value: snapshot.state.crm,
          version: { epoch: snapshot.epoch, revision: snapshot.revision },
        };
      });
      const engine = createCrmEngine(structuredClone(source.value), workspaceTeam(context, []));
      return { value: await engine.loadCitizenList(query), version: source.version };
    });
  }

  private queryKey(context: RequestContext, kind: string, query: unknown): string {
    return hash(
      JSON.stringify([
        context.actor.id,
        context.role,
        context.member.permissions ?? null,
        kind,
        currentCitizenCalendarDate(),
        query,
      ]),
    );
  }

  private version(): Promise<WorkspaceVersion> {
    return this.database
      .get<WorkspaceVersion>('crmMeta', 'head')
      .then((head) => head ?? { epoch: 'uninitialized', revision: 0 });
  }

  private async cached<T>(key: string, load: () => Promise<Snapshot<T>>): Promise<Snapshot<T>> {
    const head = await this.version();
    const cacheKey = `${head.epoch}:${head.revision}:${key}`;
    for (const [id, entry] of this.cache)
      if (entry.expiresAt <= Date.now() || !id.startsWith(`${head.epoch}:${head.revision}:`))
        this.cache.delete(id);
    const previous = this.cache.get(cacheKey);
    if (previous) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, previous);
      return previous.data as Snapshot<T>;
    }
    const pending = this.pending.get(cacheKey);
    if (pending) return pending as Promise<Snapshot<T>>;
    const request = load()
      .then((data) => {
        const bytes = Buffer.byteLength(JSON.stringify(data.value));
        const currentKey = `${data.version.epoch}:${data.version.revision}:${key}`;
        if (bytes <= 12 * 1024 * 1024) {
          this.cache.set(currentKey, { data, expiresAt: Date.now() + 30_000, bytes });
          while (
            this.cache.size > 8 ||
            [...this.cache.values()].reduce((n, item) => n + item.bytes, 0) > 12 * 1024 * 1024
          )
            this.cache.delete(this.cache.keys().next().value!);
        }
        return data;
      })
      .finally(() => this.pending.delete(cacheKey));
    this.pending.set(cacheKey, request);
    return request;
  }

  private validatePage(request: PageRequest): void {
    if (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 200)
      throw new ApplicationError(
        400,
        'INVALID_PAGE_SIZE',
        'Informe uma página de até 200 registros.',
      );
    if (request.cursor && request.cursor.length > 2048)
      throw new ApplicationError(400, 'INVALID_CURSOR', 'A continuação da lista é inválida.');
  }

  private page<T>(
    items: readonly T[],
    request: PageRequest,
    version: WorkspaceVersion,
    query: string,
    id: (item: T) => string,
  ): CursorPage<T> {
    let start = 0;
    if (request.cursor) {
      let cursor: Cursor;
      try {
        if (request.cursor.length > 2048) throw new Error();
        cursor = JSON.parse(Buffer.from(request.cursor, 'base64url').toString()) as Cursor;
        if (
          typeof cursor.after !== 'string' ||
          typeof cursor.query !== 'string' ||
          typeof cursor.epoch !== 'string' ||
          !Number.isSafeInteger(cursor.revision)
        )
          throw new Error();
      } catch {
        throw new ApplicationError(400, 'INVALID_CURSOR', 'A continuação da lista é inválida.');
      }
      if (
        cursor.epoch !== version.epoch ||
        cursor.revision !== version.revision ||
        cursor.query !== query
      )
        throw new ApplicationError(409, 'PAGE_EXPIRED', 'Os dados mudaram. Atualize a lista.');
      const position = items.findIndex((item) => id(item) === cursor.after);
      if (position < 0)
        throw new ApplicationError(409, 'PAGE_EXPIRED', 'Atualize a lista para continuar.');
      start = position + 1;
    }
    const selected = items.slice(start, start + request.limit);
    const hasMore = start + selected.length < items.length;
    return {
      items: selected,
      matchedTotal: items.length,
      epoch: version.epoch,
      revision: version.revision,
      nextCursor: hasMore
        ? Buffer.from(
            JSON.stringify({
              epoch: version.epoch,
              revision: version.revision,
              query,
              after: id(selected[selected.length - 1]),
            }),
          ).toString('base64url')
        : null,
    };
  }
}
