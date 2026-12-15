import { ReadRequestContext } from '../../../core/backend/read-request-context';
import { DestroyRef, effect, inject, Service, signal, untracked } from '@angular/core';
import { ApiError } from '../../../core/backend/api-client';
import { SessionContext } from '../../../core/backend/session-context';
import { DataConnection } from '../../../core/backend/data-connection';
import type { BackupChunkRequest, BackupCredentials } from '../../../domain/contracts/local-backup';
import {
  authorizeBackupDirectory,
  createLocalBackupIdentity,
  loadLocalBackupIdentity,
  localBackupSupported,
  runLocalBackup,
  saveLocalBackupIdentity,
  selectBackupDirectory,
  validateBackupPassphrase,
  type LocalBackupIdentity,
} from '../local/local-backup';
import { BACKUP_REPOSITORY } from '../repositories/backup.repository';
import { BackupStore } from '../stores/backup.store';

@Service()
export class BackupService {
  private readonly readContext = inject(ReadRequestContext);
  private readonly repository = inject(BACKUP_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly connection = inject(DataConnection);
  readonly store = new BackupStore();
  readonly supported = localBackupSupported();
  private readonly active = signal(false);
  private identity: LocalBackupIdentity | null = null;
  private actorId: string | null = null;
  private loadSequence = 0;
  private nextRequestAt = 0;
  private activeRun: AbortController | null = null;

  constructor() {
    effect((onCleanup) => {
      const profile = this.session.profile();
      this.connection.version(['backups']);
      if (!profile?.access?.canManageUsers) {
        this.activeRun?.abort();
        this.actorId = null;
        this.loadSequence++;
        untracked(() => this.store.clear());
        return;
      }
      if (this.actorId !== profile.actor.id) {
        this.activeRun?.abort();
        this.actorId = profile.actor.id;
      }
      if (!this.active()) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      untracked(() => {
        void this.readContext.run(controller.signal, () => this.load());
      });
    });
    const warn = (event: BeforeUnloadEvent): void => {
      if (this.store.busy()) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    const timer = window.setInterval(() => {
      if (
        this.active() &&
        this.actorId &&
        document.visibilityState === 'visible' &&
        !this.store.busy()
      )
        void this.load();
    }, 300_000);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('beforeunload', warn);
      window.clearInterval(timer);
    });
  }

  activate(): void {
    this.active.set(true);
  }

  deactivate(): void {
    this.active.set(false);
  }

  async load(): Promise<void> {
    if (!this.allowed() || !this.active()) return;
    const sequence = ++this.loadSequence;
    this.store.loading.set(true);
    try {
      const [management, identity] = await Promise.all([
        this.repository.loadBackupManagement(),
        this.supported ? loadLocalBackupIdentity() : Promise.resolve(null),
      ]);
      if (sequence !== this.loadSequence || !this.allowed() || !this.active()) return;
      this.identity = identity;
      this.store.deviceId.set(identity?.id ?? null);
      this.store.management.set(management);
    } catch (error: unknown) {
      if (sequence === this.loadSequence && this.allowed()) this.fail(error);
    } finally {
      if (sequence === this.loadSequence) this.store.loading.set(false);
    }
  }

  async enroll(name: string): Promise<boolean> {
    if (this.store.busy() || !this.allowed()) return false;
    if (!name.trim()) {
      this.store.error.set('Informe um nome para esta máquina.');
      return false;
    }
    this.store.busy.set(true);
    this.store.error.set('');
    try {
      const identity =
        this.identity && !this.store.localDevice()?.revokedAt
          ? { ...this.identity, name: name.trim() }
          : createLocalBackupIdentity(name.trim());
      // The picker must run before any network call, while the click still grants activation.
      const folder = await selectBackupDirectory(identity.id);
      this.assertAllowed();
      await this.repository.registerBackupDevice({
        id: identity.id,
        name: identity.name,
        secret: identity.secret,
      });
      await saveLocalBackupIdentity(identity);
      this.identity = identity;
      this.store.folderName.set(folder);
      await this.load();
      this.store.notice.set('Máquina cadastrada. Defina a senha e faça a primeira cópia.');
      return true;
    } catch (error: unknown) {
      this.fail(error);
      return false;
    } finally {
      this.store.busy.set(false);
    }
  }

