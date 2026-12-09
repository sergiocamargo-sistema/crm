import { createHash } from 'node:crypto';
import {
  notificationLink,
  type BackupNotification,
  type CrmNotification,
} from '../../../src/app/core/models/collaboration';
import { canAccessRoute } from '../../../src/app/domain/module-access';
import type { BackendOperation } from '../../../src/app/domain/contracts/backend-api';
import type { BackupDevice } from '../../../src/app/domain/contracts/local-backup';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import { validateAccess, type MemberAccess, type RequestContext } from './access';
import { BACKUP_REMINDER_INTERVAL, localBackupStatus } from './backup-status';
import {
  appendAudit,
  auditEntry,
  canManageUsers,
  grantedPermissions,
  requireOperationPermission,
} from './security';

const collection = 'crmNotifications';
const readBatchSize = 200;

export class Notifications {
  constructor(private readonly database: DocumentDatabase) {}

  async load(
    context: RequestContext,
    operation: 'loadNotificationCenter' | 'loadNotifications',
  ): Promise<readonly CrmNotification[]> {
    const legacy = operation === 'loadNotifications';
    const read = async (reader: DatabaseReader) => {
      const member = await this.member(reader, context, operation);
      const [records, reminder] = await Promise.all([
        reader.find<CrmNotification>(collection, {
          filters: [{ field: 'recipientId', operator: 'equals', value: context.actor.id }],
        }),
        legacy ? null : this.backupReminder(reader, context, member),
      ]);
      return [
        ...records
          .map(({ value }) => value)
          .filter((item) => !('kind' in item) && this.visible(item, member, legacy)),
        ...(reminder ? [reminder] : []),
      ].sort(
        (a, b) => Number(!!a.readAt) - Number(!!b.readAt) || b.createdAt.localeCompare(a.createdAt),
      );
    };
    return this.database.readSnapshot ? this.database.readSnapshot(read) : read(this.database);
  }

  async markRead(
    context: RequestContext,
    operation: 'markNotificationCenterRead' | 'markNotificationRead' | 'markAllNotificationsRead',
    notificationId: string | null,
  ): Promise<void> {
    const legacy = operation !== 'markNotificationCenterRead';
    let remaining: boolean;
    do {
      remaining = await this.database.atomic(async (transaction) => {
        const member = await this.member(transaction, context, operation);
        const reminder = legacy ? null : await this.backupReminder(transaction, context, member);
        const recipients = notificationId
          ? [
              reminder?.id === notificationId
                ? reminder
                : await transaction.get<CrmNotification>(collection, notificationId),
            ]
          : [
              ...(
                await transaction.find<CrmNotification>(collection, {
                  filters: [
                    { field: 'recipientId', operator: 'equals', value: context.actor.id },
                    { field: 'readAt', operator: 'equals', value: null },
                  ],
                })
              )
                .map(({ value }) => value)
                .filter((item) => !('kind' in item)),
              reminder,
            ];
        const pending = recipients.filter(
          (item): item is CrmNotification =>
            !!item &&
            !item.readAt &&
            item.recipientId === context.actor.id &&
            ('kind' in item ? item.id === reminder?.id : this.visible(item, member, legacy)),
        );
        const batch = pending.slice(0, readBatchSize);
        const readAt = new Date().toISOString();
        for (const item of batch) transaction.put(collection, item.id, { ...item, readAt });
        if (batch.length)
          appendAudit(
            transaction,
            auditEntry(context, operation, 'committed', { count: batch.length }),
          );
        return pending.length > batch.length;
      });
    } while (remaining);
  }

  private async member(
    reader: DatabaseReader,
    context: RequestContext,
    operation: BackendOperation,
  ): Promise<MemberAccess> {
    const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
    validateAccess(context.identity, member);
    requireOperationPermission(member!, operation);
    return member!;
  }

  private visible(item: CrmNotification, member: MemberAccess, legacy: boolean): boolean {
    if (legacy && !('taskId' in item)) return false;
    const link = notificationLink(item);
    const permissions = grantedPermissions(member);
    return [link.href, link.fallbackHref].some(
      (href) =>
        !!href && canAccessRoute(href.split(/[?#]/u)[0], permissions, canManageUsers(member)),
    );
  }

  private async backupReminder(
    reader: DatabaseReader,
    context: RequestContext,
    member: MemberAccess,
  ): Promise<BackupNotification | null> {
    if (!grantedPermissions(member).includes('backups.notify')) return null;
    const devices = await reader.find<Pick<BackupDevice, 'revokedAt' | 'lastCompletedAt'>>(
      'crmBackupDevices',
      { select: ['lastCompletedAt', 'revokedAt'] },
    );
    const { overdue, lastCompletedAt } = localBackupStatus(devices.map(({ value }) => value));
    if (!overdue) return null;
    const key = createHash('sha256')
      .update(JSON.stringify([context.actor.id, lastCompletedAt]))
      .digest('hex');
    const id = `backup-${key}`;
    const saved = await reader.get<BackupNotification>(collection, id);
    return {
      id,
      kind: 'backup',
      recipientId: context.actor.id,
      lastCompletedAt,
      createdAt: lastCompletedAt
        ? new Date(Date.parse(lastCompletedAt) + BACKUP_REMINDER_INTERVAL).toISOString()
        : new Date(0).toISOString(),
      readAt: saved?.readAt ?? null,
    };
  }
}
