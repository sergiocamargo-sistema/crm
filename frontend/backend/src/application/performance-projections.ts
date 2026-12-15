import { listQueryProjections, LIST_QUERY_FIELDS } from './list-query-projections';
import { createHash } from 'node:crypto';

export const SEARCH_VERSION = 'citizenSearchVersion';
export const SEARCH_KEYS = 'citizenSearchKeys';
export const SEARCH_OVERFLOW = 'citizenSearchOverflow';
export const TASK_VERSION = 'requestTaskIndexVersion';
export const HAS_TASKS = 'requestHasTasks';
export const PERFORMANCE_FIELDS = [
  ...LIST_QUERY_FIELDS,
  SEARCH_VERSION,
  SEARCH_KEYS,
  SEARCH_OVERFLOW,
  TASK_VERSION,
  HAS_TASKS,
] as const;

export function searchKey(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 24);
}
export function normalizedSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}
export function querySearchKeys(query: string): readonly string[] {
  const normalized = normalizedSearch(query.trim());
  const term = normalized.split(/\s+/u).sort((a, b) => b.length - a.length)[0] ?? '';
  const keys = [term.slice(0, 3)];
  const digits = normalized.replace(/\D/gu, '');
  if (/^[\d\s()+.-]+$/u.test(normalized) && digits.length >= 2) keys.push(digits.slice(0, 3));
  return [...new Set(keys.filter(Boolean).map(searchKey))];
}

/** Campos derivados fora de value; não substituem os dados de negócio. */
function basicPerformanceProjections(record: Record<string, unknown>): Record<string, unknown> {
  const value = record['value'];
  if (record['group'] === 'crm.requestExtras') {
    const tasks = value && typeof value === 'object' ? Reflect.get(value, 'tasks') : [];
    return {
      [TASK_VERSION]: 1,
      [HAS_TASKS]: record['empty'] !== true && (!Array.isArray(tasks) || tasks.length > 0),
    };
  }
  if (record['group'] !== 'crm.citizens') return {};
  if (!value || typeof value !== 'object')
    return { [SEARCH_VERSION]: 1, [SEARCH_KEYS]: [], [SEARCH_OVERFLOW]: false };
  const phones: unknown = Reflect.get(value, 'phones');
  const numbers = Array.isArray(phones)
    ? phones.flatMap((phone: unknown) => {
        const number: unknown =
          phone && typeof phone === 'object' ? Reflect.get(phone, 'number') : '';
        return typeof number === 'string' ? [number, number.replace(/\D/gu, '')] : [];
      })
    : [];
  const text = normalizedSearch(
    [Reflect.get(value, 'name'), Reflect.get(value, 'neighborhood'), ...numbers].join(' '),
  );
  const keys = new Set<string>();
  for (let size = 1; size <= 3; size++)
    for (let index = 0; index + size <= text.length; index++)
      keys.add(searchKey(text.slice(index, index + size)));
  const original = Object.fromEntries(
    Object.entries(record).filter(
      ([field]) => !(PERFORMANCE_FIELDS as readonly string[]).includes(field),
    ),
  );
  const overflow =
    keys.size > 4000 || Buffer.byteLength(JSON.stringify(original)) + keys.size * 28 > 850000;
  return {
    [SEARCH_VERSION]: 1,
    [SEARCH_KEYS]: overflow ? [] : [...keys].sort(),
    [SEARCH_OVERFLOW]: overflow,
  };
}

export function performanceProjections(record: Record<string, unknown>): Record<string, unknown> {
  return { ...basicPerformanceProjections(record), ...listQueryProjections(record) };
}