  async chooseFolder(): Promise<void> {
    if (!this.identity || this.store.busy() || !this.allowed()) return;
    this.store.error.set('');
    try {
      this.store.folderName.set(await selectBackupDirectory(this.identity.id));
    } catch (error: unknown) {
      this.fail(error);
    }
  }

  async run(passphrase: string, full: boolean): Promise<boolean> {
    if (this.store.busy() || !this.store.localActive() || !this.identity || !this.allowed())
      return false;
    if (passphrase.length < 12) {
      this.store.error.set('Use uma senha de backup com pelo menos 12 caracteres.');
      return false;
    }
    this.store.busy.set(true);
    this.store.error.set('');
    this.store.notice.set('');
    this.store.progress.set({
      message: 'Autorizando a pasta…',
      completedBytes: 0,
      totalBytes: 0,
      completedFiles: 0,
      totalFiles: 0,
    });
    const credentials: BackupCredentials = {
      deviceId: this.identity.id,
      secret: this.identity.secret,
    };
    const controller = new AbortController();
    this.activeRun = controller;
    try {
      await authorizeBackupDirectory(credentials.deviceId);
      this.assertAllowed();
      await validateBackupPassphrase(credentials.deviceId, passphrase);
      this.store.progress.update((p) => p && { ...p, message: 'Preparando os dados…' });
      const snapshot = await this.repository.prepareLocalBackup(credentials);
      const result = await runLocalBackup(
        snapshot,
        credentials,
        passphrase,
        full,
        (progress) => {
          if (this.allowed()) this.store.progress.set(progress);
        },
        {
          loadLocalBackupFiles: (input) =>
            this.transfer(() => this.repository.loadLocalBackupFiles(input)),
          loadLocalBackupChunk: (input: BackupChunkRequest) =>
            this.transfer(() => this.repository.loadLocalBackupChunk(input)),
        },
        controller.signal,
      );
      this.assertAllowed();
      await this.repository.completeLocalBackup({
        ...credentials,
        jobId: snapshot.jobId,
        snapshotHash: snapshot.snapshotHash,
        ...result,
      });
      await this.load();
      this.store.notice.set('Backup concluído nesta máquina, incluindo dados e arquivos.');
      return true;
    } catch (error: unknown) {
      this.fail(error);
      return false;
    } finally {
      this.activeRun = null;
      this.store.busy.set(false);
      this.store.progress.set(null);
    }
  }

  async revoke(id: string): Promise<boolean> {
    if (this.store.busy() || !this.allowed()) return false;
    this.store.busy.set(true);
    this.store.error.set('');
    try {
      await this.repository.revokeBackupDevice(id);
      await this.load();
      this.store.notice.set('Máquina desativada para novos backups.');
      return true;
    } catch (error: unknown) {
      this.fail(error);
      return false;
    } finally {
      this.store.busy.set(false);
    }
  }

  private async transfer<T>(action: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt++) {
      this.assertAllowed();
      const delay = Math.max(0, this.nextRequestAt - Date.now());
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      this.nextRequestAt = Date.now() + 350;
      try {
        this.assertAllowed();
        return await action();
      } catch (error: unknown) {
        if (!(error instanceof ApiError) || error.status !== 429 || attempt === 2) throw error;
        this.nextRequestAt = Date.now() + 60_000;
        this.store.progress.update(
          (p) =>
            p && {
              ...p,
              message: 'Aguardando o limite de transferência. A cópia continuará automaticamente…',
            },
        );
      }
    }
    throw new Error('Não foi possível transferir o arquivo.');
  }
  private allowed(): boolean {
    return this.session.profile()?.access?.canManageUsers === true;
  }
  private assertAllowed(): void {
    if (!this.allowed()) throw new Error('Entre novamente como administrador para continuar.');
  }
  private fail(error: unknown): void {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    if (error instanceof ApiError && error.status === 403) this.store.clear();
    if (this.allowed())
      this.store.error.set(
        error instanceof Error ? error.message : 'Não foi possível concluir o backup.',
      );
  }
}
