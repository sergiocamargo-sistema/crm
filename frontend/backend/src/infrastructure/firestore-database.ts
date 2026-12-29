import { performanceProjections, PERFORMANCE_FIELDS } from '../application/performance-projections';
import {
  getFirestore,
  FieldPath,
  Timestamp,
  type Firestore,
  type Query,
  type Transaction,
} from 'firebase-admin/firestore';
import { requestCreatedAtMs, requestCreatedAtMsField } from '../application/request-page-order';
import type {
  DatabaseCountQuery,
  DatabaseDocument,
  DatabaseQuery,
  DatabaseReader,
  DatabaseTransaction,
  DocumentDatabase,
} from '../ports/document-database';

const operators = {
  equals: '==',
  'greater-than': '>',
  'at-most': '<=',
  'array-contains': 'array-contains',
  in: 'in',
} as const;
const ttlCollections = new Set(['crmRateLimits', 'crmSecurityAudit', 'crmAccessHistory', 'crmMessagingResults']);

/** Datas de expiração nativas ficam restritas ao adaptador; o domínio usa ISO portátil. */
export function encodeDocument(collection: string, value: unknown): Record<string, unknown> {
  const data = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  if (collection === 'crmRecords') Object.assign(data, performanceProjections(data));
  if (ttlCollections.has(collection) && typeof data['expiresAt'] === 'string')
    data['expiresAt'] = Timestamp.fromDate(new Date(data['expiresAt']));
  if (collection === 'crmRecords') {
    delete data[requestCreatedAtMsField];
    const timestamp = requestCreatedAtMs(data);
    if (timestamp !== undefined) data[requestCreatedAtMsField] = timestamp;
  }
  return data;
}
export function decodeDocument<T>(collection: string, value: Record<string, unknown>): T {
  if (collection === 'crmRecords') {
    delete value[requestCreatedAtMsField];
    for (const field of PERFORMANCE_FIELDS) delete value[field];
  }
  if (ttlCollections.has(collection) && value['expiresAt'] instanceof Timestamp)
    return { ...value, expiresAt: value['expiresAt'].toDate().toISOString() } as T;
  return value as T;
}

/** A implementação do contrato de banco; nenhuma regra de negócio vive aqui. */
export class FirestoreDatabase implements DocumentDatabase {
  constructor(private readonly database: Firestore = getFirestore()) {}

  async get<T>(collection: string, id: string): Promise<T | null> {
    const snapshot = await this.database.collection(collection).doc(id).get();
    return snapshot.exists ? decodeDocument<T>(collection, snapshot.data()!) : null;
  }

  async find<T>(
    collection: string,
    options: DatabaseQuery = {},
  ): Promise<readonly DatabaseDocument<T>[]> {
    const snapshot = await this.query(collection, options).get();
    return snapshot.docs.map((document) => ({
      id: document.id,
      value: decodeDocument<T>(collection, document.data()),
    }));
  }

  async count(collection: string, options: DatabaseCountQuery = {}): Promise<number> {
    const snapshot = await this.countQuery(collection, options).get();
    return snapshot.data().count;
  }

  async atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T> {
    return this.database.runTransaction(async (transaction) => {
      // Escritas são adiadas: Firestore exige que todas as leituras precedam as escritas.
      const pending = new Map<
        string,
        { collection: string; id: string; value: unknown; deleted: boolean }
      >();
      const context: DatabaseTransaction = {
        get: async <V>(collection: string, id: string): Promise<V | null> => {
          const key = `${collection}/${id}`;
          const staged = pending.get(key);
          if (staged) return staged.deleted ? null : (staged.value as V);
          const snapshot = await transaction.get(this.database.collection(collection).doc(id));
          return snapshot.exists ? decodeDocument<V>(collection, snapshot.data()!) : null;
        },
        find: async <V>(
          collection: string,
          options: DatabaseQuery = {},
        ): Promise<readonly DatabaseDocument<V>[]> => {
          if ([...pending.values()].some((entry) => entry.collection === collection)) {
            throw new Error('As consultas de coleção devem acontecer antes de suas alterações.');
          }
          const snapshot = await transaction.get(this.query(collection, options));
          return snapshot.docs.map((document) => ({
            id: document.id,
            value: decodeDocument<V>(collection, document.data()),
          }));
        },
        put: (collection, id, value): void => {
          pending.set(`${collection}/${id}`, { collection, id, value, deleted: false });
        },
        remove: (collection, id): void => {
          pending.set(`${collection}/${id}`, { collection, id, value: null, deleted: true });
        },
      };
      const result = await action(context);
      if (pending.size > 450)
        throw new Error('Esta operação excede o limite de alterações por transação.');
      for (const entry of pending.values()) this.write(transaction, entry);
      return result;
    });
  }

