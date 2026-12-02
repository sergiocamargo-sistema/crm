import { computed, signal } from '@angular/core';
import type { UserManagementResult } from '../../../domain/contracts/user-management';

export class UserManagementStore {
  readonly search = signal({ text: '' });
  private readonly response = signal<UserManagementResult | null>(null);
  private readonly pending = signal(true);
  private readonly appliedQuery = signal<string | null>(null);
  readonly loading = computed(() => this.pending() || this.appliedQuery() !== this.search().text);
  readonly saving = signal(false);
  readonly loadError = signal('');
  readonly actionError = signal('');
  readonly conflict = signal(false);
  readonly forbidden = signal(false);
  readonly users = computed(() => this.response()?.users ?? []);
  readonly total = computed(() => this.response()?.total ?? 0);
  readonly actorId = computed(() => this.response()?.actorId ?? '');
  readonly permissions = computed(() => this.response()?.permissions ?? []);
  readonly roles = computed(() => this.response()?.roles ?? []);
  readonly history = computed(() => this.response()?.history ?? []);
  startLoading(): void {
    this.pending.set(true);
    this.loadError.set('');
  }
  receive(result: UserManagementResult, query: string): void {
    this.response.set(result);
    this.appliedQuery.set(query);
    this.pending.set(false);
    this.forbidden.set(false);
  }
  clear(): void {
    this.response.set(null);
    this.appliedQuery.set(this.search().text);
    this.pending.set(false);
    this.forbidden.set(true);
  }
  fail(query: string, message: string): void {
    this.appliedQuery.set(query);
    this.pending.set(false);
    this.loadError.set(message);
  }
}
