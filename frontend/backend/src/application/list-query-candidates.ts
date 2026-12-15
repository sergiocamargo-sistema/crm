import type { DatabaseQuery, DatabaseReader } from '../ports/document-database';
import { recordId, type StateRecord } from './state-records';
import type { CitizenListQuery } from '../../../src/app/features/citizens/models/citizen-list';
import { AGE_RANGES } from '../../../src/app/features/citizens/models/citizen-list';
import type { RequestListQuery } from '../../../src/app/features/requests/models/request-list';
import type { Department } from '../../../src/app/features/requests/models/request-detail';
import { departmentScopeIds } from '../../../src/app/features/requests/models/department-options';
import { currentCitizenCalendarDate } from '../../../src/app/features/citizens/models/citizen-birth-filters';
import {
  LIST_VERSION,
  LIST_KIND,
  LIST_KEYS,
  LIST_OVERFLOW,
  LIST_DAY,
  LIST_MONTH,
  LIST_YEAR,
  LIST_RATING,
  listQueryKeys,
  type ListQueryKind,
} from './list-query-projections';

type Filters = NonNullable<DatabaseQuery['filters']>;
type Scalar = string | number | boolean | null;
const eq = (field: string, value: Scalar): Filters[number] => ({
  field,
  operator: 'equals',
  value,
});
const chunks = <T>(items: readonly T[], size = 25): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
const keys = (rows: readonly StateRecord[]): string[] => [
  ...new Set(rows.filter((row) => !row.empty).map((row) => row.key)),
];

/** Candidatos são um superset: os filtros completos continuam no domínio. */
export class ListQueryCandidates {
  private covered: Promise<boolean> | undefined;
  constructor(private readonly reader: DatabaseReader) {}

  async countGroup(group: string): Promise<number> {
    if (!this.reader.count)
      return (await this.scan([eq('group', group)])).filter((row) => !row.empty).length;
    const [total, sentinel] = await Promise.all([
      this.reader.count('crmRecords', { filters: [eq('group', group)] }),
      this.reader.get<StateRecord>('crmRecords', recordId(group, '@empty')),
    ]);
    return Math.max(0, total - (sentinel?.empty ? 1 : 0));
  }

  private coverage(): Promise<boolean> {
    return (this.covered ??= this.reader.count
      ? Promise.all([
          this.reader.count('crmRecords'),
          this.reader.count('crmRecords', { filters: [eq(LIST_VERSION, 1)] }),
        ]).then(([total, indexed]) => total === indexed)
      : Promise.resolve(false));
  }

  private async scan(
    filters: Filters,
    select: readonly string[] = ['group', 'key', 'empty'],
    order: DatabaseQuery['order'] = { field: '__name__', direction: 'ascending' },
  ): Promise<StateRecord[]> {
    const result: StateRecord[] = [];
    let startAfterId: string | undefined;
    let startAfterValue: string | number | undefined;
    for (;;) {
      const rows = await this.reader.find<StateRecord>('crmRecords', {
        filters,
        select,
        order,
        limit: 200,
        startAfterId,
        startAfterValue,
      });
      result.push(...rows.map((row) => row.value));
      if (rows.length < 200) return result;
      const last = rows.at(-1)!;
      startAfterId = last.id;
      if (order && order.field !== '__name__') {
        // Campos derivados são retirados pelo codec de leitura. O cursor usa a última
        // chave do lote apenas para ordens sobre value; nascimento usa intervalos de anos.
        const value = order.field
          .split('.')
          .reduce<unknown>(
            (value, key) =>
              value && typeof value === 'object' ? Reflect.get(value, key) : undefined,
            last.value,
          );
        if (typeof value !== 'number' && typeof value !== 'string')
          throw new Error('Cursor de candidatos indisponível.');
        startAfterValue = value;
      }
    }
  }

