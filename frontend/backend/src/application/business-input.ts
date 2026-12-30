import { ApplicationError } from './error';

/** Limites comuns às ações HTTP e às entradas administrativas. */
export function validateBusinessInput(
  value: unknown,
  key = '',
  depth = 0,
  allowEmptyName = false,
): void {
  if (depth > 30)
    throw new ApplicationError(400, 'INVALID_INPUT', 'O conteúdo informado é profundo demais.');
  if (typeof value === 'string') {
    const limit =
      key === 'name'
        ? 200
        : key === 'title'
          ? 120
          : ['text', 'description', 'observations'].includes(key)
            ? 5000
            : 20_000;
    if (value.length > limit)
      throw new ApplicationError(
        400,
        'INVALID_INPUT',
        `O campo ${key || 'texto'} excede o limite permitido.`,
      );
    if ((key === 'title' || (key === 'name' && !allowEmptyName)) && !value.trim())
      throw new ApplicationError(400, 'INVALID_INPUT', 'Informe o nome ou título.');
    if (['occurredAt', 'createdAt'].includes(key) && !Number.isFinite(Date.parse(value)))
      throw new ApplicationError(400, 'INVALID_DATE', 'Informe uma data válida.');
  } else if (Array.isArray(value)) {
    if (value.length > 10_000)
      throw new ApplicationError(413, 'TOO_MANY_ITEMS', 'Divida esta operação em lotes menores.');
    value.forEach((item) => validateBusinessInput(item, key, depth + 1, allowEmptyName));
  } else if (value && typeof value === 'object')
    for (const [field, item] of Object.entries(value))
      validateBusinessInput(item, field, depth + 1, allowEmptyName);
}
