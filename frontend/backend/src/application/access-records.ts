import { createHash } from 'node:crypto';
import type { MemberAccess } from './access';
import type { DatabaseTransaction } from '../ports/document-database';
export interface ManagedAccess extends MemberAccess {
  readonly version?: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}
export const normalizedEmail = (email: string): string =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';
export const invitationId = (email: string): string =>
  `pending-${createHash('sha256').update(normalizedEmail(email)).digest('hex')}`;
export async function incrementAccessRevision(transaction: DatabaseTransaction): Promise<void> {
  const head = await transaction.get<{ revision: number }>('crmAccessMeta', 'head');
  transaction.put('crmAccessMeta', 'head', { revision: (head?.revision ?? 0) + 1 });
}
