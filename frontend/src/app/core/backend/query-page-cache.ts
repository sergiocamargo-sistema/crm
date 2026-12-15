import { readTopics } from '../../domain/contracts/operation-impact';
import { effect, inject, Service } from '@angular/core';
import { SessionContext } from './session-context';
import { DataConnection } from './data-connection';

interface Entry {
  readonly value: unknown;
  readonly expires: number;
  readonly bytes: number;
}

/** Somente memória: páginas por sessão/consulta, sem persistir fichas ou URLs assinadas. */
@Service()
export class QueryPageCache {
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<unknown>>();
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
      this.pending.clear();
    }
    return scope;
  }

  read<T>(key: unknown, load: () => Promise<T>): Promise<T> {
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
    if (pending) return pending as Promise<T>;
    const request = load()
      .then((value) => {
        if (this.changeScope() !== scope || generation !== this.generation) return value;
        const bytes = (JSON.stringify(value).length + id.length) * 2;
        if (bytes <= 2 * 1024 * 1024) {
          this.entries.set(id, { value, expires: Date.now() + 30_000, bytes });
          while (
            this.entries.size > 24 ||
            [...this.entries.values()].reduce((n, item) => n + item.bytes, 0) > 2 * 1024 * 1024
          )
            this.entries.delete(this.entries.keys().next().value!);
        }
        return value;
      })
      .finally(() => {
        if (this.pending.get(id) === request) this.pending.delete(id);
      });
    this.pending.set(id, request);
    return request;
  }
}
