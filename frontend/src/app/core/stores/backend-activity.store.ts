import { computed, Service, signal } from '@angular/core';

/** Mantém as chamadas em andamento, inclusive quando há telas ou diálogos simultâneos. */
@Service()
export class BackendActivityStore {
  private readonly pending = signal(0);
  readonly busy = computed(() => this.pending() > 0);

  started(): void {
    this.pending.update((count) => count + 1);
  }

  finished(): void {
    this.pending.update((count) => count - 1);
  }
}
