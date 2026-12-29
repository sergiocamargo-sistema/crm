/** A prévia e a preparação da fila usam a mesma substituição de campos. */
export function renderCommunication(text: string, name: string): string | null {
  if (/\{\{|\}\}/u.test(text.replace(/\{\{(?:nome|primeiroNome)\}\}/gu, ''))) return null;
  return text
    .replace(/\{\{nome\}\}/gu, name)
    .replace(/\{\{primeiroNome\}\}/gu, name.trim().split(/\s+/u)[0] || '');
}
