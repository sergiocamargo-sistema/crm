export const requestCreatedAtMsField = 'requestCreatedAtMs';

const requestId = /^request-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const portableDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/u;

/** Mantém a ordem cronológica e o desempate dos IDs gerados no domínio. */
export function requestCreatedAtMs(record: unknown): number | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const { group, key, empty, value } = record as Record<string, unknown>;
  if (
    group !== 'crm.requests' ||
    empty ||
    typeof key !== 'string' ||
    !requestId.test(key) ||
    !value ||
    typeof value !== 'object'
  )
    return undefined;
  const item = (value as { record?: { createdAt?: unknown; id?: unknown } }).record;
  if (item?.id !== key || typeof item.createdAt !== 'string' || !portableDate.test(item.createdAt))
    return undefined;
  const milliseconds = Date.parse(item.createdAt);
  return Number.isFinite(milliseconds) ? milliseconds : undefined;
}
