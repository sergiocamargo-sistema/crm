import { signal } from '@angular/core';

export class PostalCodeLookupStore {
  private readonly state = signal({ loading: false, message: '', failed: false });
  readonly snapshot = this.state.asReadonly();

  reset(): void {
    this.state.set({ loading: false, message: '', failed: false });
  }

  start(): void {
    this.state.set({ loading: true, message: '', failed: false });
  }

  finish(message: string, failed = false): void {
    this.state.set({ loading: false, message, failed });
  }
}
