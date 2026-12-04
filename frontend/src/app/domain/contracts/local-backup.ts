export interface BackupVersion {
  readonly epoch: string;
  readonly revision: number;
  readonly accessRevision: number;
}

export interface BackupDevice {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly lastStartedAt: string | null;
  readonly lastCompletedAt: string | null;
  readonly version: BackupVersion | null;
  readonly manifestHash: string | null;
  readonly fileCount: number;
  readonly totalBytes: number;
}

export interface BackupManagement {
  readonly version: BackupVersion;
  readonly devices: readonly BackupDevice[];
  readonly lastCompletedAt: string | null;
  readonly overdue: boolean;
}

export interface BackupCredentials {
  readonly deviceId: string;
  readonly secret: string;
}

export interface BackupArtifact {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

export interface LocalBackupSession {
  readonly jobId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly version: BackupVersion;
  readonly snapshotHash: string;
  readonly artifacts: readonly BackupArtifact[];
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly pageCount: number;
}

export interface BackupFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly sha256: string | null;
}

export interface BackupChunkRequest extends BackupCredentials {
  readonly jobId: string;
  /** Artifact name, or a file ID present in the given inventory page. */
  readonly artifact: string | null;
  readonly fileId: string | null;
  readonly page: number;
  readonly offset: number;
}

export interface LocalBackupOperations {
  loadBackupManagement(): BackupManagement;
  registerBackupDevice(input: {
    readonly id: string;
    readonly name: string;
    readonly secret: string;
  }): BackupDevice;
  revokeBackupDevice(id: string): void;
  prepareLocalBackup(input: BackupCredentials): LocalBackupSession;
  loadLocalBackupFiles(
    input: BackupCredentials & { readonly jobId: string; readonly page: number },
  ): readonly BackupFile[];
  loadLocalBackupChunk(input: BackupChunkRequest): {
    readonly base64: string;
    readonly size: number;
  };
  completeLocalBackup(
    input: BackupCredentials & {
      readonly jobId: string;
      readonly snapshotHash: string;
      readonly manifestHash: string;
      readonly fileCount: number;
      readonly totalBytes: number;
    },
  ): BackupDevice;
}
