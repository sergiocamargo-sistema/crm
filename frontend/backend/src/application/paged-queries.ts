import { CITIZEN_INTERACTION_PERIODS } from '../../../src/app/features/citizens/models/citizen-list';
import { hasCitizenInteractionFilter } from '../../../src/app/domain/citizen-interaction-filter';
import { citizenListFacetChoices } from '../../../src/app/domain/citizen-list-query';
import { departmentOptions } from '../../../src/app/features/requests/models/department-options';
import type { Department } from '../../../src/app/features/requests/models/request-detail';
import type { CitizenDetail } from '../../../src/app/features/citizens/models/citizen-detail';
import type {
  CitizenActivityItem,
  CitizenActivitySection,
} from '../../../src/app/domain/contracts/citizen-profile';
import type { CitizenAddressReviewItem } from '../../../src/app/domain/contracts/citizen-address-review';
import {
  addressReviewSearchKey,
  pendingCitizenAddresses,
} from '../../../src/app/domain/citizen-address-review';
import { createHash } from 'node:crypto';
import type { CitizenSearchResult } from '../../../src/app/core/models/citizen-summary';
import type {
  CitizenListQuery,
  CitizenListPage,
} from '../../../src/app/features/citizens/models/citizen-list';
import {
  compareRequestListOrder,
  type RequestListItem,
  type RequestListQuery,
  type RequestListPage,
} from '../../../src/app/features/requests/models/request-list';
import type { CursorPage, PageRequest } from '../../../src/app/domain/contracts/pagination';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import { currentCitizenCalendarDate } from '../../../src/app/features/citizens/models/citizen-birth-filters';
import type {
  DatabaseCountQuery,
  DatabaseReader,
  DocumentDatabase,
} from '../ports/document-database';
import type { RequestContext } from './access';
import { ApplicationError } from './error';
import { SearchCache, matchesSearch } from './search-cache';
import { requestCreatedAtMs, requestCreatedAtMsField } from './request-page-order';
import { decodeState, recordId, type StateRecord } from './state-records';
import { readVersion, WorkspaceRepository, type WorkspaceVersion } from './workspace-repository';
import { WorkspaceRecords } from './workspace-records';
import {
  citizenListQueryScope,
  citizenListPageScope,
  citizenActivityScope,
  pagedRequestListScope,
  requestListPageFields,
  requestListPageScope,
} from './workspace-scope';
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
interface CitizenListSelection {
  readonly ids: readonly string[];
  readonly metadata: CitizenListMetadata;
}
interface CitizenListMetadata {
  readonly people: readonly Pick<CitizenDetail, 'id' | 'name' | 'neighborhood'>[];
  readonly categories: readonly string[];
  readonly departments: readonly Department[];
}
const hasCitizenFilters = (query: CitizenListQuery): boolean =>
  !!query.query.trim() ||
  !!query.onlyWhatsappCommunicationsOptOut ||
  hasCitizenInteractionFilter(query.interactions) ||
  [
    query.includedCategories,
    query.excludedCategories,
    query.neighborhoods,
    query.cabinetRatings,
    query.ageRanges,
    query.birthdayDays,
    query.birthdayMonths,
    query.requestStatuses,
    query.includedDepartmentIds,
    query.excludedDepartmentIds,
  ].some((values) => values.length > 0);
interface Cursor {
  readonly epoch: string;
  readonly revision: number;
  readonly query: string;
  readonly after: string;
}
type RequestIndexEntry = Pick<RequestListItem, 'id' | 'createdAt'>;
interface RequestIndexRecord {
  readonly empty?: boolean;
  readonly position: number;
  readonly value: { readonly record: RequestIndexEntry };
}

// crmRecords usa IDs SHA-256. Prefixos curtos delimitam faixas sem coincidir com um documento.
const requestIndexBoundaries = [undefined, '2', '4', '6', '8', 'a', 'c', 'e', undefined];
const requestGroup = 'crm.requests';
const requestGroupFilter = [{ field: 'group', operator: 'equals', value: requestGroup }] as const;
const emptyRequestRecordId = recordId(requestGroup, '@empty');

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const requestRow = ({ description: _description, ...row }: RequestListItem) => row;

