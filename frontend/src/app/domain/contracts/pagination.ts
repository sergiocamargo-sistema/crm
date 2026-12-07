export interface PageRequest {
  readonly cursor: string | null;
  readonly limit: number;
}

export interface PageState {
  readonly nextCursor: string | null;
  readonly matchedTotal: number;
  readonly epoch: string;
  readonly revision: number;
}

export interface CursorPage<T> extends PageState {
  readonly items: readonly T[];
}

export function idBatches(ids: readonly string[]): readonly (readonly string[])[] {
  const batches: string[][] = [];
  for (let offset = 0; offset < ids.length; offset += 200)
    batches.push(ids.slice(offset, offset + 200));
  return batches;
}
