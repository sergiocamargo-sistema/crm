import { performanceProjections, PERFORMANCE_FIELDS } from '../application/performance-projections';
import { requestCreatedAtMs, requestCreatedAtMsField } from '../application/request-page-order';
import type {
  DatabaseCountQuery,
  DatabaseDocument,
  DatabaseQuery,
  DatabaseReader,
  DatabaseTransaction,
  DocumentDatabase,
} from '../ports/document-database';

function decodeDocument<T>(collection: string, value: T): T {
  if (collection === 'crmRecords' && value !== null && typeof value === 'object') {
    Reflect.deleteProperty(value, requestCreatedAtMsField);
    for (const field of PERFORMANCE_FIELDS) Reflect.deleteProperty(value, field);
  }
  return value;
}

/** Adaptador alternativo para desenvolvimento, sem semântica específica de Firestore. */
export class MemoryDatabase implements DocumentDatabase {
  private records = new Map<string, Map<string, unknown>>();
  private pending: Promise<unknown> = Promise.resolve();

  async get<T>(collection: string, id: string): Promise<T | null> {
    const value = this.records.get(collection)?.get(id);
    return value === undefined ? null : decodeDocument(collection, structuredClone(value) as T);
  }

  async find<T>(
    collection: string,
    options: DatabaseQuery = {},
  ): Promise<readonly DatabaseDocument<T>[]> {
    let rows = [...(this.records.get(collection) ?? new Map()).entries()].map(([id, value]) => ({
      id,
      value: value as T,
    }));
    const field = (value: unknown, path: string): unknown =>
      path
        .split('.')
        .reduce<unknown>(
          (node, key) =>
            typeof node === 'object' && node !== null
              ? (Reflect.get(node, key) as unknown)
              : undefined,
          value,
        );
    for (const filter of options.filters ?? [])
      rows = rows.filter(({ id, value }) => {
        const actual = filter.field === '__name__' ? id : field(value, filter.field);
        if (filter.operator === 'in')
          return (
            Array.isArray(filter.value) &&
            filter.value.includes(actual as string | number | boolean | null)
          );
        if (filter.operator === 'equals') return actual === filter.value;
        if (filter.operator === 'array-contains')
          return Array.isArray(actual) && actual.includes(filter.value);
        if (typeof actual === 'number' && typeof filter.value === 'number')
          return filter.operator === 'greater-than'
            ? actual > filter.value
            : actual <= filter.value;
        if (typeof actual === 'string' && typeof filter.value === 'string')
          return filter.operator === 'greater-than'
            ? actual > filter.value
            : actual <= filter.value;
        return false;
      });
    const secondaryOrder = options.secondaryOrder;
    if (
      secondaryOrder &&
      (!options.order ||
        options.order.field === '__name__' ||
        secondaryOrder.field === '__name__' ||
        options.order.field === secondaryOrder.field)
    )
      throw new Error('A ordenação secundária exige dois campos diferentes, além do ID.');
    if (options.order) {
      const order = options.order;
      const direction = order.direction === 'ascending' ? 1 : -1;
      const tieDirection = (secondaryOrder ?? order).direction === 'ascending' ? 1 : -1;
      const valueFor = (row: DatabaseDocument<T>) =>
        order.field === '__name__' ? row.id : field(row.value, order.field);
      const secondaryValueFor = (row: DatabaseDocument<T>) =>
        secondaryOrder ? field(row.value, secondaryOrder.field) : undefined;
      const compare = (a: unknown, b: unknown): number => {
        if (a === b) return 0;
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        const first = String(a);
        const second = String(b);
        return first === second ? 0 : first < second ? -1 : 1;
      };
      const comparePosition = (
        row: DatabaseDocument<T>,
        value: unknown,
        secondaryValue: unknown,
        id: string,
      ) =>
        direction * compare(valueFor(row), value) ||
        tieDirection * (compare(secondaryValueFor(row), secondaryValue) || compare(row.id, id));
      rows = rows.filter(
        (row) =>
          valueFor(row) !== undefined && (!secondaryOrder || secondaryValueFor(row) !== undefined),
      );
      rows.sort((a, b) => comparePosition(a, valueFor(b), secondaryValueFor(b), b.id));
      if (options.startAfterId !== undefined) {
        const cursorId = options.startAfterId;
        const cursorValue = order.field === '__name__' ? cursorId : options.startAfterValue;
        if (cursorValue === undefined)
          throw new Error('A continuação exige o valor do campo usado na ordenação.');
        const secondaryCursorValue = secondaryOrder ? options.startAfterSecondaryValue : undefined;
        if (secondaryOrder && secondaryCursorValue === undefined)
          throw new Error('A continuação exige o valor do campo de ordenação secundária.');
        rows = rows.filter(
          (row) => comparePosition(row, cursorValue, secondaryCursorValue, cursorId) > 0,
        );
      }
      if (options.endBeforeId !== undefined) {
        if (order.field !== '__name__') throw new Error('O limite exige ordenação por ID.');
        const end = options.endBeforeId;
        rows = rows.filter(({ id }) => direction * compare(id, end) < 0);
      }
    } else if (options.startAfterId !== undefined || options.endBeforeId !== undefined) {
      throw new Error('A continuação exige ordenação.');
    }
    if (options.limit !== undefined) rows = rows.slice(0, options.limit);
    return rows.map(({ id, value }) => {
      if (!options.select) return { id, value: decodeDocument(collection, structuredClone(value)) };
      const selected: Record<string, unknown> = {};
      for (const path of options.select) {
        const entry = field(value, path);
        if (entry === undefined) continue;
        const keys = path.split('.');
        let target = selected;
        for (const key of keys.slice(0, -1)) {
          target[key] ??= {};
          target = target[key] as Record<string, unknown>;
        }
        target[keys.at(-1)!] = structuredClone(entry);
      }
      return { id, value: decodeDocument(collection, selected as T) };
    });
  }

  async count(
    collection: string,
    { filters, order, secondaryOrder }: DatabaseCountQuery = {},
  ): Promise<number> {
    return (await this.find(collection, { filters, order, secondaryOrder, select: [] })).length;
  }

  async readSnapshot<T>(action: (reader: DatabaseReader) => Promise<T>): Promise<T> {
    // Commits replace the map rather than mutate it; capturing it fixes this read view.
    const snapshot = new MemoryDatabase();
    snapshot.records = this.records;
    return action({
      get: snapshot.get.bind(snapshot),
      find: snapshot.find.bind(snapshot),
      count: snapshot.count.bind(snapshot),
    });
  }

  atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T> {
    const run = this.pending.then(async () => {
      const draft = new MemoryDatabase();
      draft.records = structuredClone(this.records);
      const transaction: DatabaseTransaction = {
        get: draft.get.bind(draft),
        find: draft.find.bind(draft),
        put: (collection, id, value): void => {
          if (!draft.records.has(collection)) draft.records.set(collection, new Map());
          const document = decodeDocument(collection, structuredClone(value));
          if (collection === 'crmRecords' && document !== null && typeof document === 'object') {
            Object.assign(document, performanceProjections(document as Record<string, unknown>));
            const timestamp = requestCreatedAtMs(document);
            if (timestamp !== undefined) Reflect.set(document, requestCreatedAtMsField, timestamp);
          }
          draft.records.get(collection)!.set(id, document);
        },
        remove: (collection, id): void => {
          draft.records.get(collection)?.delete(id);
        },
      };
      const result = await action(transaction);
      this.records = draft.records;
      return result;
    });
    this.pending = run.catch(() => undefined);
    return run;
  }
}
