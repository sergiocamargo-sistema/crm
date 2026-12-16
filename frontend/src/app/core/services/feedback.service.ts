import { inject, Service } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FeedbackStore, type FeedbackEntry } from '../stores/feedback.store';

/** Fila única para que falhas simultâneas não empilhem vários modais. */
@Service()
export class FeedbackService {
  readonly store = new FeedbackStore();
  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (event instanceof NavigationStart) this.clear();
      });
  }
  show(entry: FeedbackEntry): void {
    if (!entry.message.trim()) {
      this.remove(entry.id);
      return;
    }
    this.store.entries.update((entries) => {
      const index = entries.findIndex((item) => item.id === entry.id);
      return index < 0
        ? [...entries, entry]
        : entries.map((item) => (item.id === entry.id ? entry : item));
    });
  }
  remove(id: string, keepNotice = false): void {
    this.store.entries.update((entries) =>
      entries.filter((entry) => entry.id !== id || (keepNotice && entry.tone !== 'error')),
    );
  }
  dismiss(id: string): void {
    const entry = this.store.entries().find((item) => item.id === id);
    if (!entry) return;
    // Cabeçalho e tela podem reportar a mesma falha de sessão.
    const matching = this.store
      .entries()
      .filter((item) => item.message === entry.message && item.tone === entry.tone);
    this.store.entries.update((entries) => entries.filter((item) => !matching.includes(item)));
    matching.forEach((item) => item.dismissed?.());
  }
  act(id: string): void {
    const entry = this.store.entries().find((item) => item.id === id);
    const action =
      entry?.action ??
      this.store
        .entries()
        .find((item) => item.message === entry?.message && item.tone === entry?.tone && item.action)
        ?.action;
    this.dismiss(id);
    action?.();
  }
  private clear(): void {
    const entries = this.store.entries();
    this.store.entries.set([]);
    entries.forEach((entry) => entry.dismissed?.());
  }
}