  private async union(queries: readonly (() => Promise<StateRecord[]>)[]): Promise<StateRecord[]> {
    const result = new Map<string, StateRecord>();
    for (const batch of chunks(queries, 8)) {
      const rows = await Promise.all(batch.map((query) => query()));
      for (const row of rows.flat()) if (!row.empty) result.set(recordId(row.group, row.key), row);
    }
    return [...result.values()];
  }

  private byValues(
    group: string,
    field: string,
    values: readonly Scalar[],
    select?: readonly string[],
  ): Promise<StateRecord[]> {
    return this.union(
      chunks([...new Set(values)]).map(
        (values) => () =>
          this.scan([eq('group', group), { field, operator: 'in', value: values }], select),
      ),
    );
  }

  private text(kinds: readonly ListQueryKind[], query: string): Promise<StateRecord[]> {
    return this.union(
      kinds.flatMap((kind) => [
        ...listQueryKeys(query).map(
          (key) => () =>
            this.scan([
              eq(LIST_KIND, kind),
              eq(LIST_VERSION, 1),
              { field: LIST_KEYS, operator: 'array-contains' as const, value: key },
            ]),
        ),
        () => this.scan([eq(LIST_KIND, kind), eq(LIST_VERSION, 1), eq(LIST_OVERFLOW, true)]),
      ]),
    );
  }

  private async departmentRequests(ids: readonly string[]): Promise<string[]> {
    return keys(await this.byValues('crm.requestExtras', 'value.departmentId', ids));
  }

  private async owners(
    requestIds?: readonly string[],
    statuses?: readonly string[],
  ): Promise<string[]> {
    let rows: readonly StateRecord[];
    if (requestIds) {
      rows = await this.union(
        chunks(requestIds).map(
          (ids) => () =>
            this.scan(
              [eq('group', 'crm.requests'), { field: 'key', operator: 'in', value: ids }],
              ['group', 'key', 'empty', 'value.citizenId'],
            ),
        ),
      );
    } else
      rows = await this.byValues('crm.requests', 'value.record.status', statuses ?? [], [
        'group',
        'key',
        'empty',
        'value.citizenId',
      ]);
    return [
      ...new Set(
        rows.flatMap((row) => {
          const id: unknown =
            row.value && typeof row.value === 'object' ? Reflect.get(row.value, 'citizenId') : null;
          return typeof id === 'string' ? [id] : [];
        }),
      ),
    ];
  }

  async citizens(
    query: CitizenListQuery,
    departments: readonly Department[],
  ): Promise<readonly string[] | undefined> {
    if (query.query.trim())
      return (await this.coverage())
        ? keys(await this.text(['citizen', 'citizen-edit'], query.query))
        : undefined;
    if (query.includedCategories.length) {
      const categories =
        query.categoryMatch === 'all'
          ? query.includedCategories.slice(0, 1)
          : query.includedCategories;
      if (categories.length > 64) return undefined;
      return keys(
        await this.union(
          categories.flatMap((category) =>
            ['crm.citizens', 'crm.profileEdits'].map(
              (group) => () =>
                this.scan([
                  eq('group', group),
                  { field: 'value.categories', operator: 'array-contains', value: category },
                ]),
            ),
          ),
        ),
      );
    }
    if (query.neighborhoods.length)
      return keys(await this.byValues('crm.citizens', 'value.neighborhood', query.neighborhoods));
    if (query.includedDepartmentIds.length) {
      const ids = [...departmentScopeIds(departments, query.includedDepartmentIds)];
      return this.owners(await this.departmentRequests(ids));
    }
    if (query.requestStatuses.length && !query.requestStatuses.includes('none'))
      return this.owners(undefined, query.requestStatuses);
    if (
      query.birthdayMonths.length ||
      query.birthdayDays.length ||
      query.cabinetRatings.length ||
      query.ageRanges.length
    ) {
      if (!(await this.coverage())) return undefined;
      if (query.birthdayMonths.length)
        return keys(
          await this.byValues('crm.citizens', LIST_MONTH, query.birthdayMonths.map(Number)),
        );
      if (query.birthdayDays.length)
        return keys(await this.byValues('crm.citizens', LIST_DAY, query.birthdayDays.map(Number)));
      if (query.cabinetRatings.length) {
        if (
          query.cabinetRatings.some((value) => !['unset', '1', '2', '3', '4', '5'].includes(value))
        )
          return undefined;
        const values = query.cabinetRatings.map((value) =>
          value === 'unset' ? value : Number(value),
        );
        return keys(
          await this.union(
            ['crm.citizens', 'crm.profileEdits'].map(
              (group) => () => this.byValues(group, LIST_RATING, values),
            ),
          ),
        );
      }
      // Anos são uma pré-seleção conservadora; idade exata e aniversário ficam no domínio.
      const year = Number(currentCitizenCalendarDate().slice(0, 4));
      const years = AGE_RANGES.filter((range) => query.ageRanges.includes(range.value)).flatMap(
        (range) => {
          const from = Number.isFinite(range.max) ? Math.max(0, year - range.max - 1) : 0;
          return Array.from(
            { length: Math.max(0, year - range.min - from + 1) },
            (_, index) => from + index,
          );
        },
      );
      // Uma faixa aberta de séculos não deve gerar dezenas de consultas.
      if (years.length > 150) return undefined;
      return keys(await this.byValues('crm.citizens', LIST_YEAR, years));
    }
    return undefined;
  }

