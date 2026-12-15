import type { WorkspaceVersion } from '../repositories/workspace-sync.repository';
import { Service, signal } from '@angular/core';

@Service()
export class DataConnection {
  readonly revision = signal(0);
  readonly pending = signal(0);
  readonly error = signal('');
  private confirmed: WorkspaceVersion | null = null;
  resetVersion(): void {
    this.confirmed = null;
  }
  hasVersion(version: WorkspaceVersion): boolean {
    return this.confirmed?.epoch === version.epoch && this.confirmed.revision === version.revision;
  }
  refresh(version?: WorkspaceVersion): void {
    if (version) this.confirmed = version;
    this.error.set('');
    this.revision.update((value) => value + 1);
  }
}
