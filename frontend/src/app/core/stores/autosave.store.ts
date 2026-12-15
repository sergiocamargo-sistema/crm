import { computed, signal } from '@angular/core';

/** Agrupa edições, evita conteúdo repetido e mantém uma única gravação em andamento. */
export class AutosaveStore<T> {
  readonly saving = signal(false);
  readonly error = signal('');
  private readonly pending = signal(false);
  private readonly saved = signal(false);
  readonly hasPending = computed(() => this.pending() || this.saving());
  readonly message = computed(
    () =>
      this.error() ||
      (this.saving()
        ? 'Salvando…'
        : this.pending()
          ? 'Alterações aguardando salvamento'
          : this.saved()
            ? 'Salvo'
            : ''),
  );
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest: { value: T; key: string } | undefined;
  private confirmed = '';
  private lastStarted = 0;
  private running: Promise<boolean> | undefined;
  private stopped = false;

  constructor(private readonly persist: (value: T) => Promise<void>) {}

  baseline(value: T): void {
    this.confirmed = JSON.stringify(value);
    this.saved.set(false);
  }

  schedule(value: T): void {
    if (this.stopped) return;
    const key = JSON.stringify(value);
    this.latest = { value: structuredClone(value), key };
    this.pending.set(key !== this.confirmed);
    clearTimeout(this.timer);
    if (!this.pending()) {
      if (!this.saving()) this.error.set('');
      return;
    }
    this.timer = setTimeout(
      () => {
        void this.flush();
      },
      Math.max(1500, this.lastStarted + 10_000 - Date.now()),
    );
  }

  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.stopped) return false;
    if (this.running) {
      if (!(await this.running)) return false;
      return this.flush();
    }
    const snapshot = this.latest;
    if (!snapshot || snapshot.key === this.confirmed) return true;
    this.saving.set(true);
    this.error.set('');
    this.lastStarted = Date.now();
    this.running = (async () => {
      try {
        await this.persist(snapshot.value);
        this.confirmed = snapshot.key;
        this.saved.set(true);
        this.pending.set(this.latest?.key !== this.confirmed);
        return true;
      } catch (error: unknown) {
        this.error.set(
          error instanceof Error ? error.message : 'Não foi possível salvar. Tente novamente.',
        );
        return false;
      } finally {
        this.saving.set(false);
      }
    })();
    const result = await this.running;
    this.running = undefined;
    if (result && this.pending() && !this.stopped)
      this.timer = setTimeout(
        () => {
          void this.flush();
        },
        Math.max(1500, this.lastStarted + 10_000 - Date.now()),
      );
    return result;
  }

  async flushAll(): Promise<boolean> {
    do {
      if (!(await this.flush())) return false;
    } while (this.hasPending() && !this.stopped);
    return !this.stopped;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
