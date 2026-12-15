/** Normaliza somente links web; não aceita credenciais ou protocolos executáveis. */
export function citizenSocialUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return '';
  if (text.length > 2048 || /\s/u.test(text)) return null;
  if (/^[a-z][a-z\d+.-]*:/iu.test(text) && !/^https?:\/\//iu.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//iu.test(text) ? text : `https://${text}`);
    return ['http:', 'https:'].includes(url.protocol) &&
      url.hostname.includes('.') &&
      !url.username &&
      !url.password &&
      url.href.length <= 2048
      ? url.href
      : null;
  } catch {
    return null;
  }
}
