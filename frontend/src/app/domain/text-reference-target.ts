import type { TextReference } from '../core/models/collaboration';

export interface TextReferenceTarget {
  readonly id: string;
  readonly kind: TextReference['kind'];
  readonly href: string;
}
export function textReferenceTarget(href: string): TextReferenceTarget | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  try {
    const url = new URL(href, 'https://crm.invalid');
    if (url.pathname === '/kanban') {
      const id = url.searchParams.get('tarefa') ?? '';
      return /^[\w-]{1,160}$/u.test(id)
        ? { id, kind: 'task', href: '/kanban?tarefa=' + encodeURIComponent(id) }
        : null;
    }
    const match = /^\/(municipes|solicitacoes|interacoes|conversas|agendamentos)\/([^/]+)$/u.exec(
      url.pathname,
    );
    if (!match) return null;
    const id = decodeURIComponent(match[2]);
    if (!/^[\w-]{1,160}$/u.test(id)) return null;
    const kinds = {
      municipes: 'citizen',
      solicitacoes: 'request',
      interacoes: 'interaction',
      conversas: 'conversation',
      agendamentos: 'appointment',
    } as const;
    return {
      id,
      kind: kinds[match[1] as keyof typeof kinds],
      href: '/' + match[1] + '/' + encodeURIComponent(id),
    };
  } catch {
    return null;
  }
}
