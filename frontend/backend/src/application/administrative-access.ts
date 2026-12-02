import type { DatabaseReader } from '../ports/document-database';
import { validateAccess, type MemberAccess, type RequestContext } from './access';
import { ApplicationError } from './error';
import { requirePermission, type Permission } from './security';

export function requireAdministrator(
  context: RequestContext,
  member: MemberAccess,
  additionalPermissions: readonly Permission[] = [],
): void {
  if (member.role !== 'admin')
    throw new ApplicationError(
      403,
      'ADMIN_REQUIRED',
      'Somente um administrador pode cadastrar por esta entrada.',
    );
  requirePermission(member, 'records.write');
  requirePermission(member, 'records.read');
  for (const permission of additionalPermissions) requirePermission(member, permission);
  if (context.actor.id !== context.identity.id)
    throw new ApplicationError(403, 'INVALID_EXECUTOR', 'Identidade do executor inválida.');
}

export async function validateAdministrator(
  reader: DatabaseReader,
  context: RequestContext,
  additionalPermissions: readonly Permission[] = [],
): Promise<void> {
  const member = await reader.get<MemberAccess>('teamAccess', context.identity.id);
  validateAccess(context.identity, member);
  requireAdministrator(context, member!, additionalPermissions);
}
