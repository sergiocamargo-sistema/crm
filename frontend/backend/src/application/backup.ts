import { createHash } from 'node:crypto';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import { ApplicationError } from './error';
import type { DatabaseDocument } from '../ports/document-database';
import type { StoredFile } from './files';

const collections = [
  'crmMeta',
  'crmRecords',
  'teamAccess',
  'crmNotifications',
  'crmFiles',
] as const;
export interface PortableBackup {
  readonly format: 'gabinete-crm';
  readonly version: 1;
  readonly createdAt: string;
  readonly collections: Readonly<Record<string, readonly DatabaseDocument[]>>;
  readonly sha256: string;
}
/** Lossless administrative export, also used by the authenticated admin-only local backup flow. */
export async function exportBackup(
  database: DocumentDatabase,
  authorize?: (reader: DatabaseReader) => Promise<void>,
): Promise<PortableBackup> {
  if (database.readSnapshot)
    return database.readSnapshot(async (reader) => {
      await authorize?.(reader);
      return snapshotBackup(reader);
    });
  // Compatibility for wrappers predating readSnapshot; real database adapters use the view above.
  for (let attempt = 0; attempt < 4; attempt++) {
    await authorize?.(database);
    const before = await Promise.all([
      database.get('crmMeta', 'head'),
      database.get('crmAccessMeta', 'head'),
    ]);
    const snapshot = await snapshotBackup(database);
    const after = await Promise.all([
      database.get('crmMeta', 'head'),
      database.get('crmAccessMeta', 'head'),
    ]);
    if (JSON.stringify(before) !== JSON.stringify(after)) continue;
    return snapshot;
  }
  throw new ApplicationError(
    409,
    'BACKUP_BUSY',
    'Muitas alterações durante a exportação. Faça a cópia durante uma janela sem gravações.',
  );
}

async function snapshotBackup(reader: DatabaseReader): Promise<PortableBackup> {
  const content: Record<string, readonly DatabaseDocument[]> = {};
  for (const name of [
    ...collections,
    'crmSecurityAudit',
    'crmAccessInvitations',
    'crmAccessHistory',
    'crmAccessMeta',
    'crmRecordHistory',
    'crmRecordHistoryHeads',
    'crmRecordHistoryEvents',
    'crmRecordHistoryPatches',
    'crmMessagingContacts',
    'crmMessagingMeta',
    'crmMessagingImports',
    'crmMessagingDevices',
    'crmMessagingCommands',
    'crmMessagingCampaigns',
    'crmCommunicationTemplates',
    'crmMessagingRecipients',
    'crmMessagingPreferences',
    'crmMessagingChoiceHistory',
    'crmMessagingReviewHistory',
    'crmMessagingConversations',
    'crmMessagingMessages',
  ])
    content[name] = await reader.find(name);
  const envelope = {
    format: 'gabinete-crm' as const,
    version: 1 as const,
    createdAt: new Date().toISOString(),
    collections: content,
  };
  return {
    ...envelope,
    sha256: createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),
  };
}
export function readBackup(data: unknown): PortableBackup {
  if (!data || typeof data !== 'object') throw new Error('Pacote de backup inválido.');
  const backup = data as PortableBackup;
  if (
    backup.format !== 'gabinete-crm' ||
    backup.version !== 1 ||
    !backup.collections ||
    collections.some((name) => !Array.isArray(backup.collections[name]))
  )
    throw new Error('Versão ou estrutura do backup inválida.');
  const { sha256, ...envelope } = backup;
  if (sha256 !== createHash('sha256').update(JSON.stringify(envelope)).digest('hex'))
    throw new Error('A integridade do backup não confere.');
  return backup;
}
export function backupFiles(backup: PortableBackup): readonly StoredFile[] {
  return (backup.collections['crmFiles'] ?? [])
    .map(({ value }) => value as StoredFile)
    .filter((file) => file.attached);
}
