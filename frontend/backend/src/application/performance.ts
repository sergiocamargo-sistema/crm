import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseReader } from '../ports/document-database';

export interface RequestPerformance {
  traceId: string;
  operation: string;
  durationMs: number;
  queries: number;
  returnedDocuments: number;
  phases: Record<string, number>;
}
const context = new AsyncLocalStorage<RequestPerformance>();

export function describePerformance(traceId: string, operation: string): void {
  const entry = context.getStore();
  if (entry) Object.assign(entry, { traceId, operation });
}

export async function measureRequest<T>(
  action: () => Promise<T>,
  report?: (entry: RequestPerformance) => void,
): Promise<T> {
  if (!report || Math.random() >= 0.1) return action();
  const entry: RequestPerformance = {
    traceId: '',
    operation: 'http',
    durationMs: 0,
    queries: 0,
    returnedDocuments: 0,
    phases: {},
  };
  const started = performance.now();
  return context.run(entry, async () => {
    try {
      return await action();
    } finally {
      entry.durationMs = Math.round(performance.now() - started);
      try {
        report(entry);
      } catch {
        /* Diagnóstico não interfere na resposta. */
      }
    }
  });
}

export async function measurePhase<T>(name: string, action: () => Promise<T>): Promise<T> {
  const entry = context.getStore();
  if (!entry) return action();
  const started = performance.now();
  try {
    return await action();
  } finally {
    entry.phases[name] = (entry.phases[name] ?? 0) + performance.now() - started;
  }
}

/** Inclui leituras feitas pelos readers de snapshots e transações. */
export function instrumentDatabase<T extends DatabaseReader>(database: T): T {
  return new Proxy(database, {
    get(target, key) {
      const method: unknown = Reflect.get(target, key);
      if (typeof method !== 'function') return method;
      const invoke = method.bind(target) as (...args: unknown[]) => Promise<unknown>;
      if (key === 'atomic' || key === 'readSnapshot') {
        return (action: (reader: DatabaseReader) => Promise<unknown>) =>
          invoke((reader: DatabaseReader) => action(instrumentDatabase(reader)));
      }
      if (!['get', 'getMany', 'find', 'count'].includes(String(key))) return method.bind(target);
      return async (...args: unknown[]) => {
        const entry = context.getStore();
        if (entry) entry.queries++;
        return measurePhase('database', async () => {
          const result = await invoke(...args);
          if (entry && key !== 'count')
            entry.returnedDocuments += Array.isArray(result) ? result.length : result ? 1 : 0;
          return result;
        });
      };
    },
  });
}
