import type {
  NotificationSummary,
  NotificationPage,
} from '../../../src/app/domain/contracts/notification-center';
import type { PageRequest } from '../../../src/app/domain/contracts/pagination';
import { ApplicationError } from './error';
import { createHash } from 'node:crypto';
import {
  notificationLink,
  type BackupNotification,
  type CrmNotification,
} from '../../../src/app/core/models/collaboration';
import { canAccessRoute } from '../../../src/app/domain/module-access';
import type { BackendOperation } from '../../../src/app/domain/contracts/backend-api';
import type { BackupDevice } from '../../../src/app/domain/contracts/local-backup';
import type { DatabaseReader, DatabaseQuery, DocumentDatabase } from '../ports/document-database';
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

  async summary(context: RequestContext): Promise<NotificationSummary> {
    const read = async (reader: DatabaseReader): Promise<NotificationSummary> => {
      const member = await this.member(reader, context, 'loadNotificationSummary');
      const [rows, reminder] = await Promise.all([
        reader.find<CrmNotification>(collection, {
          filters: [
            { field: 'recipientId', operator: 'equals', value: context.actor.id },
            { field: 'readAt', operator: 'equals', value: null },
          ],
          select: [
            'id',
            'recipientId',
            'readAt',
            'createdAt',
            'taskId',
            'requestId',
            'commentId',
            'target.kind',
            'target.id',
            'target.commentId',
            'kind',
          ],
        }),
        this.backupReminder(reader, context, member),
      ]);
      const permissions = grantedPermissions(member);
      const items = rows
        .map(({ value }) => value)
        .filter((item) => !('kind' in item) && this.visible(item, member, false));
      if (reminder && !reminder.readAt) items.push(reminder);
      const alerts = items.map((item) => {
        const link = notificationLink(item);
        const href =
          [link.href, link.fallbackHref].find(
            (route) =>
              route && canAccessRoute(route.split(/[?#]/u)[0], permissions, canManageUsers(member)),
          ) ?? null;
        return {
          id: item.id,
          href,
          kind: 'kind' in item ? ('backup' as const) : ('mention' as const),
          unread: true,
        };
      });
      return { unread: alerts.length, alerts };
    };
    return this.database.readSnapshot ? this.database.readSnapshot(read) : read(this.database);
  }

  async page(context: RequestContext, page: PageRequest): Promise<NotificationPage> {
    if (
      !Number.isInteger(page.limit) ||
      page.limit < 1 ||
      page.limit > 50 ||
      (page.cursor?.length ?? 0) > 2048
    )
      throw new ApplicationError(
        400,
        'INVALID_PAGE_SIZE',
        'Use uma página de até 50 notificações.',
      );
    const read = async (reader: DatabaseReader): Promise<NotificationPage> => {
      const member = await this.member(reader, context, 'loadNotificationPage');
      const key = createHash('sha256')
        .update(
          JSON.stringify([context.actor.id, grantedPermissions(member), canManageUsers(member)]),
        )
        .digest('hex');
      let phase: 'unread' | 'read' = 'unread';
      let after: { id: string; createdAt: string } | undefined;
      if (page.cursor) {
        let value: unknown;
        try {
          value = JSON.parse(Buffer.from(page.cursor, 'base64url').toString());
        } catch {
          throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
        }
        if (
          !value ||
          typeof value !== 'object' ||
          Reflect.get(value, 'key') !== key ||
          !['unread', 'read'].includes(Reflect.get(value, 'phase'))
        )
          throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
        phase = Reflect.get(value, 'phase') as typeof phase;
        const id: unknown = Reflect.get(value, 'id');
        const createdAt: unknown = Reflect.get(value, 'createdAt');
        if (id !== undefined || createdAt !== undefined) {
          if (
            typeof id !== 'string' ||
            !/^[\w-]{1,160}$/u.test(id) ||
            typeof createdAt !== 'string' ||
            !Number.isFinite(Date.parse(createdAt))
          )
            throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
          after = { id, createdAt };
        }
      }
      const items: CrmNotification[] = [];
      if (!page.cursor) {
        const reminder = await this.backupReminder(reader, context, member);
        if (reminder) items.push(reminder);
      }
      let exhausted = false;
      while (items.length < page.limit && !exhausted) {
        const rows = await this.pageRows(reader, {
          filters: [
            { field: 'recipientId', operator: 'equals', value: context.actor.id },
            ...(phase === 'unread'
              ? [{ field: 'readAt', operator: 'equals' as const, value: null }]
              : []),
          ],
          order: { field: 'createdAt', direction: 'descending' },
          startAfterId: after?.id,
          startAfterValue: after?.createdAt,
          limit: 100,
        });
        for (const row of rows) {
          after = { id: row.id, createdAt: row.value.createdAt };
          const item = row.value;
          if (
            !('kind' in item) &&
            (phase === 'unread' ? !item.readAt : !!item.readAt) &&
            this.visible(item, member, false)
          )
            items.push(item);
          if (items.length >= page.limit) break;
        }
        if (items.length >= page.limit) break;
        if (rows.length < 100) {
          if (phase === 'unread') {
            phase = 'read';
            after = undefined;
          } else exhausted = true;
        }
      }
      return {
        items,
        nextCursor: exhausted
          ? null
          : Buffer.from(JSON.stringify({ key, phase, ...after })).toString('base64url'),
      };
    };
    return this.database.readSnapshot ? this.database.readSnapshot(read) : read(this.database);
  }

  private async pageRows(reader: DatabaseReader, query: DatabaseQuery) {
    try {
      return await reader.find<CrmNotification>(collection, query);
    } catch (error: unknown) {
      const code = error && typeof error === 'object' ? Reflect.get(error, 'code') : undefined;
      if (code !== 9 && code !== 'failed-precondition') throw error;
      // Compatibilidade durante a construção dos índices compostos.
      const rows = await reader.find<CrmNotification>(collection, {
        filters: query.filters?.filter((filter) => filter.field === 'recipientId'),
      });
      const unreadOnly = query.filters?.some((filter) => filter.field === 'readAt');
      return rows
        .filter(
          ({ id, value }) =>
            (!unreadOnly || !value.readAt) &&
            (!query.startAfterId ||
              value.createdAt < String(query.startAfterValue) ||
              (value.createdAt === query.startAfterValue && id < query.startAfterId)),
        )
        .sort(
          (a, b) => b.value.createdAt.localeCompare(a.value.createdAt) || b.id.localeCompare(a.id),
        )
        .slice(0, query.limit);
    }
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
