import type { DatabaseQuery, DatabaseReader } from '../ports/document-database';
import { recordId, type StateRecord } from './state-records';

export type WorkspaceScope = (records: WorkspaceRecords) => Promise<void>;
type Filters = NonNullable<DatabaseQuery['filters']>;
type FindOptions = Pick<DatabaseQuery, 'order' | 'limit' | 'select'>;
const pageSize = 200;

/** Lê registros existentes sem materializar outras partes do workspace. */
export class WorkspaceRecords {
  readonly records = new Map<string, StateRecord>();
  private readonly lookups = new Map<string, Promise<StateRecord | null>>();
  private readonly queries = new Map<string, Promise<readonly StateRecord[]>>();

  constructor(private readonly reader: DatabaseReader) {}

  async one<T = unknown>(group: string, key: string): Promise<T | null> {
    const id = recordId(group, key);
    const existing = this.records.get(id);
    if (existing) return existing.empty ? null : (existing.value as T);
    let query = this.lookups.get(id);
    if (!query) {
      query = this.reader.get<StateRecord>('crmRecords', id);
      this.lookups.set(id, query);
    }
    const record = await query;
    if (record) this.records.set(id, record);
    return record && !record.empty ? (record.value as T) : null;
  }

  async many<T = unknown>(
    group: string,
    keys: readonly string[],
    fields?: readonly string[],
  ): Promise<readonly T[]> {
    const unique = [...new Set(keys)];
    if (!this.reader.getMany) {
      const values = await Promise.all(unique.map((key) => this.one<T>(group, key)));
      return values.filter((value) => value !== null);
    }
    const ids = unique.map((key) => recordId(group, key));
    const missing = ids.filter((id) => !this.records.has(id));
    if (missing.length) {
      const rows = await this.reader.getMany<StateRecord>(
        'crmRecords',
        missing,
        fields && ['group', 'key', 'position', 'empty', ...fields.map((field) => `value.${field}`)],
      );
      for (const { id, value } of rows) this.records.set(id, value);
    }
    return ids.flatMap((id) => {
      const record = this.records.get(id);
      return record && !record.empty ? [record.value as T] : [];
    });
  }

  async group<T = unknown>(group: string, filters: Filters = []): Promise<readonly T[]> {
    const records = await this.find([
      { field: 'group', operator: 'equals', value: group },
      ...filters,
    ]);
    return records
      .filter((record) => !record.empty)
      .sort((a, b) => a.position - b.position)
      .map((record) => record.value as T);
  }

  async groups(...groups: readonly string[]): Promise<void> {
    await Promise.all(groups.map((group) => this.group(group)));
  }

  find(filters: Filters, options: FindOptions = {}): Promise<readonly StateRecord[]> {
    const key = JSON.stringify([filters, options]);
    let query = this.queries.get(key);
    if (!query) {
      query = this.readPages(filters, options);
      this.queries.set(key, query);
    }
    return query;
  }

  private async readPages(filters: Filters, options: FindOptions): Promise<readonly StateRecord[]> {
    if (options.limit !== undefined) {
      const rows = await this.reader.find<StateRecord>('crmRecords', { ...options, filters });
      for (const { id, value } of rows) this.records.set(id, value);
      return rows.map(({ value }) => value);
    }
    const result: StateRecord[] = [];
    const order: NonNullable<DatabaseQuery['order']> = options.order ?? {
      field: '__name__',
      direction: 'ascending',
    };
    let startAfterId: string | undefined;
    let startAfterValue: string | number | undefined;
    for (;;) {
      const rows = await this.reader.find<StateRecord>('crmRecords', {
        filters,
        order,
        select: options.select,
        limit: pageSize,
        startAfterId,
        startAfterValue,
      });
      for (const { id, value } of rows) {
        this.records.set(id, value);
        result.push(value);
      }
      if (rows.length < pageSize) return result;
      const last = rows.at(-1)!;
      startAfterId = last.id;
      if (order.field !== '__name__') {
        const value = order.field
          .split('.')
          .reduce<unknown>(
            (cursor, key) =>
              typeof cursor === 'object' && cursor !== null
                ? (Reflect.get(cursor, key) as unknown)
                : undefined,
            last.value,
          );
        if (typeof value !== 'number' && typeof value !== 'string')
          throw new Error('O campo de ordenação não pode ser usado como cursor.');
        startAfterValue = value;
      }
    }
  }
}