  async requests(
    query: RequestListQuery,
    departments: readonly Department[],
  ): Promise<readonly string[] | undefined> {
    if (query.text.trim()) {
      if (!(await this.coverage())) return undefined;
      const matches = await this.text(
        ['request', 'request-extras', 'request-comment', 'citizen', 'department', 'task-label'],
        query.text,
      );
      const ids = new Set<string>();
      const citizens: string[] = [],
        departmentIds: string[] = [],
        labels: string[] = [];
      for (const row of matches) {
        if (row.group === 'crm.requests' || row.group === 'crm.requestExtras') ids.add(row.key);
        else if (row.group === 'crm.citizens') citizens.push(row.key);
        else if (row.group === 'crm.departments') departmentIds.push(row.key);
        else if (row.group === 'crm.taskLabels') labels.push(row.key);
        else if (/^crm\.requestExtras\.[^.]+\.comments$/u.test(row.group))
          ids.add(row.group.split('.')[2]);
      }
      if (labels.length > 64) return undefined;
      const related = await this.union([
        () => this.byValues('crm.requests', 'value.citizenId', citizens),
        ...labels.map(
          (id) => () =>
            this.scan([
              eq('group', 'crm.requests'),
              { field: 'value.record.labelIds', operator: 'array-contains', value: id },
            ]),
        ),
      ]);
      for (const id of keys(related)) ids.add(id);
      for (const id of await this.departmentRequests([
        ...departmentScopeIds(departments, departmentIds),
      ]))
        ids.add(id);
      return [...ids];
    }
    if (query.labelIds?.length) {
      if (query.labelIds.length > 64) return undefined;
      return keys(
        await this.union(
          query.labelIds.map(
            (id) => () =>
              this.scan([
                eq('group', 'crm.requests'),
                { field: 'value.record.labelIds', operator: 'array-contains', value: id },
              ]),
          ),
        ),
      );
    }
    if (query.includedDepartmentIds.length)
      return this.departmentRequests([
        ...departmentScopeIds(departments, query.includedDepartmentIds),
      ]);
    if (query.status)
      return keys(await this.byValues('crm.requests', 'value.record.status', [query.status]));
    const address = query.address;
    const postal = address?.postalCode.trim();
    if (postal && !postal.replace(/\D/gu, '')) return [];
    const term = [
      address?.street,
      address?.neighborhood,
      address?.city,
      address?.state,
      postal?.replace(/\D/gu, ''),
    ]
      .filter(Boolean)
      .join(' ');
    return term.trim() && (await this.coverage())
      ? keys(await this.text(['request'], term))
      : undefined;
  }
}
