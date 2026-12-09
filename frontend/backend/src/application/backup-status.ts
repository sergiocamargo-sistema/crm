import type {
  BackupDevice,
  BackupManagement,
} from '../../../src/app/domain/contracts/local-backup';

export const BACKUP_REMINDER_INTERVAL = 7 * 86_400_000;

export function localBackupStatus(
  devices: readonly Pick<BackupDevice, 'lastCompletedAt' | 'revokedAt'>[],
): Pick<BackupManagement, 'lastCompletedAt' | 'overdue'> {
  const lastCompletedAt =
    devices
      .filter(
        ({ revokedAt, lastCompletedAt }) =>
          !revokedAt && lastCompletedAt !== null && Number.isFinite(Date.parse(lastCompletedAt)),
      )
      .map((device) => device.lastCompletedAt!)
      .sort()
      .at(-1) ?? null;
  return {
    lastCompletedAt,
    overdue:
      !lastCompletedAt || Date.now() - Date.parse(lastCompletedAt) > BACKUP_REMINDER_INTERVAL,
  };
}
