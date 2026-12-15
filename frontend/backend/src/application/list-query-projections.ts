import { createHash } from 'node:crypto';
import { formatPostalAddress } from '../../../src/app/domain/postal-address';
import type { PostalAddress } from '../../../src/app/domain/contracts/postal-address';

export const LIST_VERSION = 'listQueryVersion';
export const LIST_KIND = 'listQueryKind';
export const LIST_KEYS = 'listQueryKeys';
export const LIST_OVERFLOW = 'listQueryOverflow';
export const LIST_DAY = 'listBirthDay';
export const LIST_MONTH = 'listBirthMonth';
export const LIST_YEAR = 'listBirthYear';
export const LIST_RATING = 'listCabinetRating';
export const LIST_QUERY_FIELDS = [
  LIST_VERSION,
  LIST_KIND,
  LIST_KEYS,
  LIST_OVERFLOW,
  LIST_DAY,
  LIST_MONTH,
  LIST_YEAR,
  LIST_RATING,
] as const;
export type ListQueryKind =
  | 'citizen'
  | 'citizen-edit'
  | 'request'
  | 'request-extras'
  | 'request-comment'
  | 'department'
  | 'task-label'
  | 'other';
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const string = (value: unknown): string => (typeof value === 'string' ? value : '');
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
export const normalizeListSearch = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
export const listSearchKey = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 24);
export function listQueryKeys(query: string): readonly string[] {
  const normalized = normalizeListSearch(query.trim());
  const longest = normalized.split(/\s+/u).sort((a, b) => b.length - a.length)[0] ?? '';
  const terms = [longest.slice(0, 3)];
  if (/^[\d\s()+.-]+$/u.test(normalized)) terms.push(normalized.replace(/\D/gu, '').slice(0, 3));
  return [...new Set(terms.filter(Boolean).map(listSearchKey))];
}

/** Índices locais ao registro: nunca dependem de copiar dados de outro documento. */
export function listQueryProjections(record: Record<string, unknown>): Record<string, unknown> {
  const group = string(record['group']);
  const value = object(record['value']);
  let kind: ListQueryKind = 'other';
  let parts: string[] = [];
  let extra: Record<string, unknown> = {};
  if (group === 'crm.citizens') {
    kind = 'citizen';
    const phones = Array.isArray(value['phones'])
      ? value['phones'].map((phone) => string(object(phone)['number']))
      : [];
    parts = [
      string(value['name']),
      string(value['neighborhood']),
      string(value['cra']),
      string(value['observations']),
      ...strings(value['categories']),
      ...phones,
      ...phones.map((phone) => phone.replace(/\D/gu, '')),
    ];
    const birth = string(value['birthDate']);
    const valid =
      /^\d{4}-\d{2}-\d{2}$/u.test(birth) &&
      Number.isFinite(Date.parse(`${birth}T12:00:00Z`)) &&
      new Date(`${birth}T12:00:00Z`).toISOString().slice(0, 10) === birth;
    extra = {
      [LIST_DAY]: valid ? Number(birth.slice(8)) : null,
      [LIST_MONTH]: valid ? Number(birth.slice(5, 7)) : null,
      [LIST_YEAR]: valid ? Number(birth.slice(0, 4)) : null,
    };
  } else if (group === 'crm.profileEdits') {
    kind = 'citizen-edit';
    parts = [string(value['observations']), ...strings(value['categories'])];
  } else if (group === 'crm.requests') {
    kind = 'request';
    const request = object(value['record']);
    const address = request['address'];
    parts = [
      string(request['protocol']),
      string(request['title']),
      string(request['description']),
      string(request['department']),
      formatPostalAddress(address as PostalAddress | undefined),
      string(object(address)['postalCode']).replace(/\D/gu, ''),
    ];
  } else if (group === 'crm.requestExtras') {
    kind = 'request-extras';
    parts = Array.isArray(value['comments'])
      ? value['comments'].map((comment) => string(object(comment)['text']))
      : [];
  } else if (/^crm\.requestExtras\.[^.]+\.comments$/u.test(group)) {
    kind = 'request-comment';
    parts = [string(value['text'])];
  } else if (group === 'crm.departments' || group === 'crm.taskLabels') {
    kind = group === 'crm.departments' ? 'department' : 'task-label';
    parts = [string(value['name']), ...(kind === 'department' ? [' › '] : [])];
  }
  if (kind === 'citizen' || kind === 'citizen-edit') {
    const rating = value['cabinetRating'];
    extra[LIST_RATING] =
      typeof rating === 'number' && [1, 2, 3, 4, 5].includes(rating) ? rating : 'unset';
  }
  const text = normalizeListSearch(parts.join(' '));
  const keys = new Set<string>();
  // Limitar também CPU de metadados inline antigos com comentários extensos.
  let overflow = text.length > 20_000;
  if (!overflow) {
    outer: for (let size = 1; size <= 3; size++)
      for (let index = 0; index + size <= text.length; index++) {
        keys.add(listSearchKey(text.slice(index, index + size)));
        if (keys.size > 4000) {
          overflow = true;
          break outer;
        }
      }
  }
  const original = Object.fromEntries(
    ['group', 'key', 'position', 'empty', 'value']
      .filter((field) => record[field] !== undefined)
      .map((field) => [field, record[field]]),
  );
  overflow ||= Buffer.byteLength(JSON.stringify(original)) + keys.size * 28 > 850_000;
  return {
    [LIST_VERSION]: 1,
    [LIST_KIND]: kind,
    [LIST_KEYS]: overflow ? [] : [...keys].sort(),
    [LIST_OVERFLOW]: overflow,
    ...extra,
  };
}
