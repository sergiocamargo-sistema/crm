import { ReadRequestContext } from '../backend/read-request-context';
import type { DataTopic } from '../../domain/contracts/operation-impact';
import { effect, inject, signal, type Signal, type WritableSignal } from '@angular/core';
import { DataConnection } from '../backend/data-connection';
import { SessionContext } from '../backend/session-context';
import { ApiError } from '../backend/api-client';

export class ReadStore<T> {
  constructor(readonly state: Signal<T>) {}
}

/** Mantém a última consulta, descarta respostas antigas e limpa o resultado ao trocar parâmetros. */
export class RemoteReadStore<T> extends ReadStore<T> {
  private readonly value: WritableSignal<T>;
  update(update: (value: T) => T): void {
    this.value.update(update);
  }
  readonly loading = signal(true);
  readonly error = signal('');
  constructor(
    load: (signal: AbortSignal) => Promise<T> | T,
    initial: T,
    key?: () => unknown,
    enabled?: () => boolean,
    topics?: readonly DataTopic[],
  ) {
    const state = signal(initial);
    super(state.asReadonly());
    this.value = state;
    const connection = inject(DataConnection);
    const context = inject(ReadRequestContext);
    const session = inject(SessionContext);
    let previousKey: string | undefined;
    let previousOwner: string | undefined;
    effect((onCleanup) => {
      connection.version(topics);
      const profile = session.profile();
      const owner = profile ? JSON.stringify([profile.actor.id, profile.access]) : undefined;
      if (!owner || !(enabled?.() ?? true)) {
        state.set(initial);
        this.loading.set(false);
        this.error.set('');
        previousOwner = undefined;
        return;
      }
      const currentKey = JSON.stringify(key?.());
      if (owner !== previousOwner || currentKey !== previousKey) state.set(initial);
      previousOwner = owner;
      previousKey = currentKey;
      const controller = new AbortController();
      let active = true;
      this.loading.set(true);
      this.error.set('');
      connection.pending.update((value) => value + 1);
      let settled = false;
      const settle = (): void => {
        if (!settled) {
          settled = true;
          connection.pending.update((value) => Math.max(0, value - 1));
        }
      };
      onCleanup(() => {
        active = false;
        controller.abort();
        settle();
      });
      // Executar load dentro do effect registra os parâmetros signals lidos pelo service.
      let result: Promise<T>;
      try {
        result = context.run(controller.signal, () => Promise.resolve(load(controller.signal)));
      } catch (error) {
        result = Promise.reject(error);
      }
      void result
        .then((value) => {
          if (active) state.set(value);
        })
        .catch((error: unknown) => {
          if (!active) return;
          const message =
            error instanceof Error ? error.message : 'Não foi possível carregar os dados.';
          this.error.set(message);
          if (!(error instanceof ApiError && error.code === 'PERMISSION_DENIED'))
            connection.error.set(message);
        })
        .finally(() => {
          settle();
          if (active) this.loading.set(false);
        });
    });
  }
}
