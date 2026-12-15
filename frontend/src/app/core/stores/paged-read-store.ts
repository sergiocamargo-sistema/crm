import { ReadRequestContext } from '../backend/read-request-context';
import type { DataTopic } from '../../domain/contracts/operation-impact';
import { DestroyRef, effect, inject, signal, computed, untracked } from '@angular/core';
import type { CursorPage, PageRequest } from '../../domain/contracts/pagination';
import { DataConnection } from '../backend/data-connection';
import { SessionContext } from '../backend/session-context';
import { ApiError } from '../backend/api-client';

/** Uma consulta ativa, com descarte de respostas antigas e continuação sem chamadas simultâneas. */
export class PagedReadStore<T, P extends CursorPage<T> = CursorPage<T>> {
  private readonly reply = signal<P | null>(null);
  private readonly rows = signal<readonly T[]>([]);
  private readonly pendingFirst = signal(false);
  readonly response = computed(() => (this.current() === this.scope() ? this.reply() : null));
  readonly items = computed(() => (this.current() === this.scope() ? this.rows() : []));
  readonly loading = computed(
    () =>
      !!this.session.profile() &&
      (this.options.enabled?.() ?? true) &&
      (this.pendingFirst() || this.current() !== this.scope()),
  );
  readonly loadingMore = signal(false);
  readonly error = signal('');
  readonly moreError = signal('');
  readonly hasMore = computed(() => !!this.response()?.nextCursor);
  readonly matchedTotal = computed(() => this.response()?.matchedTotal ?? 0);
  private readonly context = inject(ReadRequestContext);
  private request: AbortController | null = null;
  private readonly connection = inject(DataConnection);
  private readonly session = inject(SessionContext);
  private readonly refresh = signal(0);
  private generation = 0;
  private readonly current = signal('');
  private firstLoadedAt = 0;
  private destroyed = false;

  constructor(
    private readonly load: (page: PageRequest) => Promise<P>,
    private readonly options: {
      key: () => unknown;
      topics?: readonly DataTopic[];
      enabled?: () => boolean;
      limit?: number;
      debounceMs?: number | (() => number);
    },
  ) {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.request?.abort();
      this.generation++;
    });
    effect((onCleanup) => {
      this.refresh();
      const key = this.scope();
      const enabled = !!this.session.profile() && (this.options.enabled?.() ?? true);
      const generation = ++this.generation;
      this.current.set(key);
      untracked(() => {
        this.rows.set([]);
        this.reply.set(null);
        this.error.set('');
        this.moreError.set('');
        this.loadingMore.set(false);
        this.pendingFirst.set(enabled);
      });
      if (!enabled) return;
      const delay = this.options.debounceMs;
      const timer = setTimeout(
        () => {
          void this.fetch(null, generation, key);
        },
        typeof delay === 'function' ? delay() : (delay ?? 0),
      );
      onCleanup(() => {
        clearTimeout(timer);
        this.request?.abort();
        this.request = null;
      });
    });
  }

  private scope(): string {
    return JSON.stringify([
      this.session.profile()?.actor.id,
      this.session.profile()?.access,
      this.connection.version(this.options.topics),
      this.options.key(),
    ]);
  }
  private active(generation: number, key: string): boolean {
    return !this.destroyed && generation === this.generation && key === this.scope();
  }
  private async fetch(cursor: string | null, generation: number, key: string): Promise<void> {
    if (!this.active(generation, key)) return;
    const controller = new AbortController();
    this.request = controller;
    try {
      const result = await this.context.run(controller.signal, () =>
        this.load({ cursor, limit: this.options.limit ?? 40 }),
      );
      if (!this.active(generation, key)) return;
      const before = this.response();
      if (
        cursor &&
        before &&
        (before.epoch !== result.epoch || before.revision !== result.revision)
      ) {
        this.connection.refresh();
        return;
      }
      if (cursor && result.nextCursor === cursor)
        throw new Error('Não foi possível avançar a lista. Tente novamente.');
      this.reply.set(result);
      this.rows.update((items) => (cursor ? [...items, ...result.items] : [...result.items]));
      if (!cursor) this.firstLoadedAt = Date.now();
    } catch (error) {
      if (!this.active(generation, key)) return;
      if (error instanceof ApiError && error.code === 'PAGE_EXPIRED') {
        this.connection.refresh();
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Não foi possível carregar os dados.';
      (cursor ? this.moreError : this.error).set(message);
    } finally {
      if (this.request === controller) this.request = null;
      if (this.active(generation, key)) {
        this.pendingFirst.set(false);
        this.loadingMore.set(false);
      }
    }
  }
  loadMore(): void {
    const cursor = this.response()?.nextCursor;
    if (
      !cursor ||
      this.loading() ||
      this.loadingMore() ||
      this.moreError() ||
      this.current() !== this.scope()
    )
      return;
    this.loadingMore.set(true);
    void this.fetch(cursor, this.generation, this.current());
  }
  retry(): void {
    if (this.moreError() && this.hasMore()) {
      this.moreError.set('');
      this.loadMore();
    } else this.refresh.update((n) => n + 1);
  }
  ensureFresh(): void {
    if (Date.now() - this.firstLoadedAt > 30_000 && !this.loading())
      this.refresh.update((n) => n + 1);
  }
}
