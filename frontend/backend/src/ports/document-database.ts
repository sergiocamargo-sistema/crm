export interface DatabaseDocument<T = unknown> {
  readonly id: string;
  readonly value: T;
}

export interface DatabaseOrder {
  readonly field: string;
  readonly direction: 'ascending' | 'descending';
}

export interface DatabaseQuery {
  readonly filters?: readonly {
    readonly field: string;
    readonly operator: 'equals' | 'greater-than' | 'at-most' | 'array-contains' | 'in';
    readonly value:
      string | number | boolean | null | readonly (string | number | boolean | null)[];
  }[];
  readonly order?: DatabaseOrder;
  /** Optional second sort field before the document ID tie-breaker. */
  readonly secondaryOrder?: DatabaseOrder;
  /** Document ID breaks ties when ordering by another field. */
  readonly startAfterId?: string;
  readonly startAfterValue?: string | number;
  readonly startAfterSecondaryValue?: string | number;
  /** Exclusive upper cursor for queries ordered by document ID. */
  readonly endBeforeId?: string;
  /** Field paths to return; omitted fields are not loaded by the adapter. */
  readonly select?: readonly string[];
  readonly limit?: number;
}

export type DatabaseCountQuery = Pick<DatabaseQuery, 'filters' | 'order' | 'secondaryOrder'>;

export interface DatabaseReader {
  get<T>(collection: string, id: string): Promise<T | null>;
  getMany?<T>(
    collection: string,
    ids: readonly string[],
    select?: readonly string[],
  ): Promise<readonly DatabaseDocument<T>[]>;
  find<T>(collection: string, query?: DatabaseQuery): Promise<readonly DatabaseDocument<T>[]>;
  count?(collection: string, query?: DatabaseCountQuery): Promise<number>;
}

export interface DatabaseTransaction extends DatabaseReader {
  put<T>(collection: string, id: string, value: T): void;
  remove(collection: string, id: string): void;
}

/** Nenhum contrato fora do adaptador conhece SDK, snapshots ou timestamps do banco. */
export interface DocumentDatabase extends DatabaseReader {
  atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T>;
  /** A consistent, read-only view. Optional for compatibility with database wrappers. */
  readSnapshot?<T>(action: (reader: DatabaseReader) => Promise<T>): Promise<T>;
}
