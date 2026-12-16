import { computed, signal } from '@angular/core';

export type FeedbackTone = 'error' | 'info' | 'success';
export interface FeedbackEntry {
  readonly id: string;
  readonly title: string;
  readonly message: string;
  readonly tone: FeedbackTone;
  readonly actionLabel?: string;
  readonly action?: () => void;
  readonly dismissed?: () => void;
  readonly returnFocus?: HTMLElement | null;
}
export class FeedbackStore {
  readonly entries = signal<readonly FeedbackEntry[]>([]);
  readonly current = computed(() => {
    const entries = this.entries();
    const first = entries[0];
    if (!first) return null;
    const action = entries.find(
      (entry) => entry.message === first.message && entry.tone === first.tone && entry.actionLabel,
    );
    return action ? { ...first, actionLabel: action.actionLabel } : first;
  });
}
