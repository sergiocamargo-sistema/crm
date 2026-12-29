import { createHash, timingSafeEqual } from 'node:crypto';
import type { DatabaseReader, DatabaseTransaction } from '../ports/document-database';
import { validateAccess, type MemberAccess, type RequestContext } from './access';
import { requirePermission, requireOperationPermission, appendAudit, auditEntry } from './security';
import { ApplicationError } from './error';

export const messagingHash = (value: string): string =>
  createHash('sha256').update(value).digest('hex');
export async function authorizeMessaging(
  reader: DatabaseReader,
  context: RequestContext,
  write = false,
): Promise<void> {
  const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
  validateAccess(context.identity, member);
  requireOperationPermission(member!, context.operation!);
  requirePermission(member!, 'citizens.access');
  if (context.operation === 'registerMessagingBrowser')
    requirePermission(member!, 'conversations.access');
  if (write) requirePermission(member!, 'records.write');
}
export function sameSecret(value: string, digest: string): boolean {
  const actual = Buffer.from(messagingHash(value), 'hex');
  const expected = Buffer.from(digest, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function messagingAudit(transaction: DatabaseTransaction, context: RequestContext): void {
  appendAudit(transaction, auditEntry(context, context.operation!, 'committed'));
}
export function messagingConflict(message: string): never {
  throw new ApplicationError(409, 'MESSAGING_CONFLICT', message);
}
