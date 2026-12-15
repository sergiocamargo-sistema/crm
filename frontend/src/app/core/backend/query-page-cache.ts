import { readTopics } from '../../domain/contracts/operation-impact';
import { effect, inject, Service } from '@angular/core';
import { SessionContext } from './session-context';
import { DataConnection } from './data-connection';
import { ReadRequestContext, readAbortReason } from './read-request-context';

interface Entry {
  readonly value: unknown;
  readonly expires: number;
  readonly bytes: number;
}
interface Pending {
  readonly promise: Promise<unknown>;
  readonly controller: AbortController;
  readonly consumers: Set<symbol>;
}

/** Páginas em memória, por sessão e dependências, com consumidores independentes. */
@Service()
export class QueryPageCache {
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly context = inject(ReadRequestContext);
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Pending>();
  private scope = '';
  private generation = 0;

  constructor() {
    effect(() => this.changeScope());
  }

  private changeScope(): string {
    const profile = this.session.profile();
    const scope = JSON.stringify([profile?.actor.id, profile?.access]);
    if (scope !== this.scope) {
      this.scope = scope;
      this.generation++;
      this.entries.clear();
      for (const entry of this.pending.values()) entry.controller.abort();
      this.pending.clear();
    }
    return scope;
  }

  read<T>(key: unknown, load: () => Promise<T>, ttlMs = 30_000): Promise<T> {
    const consumer = this.context.signal;
    if (consumer?.aborted) return Promise.reject(readAbortReason(consumer));
    const scope = this.changeScope();
    const generation = this.generation;
    if (!this.session.profile())
      return Promise.reject(new Error('Entre novamente para continuar.'));
    const operation = Array.isArray(key) && typeof key[0] === 'string' ? key[0] : '';
    const id = JSON.stringify([key, this.connection.version(readTopics(operation))]);
    const previous = this.entries.get(id);
    if (previous && previous.expires > Date.now()) {
      this.entries.delete(id);
      this.entries.set(id, previous);
      return Promise.resolve(previous.value as T);
    }
    this.entries.delete(id);
    const pending = this.pending.get(id);
    if (pending && !pending.controller.signal.aborted) return this.attach<T>(id, pending, consumer);
    const controller = new AbortController();
    let loaded: Promise<T>;
    try {
      loaded = this.context.run(controller.signal, load);
    } catch (error) {
      loaded = Promise.reject(error);
    }
    const entry: Pending = {
      controller,
      consumers: new Set(),
      promise: loaded
        .then((value) => {
          if (
            controller.signal.aborted ||
            this.changeScope() !== scope ||
            generation !== this.generation
          )
            return value;
          const bytes = (JSON.stringify(value).length + id.length) * 2;
          if (ttlMs > 0 && bytes <= 2 * 1024 * 1024) {
            this.entries.set(id, { value, expires: Date.now() + ttlMs, bytes });
            while (
              this.entries.size > 24 ||
              [...this.entries.values()].reduce((n, item) => n + item.bytes, 0) > 2 * 1024 * 1024
            )
              this.entries.delete(this.entries.keys().next().value!);
          }
          return value;
        })
        .finally(() => {
          if (this.pending.get(id) === entry) this.pending.delete(id);
        }),
    };
    this.pending.set(id, entry);
    return this.attach<T>(id, entry, consumer);
  }

  private attach<T>(id: string, entry: Pending, signal?: AbortSignal): Promise<T> {
    const consumer = Symbol();
    entry.consumers.add(consumer);
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const release = () => {
        entry.consumers.delete(consumer);
        signal?.removeEventListener('abort', abort);
        queueMicrotask(() => {
          if (!entry.consumers.size && this.pending.get(id) === entry) entry.controller.abort();
        });
      };
      const abort = () => {
        if (settled || !signal) return;
        settled = true;
        release();
        reject(readAbortReason(signal));
      };
      signal?.addEventListener('abort', abort, { once: true });
      entry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          release();
          resolve(value as T);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          release();
          reject(error);
        },
      );
      if (signal?.aborted) abort();
    });
  }
}
