import { InjectionToken } from '@angular/core';
import type { AsyncRepository } from '../../../domain/contracts/backend-api';
import type { LocalBackupOperations } from '../../../domain/contracts/local-backup';

export type BackupRepository = AsyncRepository<LocalBackupOperations>;
export const BACKUP_REPOSITORY = new InjectionToken<BackupRepository>('BACKUP_REPOSITORY');