  async readSnapshot<T>(action: (reader: DatabaseReader) => Promise<T>): Promise<T> {
    return this.database.runTransaction(
      async (transaction) =>
        action({
          get: async <V>(collection: string, id: string): Promise<V | null> => {
            const snapshot = await transaction.get(this.database.collection(collection).doc(id));
            return snapshot.exists ? decodeDocument<V>(collection, snapshot.data()!) : null;
          },
          getMany: async <V>(
            collection: string,
            ids: readonly string[],
            select?: readonly string[],
          ) => {
            if (!ids.length) return [];
            const references = ids.map((id) => this.database.collection(collection).doc(id));
            const snapshots = select
              ? await transaction.getAll(...references, { fieldMask: [...select] })
              : await transaction.getAll(...references);
            return snapshots.flatMap((document) =>
              document.exists
                ? [{ id: document.id, value: decodeDocument<V>(collection, document.data()!) }]
                : [],
            );
          },
          find: async <V>(
            collection: string,
            options: DatabaseQuery = {},
          ): Promise<readonly DatabaseDocument<V>[]> => {
            const snapshot = await transaction.get(this.query(collection, options));
            return snapshot.docs.map((document) => ({
              id: document.id,
              value: decodeDocument<V>(collection, document.data()),
            }));
          },
          count: async (collection: string, options: DatabaseCountQuery = {}) => {
            const snapshot = await transaction.get(this.countQuery(collection, options));
            return snapshot.data().count;
          },
        }),
      { readOnly: true },
    );
  }

  private countQuery(collection: string, { filters, order, secondaryOrder }: DatabaseCountQuery) {
    return this.query(collection, { filters, order, secondaryOrder }).count();
  }

  private query(collection: string, options: DatabaseQuery): Query {
    let query: Query = this.database.collection(collection);
    for (const filter of options.filters ?? [])
      query = query.where(
        filter.field === '__name__' ? FieldPath.documentId() : filter.field,
        operators[filter.operator],
        ttlCollections.has(collection) &&
          filter.field === 'expiresAt' &&
          typeof filter.value === 'string'
          ? Timestamp.fromDate(new Date(filter.value))
          : filter.value,
      );
    const { order, secondaryOrder } = options;
    if (order)
      query = query.orderBy(
        order.field === '__name__' ? FieldPath.documentId() : order.field,
        order.direction === 'ascending' ? 'asc' : 'desc',
      );
    if (secondaryOrder) {
      if (
        !order ||
        order.field === '__name__' ||
        secondaryOrder.field === '__name__' ||
        order.field === secondaryOrder.field
      )
        throw new Error('A ordenação secundária exige dois campos diferentes, além do ID.');
      query = query.orderBy(
        secondaryOrder.field,
        secondaryOrder.direction === 'ascending' ? 'asc' : 'desc',
      );
    }
    if (options.startAfterId !== undefined) {
      if (!order) throw new Error('A continuação exige ordenação.');
      if (order.field === '__name__') query = query.startAfter(options.startAfterId);
      else {
        if (options.startAfterValue === undefined)
          throw new Error('A continuação exige o valor do campo usado na ordenação.');
        const values = [options.startAfterValue];
        if (secondaryOrder) {
          if (options.startAfterSecondaryValue === undefined)
            throw new Error('A continuação exige o valor do campo de ordenação secundária.');
          values.push(options.startAfterSecondaryValue);
        }
        const direction = (secondaryOrder ?? order).direction === 'ascending' ? 'asc' : 'desc';
        query = query
          .orderBy(FieldPath.documentId(), direction)
          .startAfter(...values, options.startAfterId);
      }
    }
    if (options.endBeforeId !== undefined) {
      if (options.order?.field !== '__name__') throw new Error('O limite exige ordenação por ID.');
      query = query.endBefore(options.endBeforeId);
    }
    if (options.select) query = query.select(...options.select);
    if (options.limit !== undefined) query = query.limit(options.limit);
    return query;
  }

  private write(
    transaction: Transaction,
    entry: { collection: string; id: string; value: unknown; deleted: boolean },
  ): void {
    const reference = this.database.collection(entry.collection).doc(entry.id);
    if (entry.deleted) transaction.delete(reference);
    else transaction.set(reference, encodeDocument(entry.collection, entry.value));
  }
}
