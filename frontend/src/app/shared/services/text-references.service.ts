import { textReferenceTarget } from '../../domain/text-reference-target';
import { QueryPageCache } from '../../core/backend/query-page-cache';
import { SessionContext } from '../../core/backend/session-context';
import { DataConnection } from '../../core/backend/data-connection';
import { computed, DOCUMENT, inject, Service, type Signal } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../../features/citizens/repositories/citizen-detail-repository';
import { TeamCollaborationService } from '../../core/services/team-collaboration.service';
import { RemoteReadStore } from '../../core/stores/read-store';
import type { RichTextPart, TextReference } from '../../core/models/collaboration';

interface QueuedReference {
  readonly href: string;
  readonly scope: string;
  readonly resolve: (value: TextReference | null) => void;
  readonly reject: (error: unknown) => void;
}

@Service()
export class TextReferencesService {
  private readonly cache = inject(QueryPageCache);
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly queue: QueuedReference[] = [];
  private flushing = false;

  private scope(): string {
    const profile = this.session.profile();
    return JSON.stringify([profile?.actor.id, profile?.access, this.connection.version()]);
  }

  private resolveLinks(hrefs: readonly string[]): Promise<readonly TextReference[]> {
    return Promise.all(
      hrefs.map((href) =>
        this.cache.read(
          ['resolveTextReferences', href],
          () =>
            new Promise<TextReference | null>((resolve, reject) => {
              this.queue.push({ href, scope: this.scope(), resolve, reject });
              this.schedule();
            }),
        ),
      ),
    ).then((items) => items.filter((item): item is TextReference => item !== null));
  }

  private schedule(): void {
    if (this.flushing) return;
    this.flushing = true;
    queueMicrotask(() => {
      void this.flush();
    });
  }

  private async flush(): Promise<void> {
    const scope = this.scope();
    const entries = this.queue.splice(0, 50);
    const current = entries.filter((entry) => entry.scope === scope);
    for (const entry of entries) if (entry.scope !== scope) entry.resolve(null);
    try {
      if (current.length) {
        const references = await this.repository.resolveTextReferences(
          current.map((entry) => entry.href),
        );
        const byHref = new Map(references.map((reference) => [reference.href, reference]));
        for (const entry of current)
          entry.resolve(entry.scope === this.scope() ? (byHref.get(entry.href) ?? null) : null);
      }
    } catch (error: unknown) {
      for (const entry of current) entry.reject(error);
    } finally {
      this.flushing = false;
      if (this.queue.length) this.schedule();
    }
  }

  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly document = inject(DOCUMENT);
  private readonly team = inject(TeamCollaborationService);
  /** Criar no contexto do consumidor vincula a consulta à vida daquele componente. */
  observeParts(text: Signal<string>): Signal<readonly RichTextPart[]> {
    const hrefs = computed(() => [
      ...new Set(
        this.parts(text()).flatMap((part) => {
          if (part.kind !== 'link' || !part.internal) return [];
          const target = textReferenceTarget(part.href);
          return target ? [target.href] : [];
        }),
      ),
    ]);
    const records = new RemoteReadStore<readonly TextReference[]>(
      () => this.resolveLinks(hrefs()),
      [],
      hrefs,
      () => hrefs().length > 0,
    );
    return computed(() => this.parts(text(), records.state()));
  }

  parts(text: string, records: readonly TextReference[] = []): readonly RichTextPart[] {
    const pattern =
      /https?:\/\/[^\s<>"']+|\/(?:municipes|solicitacoes|interacoes|conversas|agendamentos)\/[^\s<>"']+|\/kanban\?[^\s<>"']+|(?<![\p{L}\p{N}._@/])@([a-z0-9](?:[a-z0-9._-]*[a-z0-9])?)/giu;
    const parts: RichTextPart[] = [];
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
      const index = match.index;
      if (index > offset) parts.push({ kind: 'text', text: text.slice(offset, index) });
      const token = match[0];
      if (token.startsWith('@')) {
        const user = this.team.users.find((item) => item.handle === match[1]?.toLowerCase());
        parts.push(
          user
            ? { kind: 'mention', text: `@${user.name}`, userId: user.id }
            : { kind: 'text', text: token },
        );
      } else {
        const link = token.replace(/[),.;!?]+$/u, '');
        parts.push(this.linkPart(link, records));
        if (link.length < token.length)
          parts.push({ kind: 'text', text: token.slice(link.length) });
      }
      offset = index + token.length;
    }
    if (offset < text.length) parts.push({ kind: 'text', text: text.slice(offset) });
    return parts;
  }

  private linkPart(text: string, records: readonly TextReference[]): RichTextPart {
    try {
      const origin = this.document.location.origin;
      const url = new URL(text, origin);
      if (!['http:', 'https:'].includes(url.protocol)) return { kind: 'text', text };
      if (url.origin !== origin) return { kind: 'link', text, href: url.href, internal: false };
      const basePath = new URL(this.document.baseURI).pathname;
      const pathname = url.pathname.startsWith(basePath)
        ? `/${url.pathname.slice(basePath.length)}`
        : url.pathname;
      const record = records.find((item) => {
        const target = new URL(item.href, origin);
        return (
          pathname === target.pathname &&
          (target.pathname !== '/kanban' ||
            url.searchParams.get('tarefa') === target.searchParams.get('tarefa'))
        );
      });
      return {
        kind: 'link',
        text: record?.title ?? text,
        href: `${pathname}${url.search}${url.hash}`,
        internal: true,
      };
    } catch {
      return { kind: 'text', text };
    }
  }
}
