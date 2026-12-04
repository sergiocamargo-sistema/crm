import { computed, signal } from '@angular/core';
import type { BackupManagement, BackupVersion } from '../../../domain/contracts/local-backup';
import type { LocalBackupProgress } from '../local/local-backup';

export function sameBackupVersion(a: BackupVersion | null, b: BackupVersion): boolean {
  return (
    !!a && a.epoch === b.epoch && a.revision === b.revision && a.accessRevision === b.accessRevision
  );
}

export class BackupStore {
  readonly management = signal<BackupManagement | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly progress = signal<LocalBackupProgress | null>(null);
  readonly deviceId = signal<string | null>(null);
  readonly folderName = signal('');
  readonly prompt = signal<'enroll' | 'update' | null>(null);
  readonly localDevice = computed(
    () => this.management()?.devices.find((d) => d.id === this.deviceId()) ?? null,
  );
  readonly localActive = computed(() => !!this.localDevice() && !this.localDevice()!.revokedAt);
  readonly current = computed(() => {
    const version = this.management()?.version;
    return (
      !!version && this.localActive() && sameBackupVersion(this.localDevice()!.version, version)
    );
  });

  clear(): void {
    this.management.set(null);
    this.prompt.set(null);
    this.error.set('');
    this.notice.set('');
    this.progress.set(null);
    this.folderName.set('');
    this.deviceId.set(null);
  }
}