/** Páginas de projeções, com cache limitado e cursores vinculados à consulta e revisão. */
export class PagedQueries {
  private loadRead(scope: import('./workspace-records').WorkspaceScope) {
    return this.workspaces.load(scope, true);
  }
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<Snapshot<unknown>>>();
  private readonly workspaces: WorkspaceRepository;
  private readonly search: SearchCache;
  constructor(private readonly database: DocumentDatabase) {
    this.workspaces = new WorkspaceRepository(database);
    this.search = new SearchCache(database);
  }

  async citizenActivities(
    context: RequestContext,
    id: string,
    section: CitizenActivitySection,
    page: PageRequest,
  ): Promise<CursorPage<CitizenActivityItem>> {
    this.validatePage(page);
    const key = this.queryKey(context, 'citizen-activities', [id, section]);
    const source = await this.cached(key, async () => {
      const snapshot = await this.loadRead(citizenActivityScope(id, section));
      const engine = createCrmEngine(snapshot.state.crm, workspaceTeam(context, []));
      return {
        value: engine.citizenActivityItems(id, section),
        version: { epoch: snapshot.epoch, revision: snapshot.revision },
      };
    });
    return this.page(source.value, page, source.version, key, (item) => item.id);
  }

  async citizens(
    context: RequestContext,
    query: CitizenListQuery,
    page: PageRequest,
    selectedBatches: readonly (readonly string[])[],
  ): Promise<CitizenListPage> {
    this.validatePage(page);
    if (!hasCitizenFilters(query) && query.order !== 'recent') {
      const metadata = await this.citizenMetadata(context);
      const ordered = this.orderedCitizens(metadata.value, query);
      const selected = this.page(
        ordered,
        page,
        metadata.version,
        this.queryKey(context, 'citizens', query),
        (person) => person.id,
      );
      const snapshot = await this.loadRead(
        citizenListPageScope(selected.items.map((person) => person.id)),
      );
      this.sameVersion(metadata.version, snapshot);
      const engine = createCrmEngine(snapshot.state.crm, workspaceTeam(context, []));
      const items = engine.citizenListItems(selected.items.map((person) => person.id));
      const known = new Set(ordered.map((person) => person.id));
      return {
        ...selected,
        items,
        interactionPeriods: CITIZEN_INTERACTION_PERIODS,
        total: ordered.length,
        facetChoices: citizenListFacetChoices(metadata.value.people),
        categories: metadata.value.categories,
        departments: departmentOptions(metadata.value.departments),
        matchingSelectedIds: [...new Set(selectedBatches.flat())].filter((id) => known.has(id)),
      };
    }
    const data = await this.citizenSnapshot(context, query);
    const selected = this.page(
      data.value.ids,
      page,
      data.version,
      this.queryKey(context, 'citizens', query),
      (id) => id,
    );
    const snapshot = await this.loadRead(citizenListPageScope(selected.items));
    this.sameVersion(data.version, snapshot);
    const engine = createCrmEngine(snapshot.state.crm, workspaceTeam(context, []));
    const items = engine.citizenListItems(selected.items);
    const chosen = new Set(selectedBatches.flat());
    const metadata = data.value.metadata;
    return {
      ...selected,
      items,
      interactionPeriods: CITIZEN_INTERACTION_PERIODS,
      total: metadata.people.length,
      categories: metadata.categories,
      departments: departmentOptions(metadata.departments),
      facetChoices: citizenListFacetChoices(metadata.people),
      matchingSelectedIds: data.value.ids.filter((id) => chosen.has(id)),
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
        const snapshot = await this.loadRead(async (records) => {
          await records.find([{ field: 'group', operator: 'equals', value: 'crm.citizens' }], {
            select: [
              'group',
              'key',
              'position',
              'empty',
              'value.id',
              'value.name',
              'value.address',
              'value.addresses',
              'value.neighborhood',
            ],
          });
        });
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
    if (!hasCitizenFilters(query) && query.order !== 'recent') {
      const metadata = await this.citizenMetadata(context);
      return this.page(
        this.orderedCitizens(metadata.value, query).map((person) => person.id),
        page,
        metadata.version,
        this.queryKey(context, 'citizen-ids', query),
        (id) => id,
      );
    }
    const data = await this.citizenSnapshot(context, query);
    return this.page(
      data.value.ids,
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
      (query.labelIds?.length ?? 0) <= 1 &&
      !query.includedDepartmentIds.length &&
      !query.excludedDepartmentIds.length &&
      !Object.values(query.address ?? {}).some((value) => value.trim())
    ) {
      const result = await this.requestPageFromIndex(context, query, page, key);
      if (result) return result;
    }
    const data = await this.cached(key, async () => {
      const source = await this.cached(
        this.queryKey(context, 'request-source', query),
        async () => {
          const total = { value: 0 };
          const snapshot = await this.loadRead(pagedRequestListScope(query, total));
          return {
            value: { state: snapshot.state.crm, total: total.value },
            version: { epoch: snapshot.epoch, revision: snapshot.revision },
          };
        },
      );
      const engine = createCrmEngine(source.value.state, workspaceTeam(context, []));
      const result = engine.loadRequestList(query);
      return {
        value: {
          ...result,
          total: source.value.total,
          items: result.items.map(requestRow),
        },
        version: source.version,
      };
    });
    return {
      total: data.value.total,
      ...this.page(data.value.items, page, data.version, key, (item) => item.id),
    };
  }

  private async requestPageFromIndex(
    context: RequestContext,
    query: RequestListQuery,
    page: PageRequest,
    key: string,
  ): Promise<RequestListPage | null> {
    if (!this.database.readSnapshot) return null;
    return this.database.readSnapshot(async (reader) => {
      const version = await readVersion(reader);
      const records = new WorkspaceRecords(reader);
      let indexed: Awaited<ReturnType<PagedQueries['indexedRequestPage']>> = null;
      try {
        indexed = await this.indexedRequestPage(reader, records, query, page, version, key);
      } catch (error: unknown) {
        const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
        if (code !== 9 && code !== 'failed-precondition') throw error;
      }
      if (!indexed && (query.status || query.labelIds?.length)) return null;
      const selected = indexed ?? (await this.legacyRequestPage(reader, query, page, version, key));
      await requestListPageScope(selected.items.map(({ id }) => id))(records);
      const engine = createCrmEngine(decodeState(records.records).crm, workspaceTeam(context, []));
      const { items } = engine.loadRequestList(query);
      return {
        ...selected,
        items: items.map(requestRow),
        total: indexed?.total ?? selected.matchedTotal,
      };
    });
  }

  private async indexedRequestPage(
    reader: DatabaseReader,
    records: WorkspaceRecords,
    query: RequestListQuery,
    page: PageRequest,
    version: WorkspaceVersion,
    key: string,
  ): Promise<(CursorPage<{ readonly id: string }> & { readonly total: number }) | null> {
    if (!reader.count) return null;
    const after = this.cursorAfter(page, version, key);
    const ordering: DatabaseCountQuery = {
      filters: [
        ...requestGroupFilter,
        ...(query.status
          ? [{ field: 'value.record.status', operator: 'equals' as const, value: query.status }]
          : []),
        ...(query.labelIds?.length === 1
          ? [
              {
                field: 'value.record.labelIds',
                operator: 'array-contains' as const,
                value: query.labelIds[0],
              },
            ]
          : []),
      ],
      order: {
        field: requestCreatedAtMsField,
        direction: query.order === 'recent' ? 'descending' : 'ascending',
      },
      secondaryOrder: { field: 'key', direction: 'ascending' },
    };
    const cursorId = after === null ? undefined : recordId(requestGroup, after);
    const afterDate =
      cursorId === undefined
        ? undefined
        : requestCreatedAtMs(await reader.get<StateRecord>('crmRecords', cursorId));
    if (cursorId !== undefined && afterDate === undefined) return null;
    const [stored, indexed, sentinel, rows, matching] = await Promise.all([
      reader.count('crmRecords', { filters: requestGroupFilter }),
      reader.count('crmRecords', { ...ordering, filters: requestGroupFilter }),
      reader.get<Pick<StateRecord, 'empty'>>('crmRecords', emptyRequestRecordId),
      reader.find<StateRecord>('crmRecords', {
        ...ordering,
        startAfterId: cursorId,
        startAfterValue: afterDate,
        startAfterSecondaryValue: after ?? undefined,
        select: requestListPageFields,
        limit: page.limit + 1,
      }),
      query.status || query.labelIds?.length ? reader.count('crmRecords', ordering) : null,
    ]);
    // A contagem ordenada exclui documentos ainda sem o campo derivado.
    // As duas contagens precisam vir do mesmo snapshot, inclusive durante a migração.
    const total = stored - (sentinel?.empty ? 1 : 0);
    if (total !== indexed) return null;
    const selected = rows.slice(0, page.limit);
    for (const { id, value } of selected) records.include(id, value, requestListPageFields);
    const items = selected.map(({ value }) => ({ id: value.key }));
    const continuation = rows.length > page.limit ? (items.at(-1)?.id ?? null) : null;
    return { ...this.pageResult(items, matching ?? total, continuation, version, key), total };
  }

  private async legacyRequestPage(
    reader: DatabaseReader,
    query: RequestListQuery,
    page: PageRequest,
    version: WorkspaceVersion,
    key: string,
  ): Promise<CursorPage<RequestIndexEntry>> {
    const index = await this.cached(
      'request-date-index',
      async () => ({ value: await this.loadRequestIndex(reader), version }),
      version,
    );
    const ordered = [...index.value].sort((a, b) => compareRequestListOrder(a, b, query.order));
    return this.page(ordered, page, version, key, (item) => item.id);
  }

  private async loadRequestIndex(reader: DatabaseReader): Promise<readonly RequestIndexEntry[]> {
    const ranges = await Promise.all(
      requestIndexBoundaries.slice(0, -1).map((startAfterId, index) =>
        reader.find<RequestIndexRecord>('crmRecords', {
          filters: requestGroupFilter,
          order: { field: '__name__', direction: 'ascending' },
          startAfterId,
          endBeforeId: requestIndexBoundaries[index + 1],
          select: ['empty', 'position', 'value.record.id', 'value.record.createdAt'],
        }),
      ),
    );
    return ranges
      .flat()
      .filter(({ value }) => !value.empty)
      .sort((a, b) => a.value.position - b.value.position)
      .map(({ value }) => value.value.record);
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
        await readVersion(this.database),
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
      const index = await this.cached(
        this.queryKey(context, 'search-source', query.trim()),
        async () => {
          const data = await this.search.index(query);
          return { value: data.result, version: data.version };
        },
      );
      const matches = index.value
        .filter((item) => matchesSearch(item.searchText, query))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id))
        .map(({ searchText: _text, ...item }) => item);
      return { value: matches, version: index.version };
    });
    const excluded = new Set(excludedIds);
    const selected = this.page(
      data.value.filter((item) => !excluded.has(item.id)),
      page,
      data.version,
      this.queryKey(context, 'search-page', [query.trim(), [...excluded].sort()]),
      (item) => item.id,
    );
    if (!selected.items.length) return selected;
    // Busca só a galeria dos resultados desta página; o índice textual permanece leve.
    const snapshot = await this.loadRead(async (records) => {
      await records.many(
        'crm.citizens',
        selected.items.map((person) => person.id),
        ['id', 'photos'],
      );
    });
    this.sameVersion(data.version, snapshot);
    const avatars = new Map(
      snapshot.state.crm.citizens.map((person) => [person.id, person.photos?.[0]?.src]),
    );
    return {
      ...selected,
      items: selected.items.map((person) => {
        const src = avatars.get(person.id);
        return { ...person, avatar: src ? { src } : null };
      }),
    };
  }

  private citizenMetadata(context: RequestContext): Promise<Snapshot<CitizenListMetadata>> {
    return this.cached(this.queryKey(context, 'citizen-metadata', ''), async () => {
      const snapshot = await this.loadRead(async (records) => {
        await Promise.all([
          records.find([{ field: 'group', operator: 'equals', value: 'crm.citizens' }], {
            select: [
              'group',
              'key',
              'position',
              'empty',
              'value.id',
              'value.name',
              'value.neighborhood',
            ],
          }),
          records.groups('crm.departments', 'crm.categoryCatalog'),
        ]);
      });
      return {
        value: {
          people: snapshot.state.crm.citizens.map(({ id, name, neighborhood }) => ({
            id,
            name,
            neighborhood,
          })),
          categories: [...snapshot.state.crm.categoryCatalog].sort((a, b) =>
            a.localeCompare(b, 'pt-BR'),
          ),
          departments: snapshot.state.crm.departments,
        },
        version: { epoch: snapshot.epoch, revision: snapshot.revision },
      };
    });
  }

  private orderedCitizens(metadata: CitizenListMetadata, query: CitizenListQuery) {
    const direction = query.order === 'name-desc' ? -1 : 1;
    return [...metadata.people].sort(
      (a, b) => direction * (a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id)),
    );
  }

  private sameVersion(first: WorkspaceVersion, second: WorkspaceVersion): void {
    if (first.epoch !== second.epoch || first.revision !== second.revision)
      throw new ApplicationError(409, 'PAGE_EXPIRED', 'Os dados mudaram. Atualize a lista.');
  }

  private citizenSnapshot(
    context: RequestContext,
    query: CitizenListQuery,
  ): Promise<Snapshot<CitizenListSelection>> {
    return this.cached(this.queryKey(context, 'citizens', query), async () => {
      const coverage = { all: false };
      const snapshot = await this.loadRead(citizenListQueryScope(query, coverage));
      let metadata: CitizenListMetadata;
      if (coverage.all)
        metadata = {
          people: snapshot.state.crm.citizens.map(({ id, name, neighborhood }) => ({
            id,
            name,
            neighborhood,
          })),
          categories: [...snapshot.state.crm.categoryCatalog].sort((a, b) =>
            a.localeCompare(b, 'pt-BR'),
          ),
          departments: snapshot.state.crm.departments,
        };
      else {
        const global = await this.citizenMetadata(context);
        this.sameVersion(global.version, snapshot);
        metadata = global.value;
      }
      const engine = createCrmEngine(snapshot.state.crm, workspaceTeam(context, []));
      return {
        value: { ids: engine.citizenListIndex(query), metadata },
        version: { epoch: snapshot.epoch, revision: snapshot.revision },
      };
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

  private async cached<T>(
    key: string,
    load: () => Promise<Snapshot<T>>,
    version?: WorkspaceVersion,
  ): Promise<Snapshot<T>> {
    const head = version ?? (await readVersion(this.database));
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

  private cursorAfter(
    request: PageRequest,
    version: WorkspaceVersion,
    query: string,
  ): string | null {
    if (!request.cursor) return null;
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
    return cursor.after;
  }

  private page<T>(
    items: readonly T[],
    request: PageRequest,
    version: WorkspaceVersion,
    query: string,
    id: (item: T) => string,
  ): CursorPage<T> {
    const after = this.cursorAfter(request, version, query);
    const position = after === null ? -1 : items.findIndex((item) => id(item) === after);
    if (after !== null && position < 0)
      throw new ApplicationError(409, 'PAGE_EXPIRED', 'Atualize a lista para continuar.');
    const start = position + 1;
    const selected = items.slice(start, start + request.limit);
    const hasMore = start + selected.length < items.length;
    const continuation = hasMore ? id(selected[selected.length - 1]) : null;
    return this.pageResult(selected, items.length, continuation, version, query);
  }

  private pageResult<T>(
    items: readonly T[],
    matchedTotal: number,
    after: string | null,
    version: WorkspaceVersion,
    query: string,
  ): CursorPage<T> {
    return {
      items,
      matchedTotal,
      epoch: version.epoch,
      revision: version.revision,
      nextCursor:
        after !== null
          ? Buffer.from(
              JSON.stringify({
                epoch: version.epoch,
                revision: version.revision,
                query,
                after,
              }),
            ).toString('base64url')
          : null,
    };
  }
}
