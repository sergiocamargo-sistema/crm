import type { TeamProfile } from '../../../src/app/domain/contracts/backend-api';
import type { TeamUser } from '../../../src/app/core/models/collaboration';
import type {
  DatabaseDocument,
  DatabaseReader,
  DocumentDatabase,
} from '../ports/document-database';
import type { IdentityProvider, VerifiedIdentity } from '../ports/identity-provider';
import { ApplicationError } from './error';
import {
  appendAudit,
  auditEntry,
  canManageUsers,
  grantedPermissions,
  permissions,
  type Permission,
} from './security';
import {
  incrementAccessRevision,
  invitationId,
  normalizedEmail,
  type ManagedAccess,
} from './access-records';

const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface MemberAccess {
  readonly active: boolean;
  readonly email: string;
  /** Ausente: UID legado igual ao ID; null: aguarda vínculo do e-mail autorizado. */
  readonly authenticationUid?: string | null;
  readonly role: 'admin' | 'member';
  readonly name?: string;
  readonly handle?: string;
  readonly permissions?: readonly Permission[];
}

export interface RequestContext extends TeamProfile {
  readonly communicationOptOutChange?: { readonly citizenId: string; readonly value: boolean };
  readonly identity: VerifiedIdentity;
  readonly role: MemberAccess['role'];
  readonly member: MemberAccess;
  readonly traceId?: string;
  readonly operation?: import('../../../src/app/domain/contracts/backend-api').BackendOperation;
  readonly additionalPermissions?: readonly Permission[];
  readonly resourceIds?: readonly string[];
  readonly historyReverts?: string;
  readonly historyOriginal?: {
    readonly summary: string;
    readonly createdAt: string;
    readonly actorName: string;
  };
}

export function validateAccess(identity: VerifiedIdentity, member: MemberAccess | null): void {
  if (
    !identity.emailVerified ||
    identity.provider !== 'google.com' ||
    member?.active !== true ||
    (member.authenticationUid === undefined ? identity.id : member.authenticationUid) !==
      (identity.authenticationUid ?? identity.id) ||
    !['admin', 'member'].includes(member.role) ||
    (member.permissions !== undefined &&
      (!Array.isArray(member.permissions) ||
        member.permissions.some((item) => !permissions.includes(item)))) ||
    typeof member.email !== 'string' ||
    member.email.trim().toLowerCase() !== identity.email.trim().toLowerCase()
  ) {
    throw new ApplicationError(403, 'ACCESS_DENIED', 'Esta conta não tem acesso ao gabinete.');
  }
  if (
    identity.authenticatedAt !== undefined &&
    (!Number.isFinite(identity.authenticatedAt) ||
      Date.now() / 1000 - identity.authenticatedAt >= SESSION_MAX_AGE_SECONDS)
  )
    throw new ApplicationError(
      401,
      'SESSION_EXPIRED',
      'Sua sessão expirou. Entre novamente com o Google.',
    );
}

async function invitationForEmail(
  reader: DatabaseReader,
  email: string,
): Promise<DatabaseDocument<ManagedAccess> | null> {
  const normalized = normalizedEmail(email);
  const legacyId = invitationId(normalized);
  const [legacy, matches] = await Promise.all([
    reader.get<ManagedAccess>('crmAccessInvitations', legacyId),
    reader.find<ManagedAccess>('crmAccessInvitations', {
      filters: [{ field: 'email', operator: 'equals', value: normalized }],
      limit: 2,
    }),
  ]);
  // Convites antigos podem ter e-mail sem normalização; seus IDs por hash continuam válidos.
  const candidates = [...matches];
  if (
    legacy &&
    normalizedEmail(legacy.email) === normalized &&
    !matches.some(({ id }) => id === legacyId)
  )
    candidates.push({ id: legacyId, value: legacy });
  return candidates.length === 1 ? candidates[0] : null;
}

function identityForAccess(identity: VerifiedIdentity, id: string): VerifiedIdentity {
  return { ...identity, id, authenticationUid: identity.authenticationUid ?? identity.id };
}

async function memberForIdentity(
  reader: DatabaseReader,
  identity: VerifiedIdentity,
): Promise<DatabaseDocument<MemberAccess> | null> {
  const uid = identity.authenticationUid ?? identity.id;
  const direct = await reader.get<MemberAccess>('teamAccess', uid);
  if (direct && (direct.authenticationUid === undefined || direct.authenticationUid === uid))
    return { id: uid, value: direct };
  const matches = await reader.find<MemberAccess>('teamAccess', {
    filters: [{ field: 'authenticationUid', operator: 'equals', value: uid }],
    limit: 2,
  });
  if (matches.length > 1)
    throw new ApplicationError(403, 'ACCESS_DENIED', 'Esta conta não tem acesso ao gabinete.');
  return matches[0] ?? null;
}

export class AccessService {
  private teamCache: { expires: number; users: readonly TeamUser[] } | undefined;
  private teamPending: Promise<readonly TeamUser[]> | undefined;
  private teamGeneration = 0;
  constructor(
    private readonly identity: IdentityProvider,
    private readonly database: DocumentDatabase,
  ) {}
  invalidateTeamCache(): void {
    this.teamCache = undefined;
    this.teamGeneration++;
    this.teamPending = undefined;
  }

  async authorize(token: string, traceId?: string, includeTeam = true): Promise<RequestContext> {
    let identity: VerifiedIdentity;
    try {
      identity = await this.identity.verify(token);
    } catch {
      throw new ApplicationError(401, 'INVALID_SESSION', 'Entre novamente para continuar.');
    }
    const linked =
      (await memberForIdentity(this.database, identity)) ??
      (await this.claimReassignedAccess(identity, traceId));
    const member = linked?.value ?? (await this.claimInvitation(identity, traceId));
    if (linked) identity = identityForAccess(identity, linked.id);
    validateAccess(identity, member);
    const actor = accessUser(identity.id, member!);
    let users: readonly TeamUser[] = [actor];
    if (includeTeam) {
      const directory = await this.teamDirectory();
      users = [...directory.filter((user) => user.id !== actor.id), actor].sort((a, b) =>
        a.name.localeCompare(b.name, 'pt-BR'),
      );
    }
    return {
      identity,
      role: member!.role,
      member: member!,
      actor,
      users,
      traceId,
      access: { canManageUsers: canManageUsers(member!), permissions: grantedPermissions(member!) },
    };
  }

  private teamDirectory(): Promise<readonly TeamUser[]> {
    if (this.teamCache && this.teamCache.expires >= Date.now())
      return Promise.resolve(this.teamCache.users);
    if (this.teamPending) return this.teamPending;
    const generation = this.teamGeneration;
    const pending = this.database
      .find<MemberAccess>('teamAccess')
      .then((members) => {
        if (generation !== this.teamGeneration) return this.teamDirectory();
        const users = members
          .filter(({ value }) => value.active && ['admin', 'member'].includes(value.role))
          .map(({ id, value }) => accessUser(id, value));
        this.teamCache = { expires: Date.now() + 30_000, users };
        return users;
      })
      .finally(() => {
        if (this.teamPending === pending) this.teamPending = undefined;
      });
    this.teamPending = pending;
    return pending;
  }

  private async claimReassignedAccess(
    identity: VerifiedIdentity,
    traceId?: string,
  ): Promise<DatabaseDocument<MemberAccess> | null> {
    if (!identity.emailVerified || identity.provider !== 'google.com' || !identity.email)
      return null;
    const email = normalizedEmail(identity.email);
    const uid = identity.authenticationUid ?? identity.id;
    const candidates = await this.database.find<ManagedAccess>('teamAccess', {
      filters: [{ field: 'email', operator: 'equals', value: email }],
      limit: 2,
    });
    const candidate = candidates.length === 1 ? candidates[0] : undefined;
    if (
      !candidate?.value.active ||
      (candidate.value.authenticationUid !== null && candidate.value.authenticationUid !== uid)
    )
      return null;
    return this.database.atomic(async (transaction) => {
      // Conferir e-mail e UID na mesma visão antes de vincular uma identidade ao acesso estável.
      const members = await transaction.find<ManagedAccess>('teamAccess');
      const matches = members.filter(({ value }) => normalizedEmail(value.email) === email);
      const current = matches.length === 1 ? matches[0] : undefined;
      if (
        current?.id !== candidate.id ||
        !current.value.active ||
        (current.value.authenticationUid !== null && current.value.authenticationUid !== uid) ||
        members.some(
          ({ id, value }) =>
            id !== current.id &&
            (value.authenticationUid === undefined ? id : value.authenticationUid) === uid,
        )
      )
        return null;
      const verified = identityForAccess(identity, current.id);
      const bound: ManagedAccess = {
        ...current.value,
        authenticationUid: uid,
        version: (current.value.version ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      validateAccess(verified, bound);
      // Repetições e logins simultâneos não duplicam a revisão nem a auditoria do vínculo.
      if (current.value.authenticationUid === uid) return current;
      const actor = accessUser(current.id, bound);
      const member = { ...bound, handle: actor.handle };
      await incrementAccessRevision(transaction);
      transaction.put('teamAccess', current.id, member);
      appendAudit(
        transaction,
        auditEntry(
          {
            identity: verified,
            actor,
            users: [actor],
            member,
            role: member.role,
            traceId,
            resourceIds: [current.id],
          },
          'access.rebind',
          'committed',
          { count: 1 },
        ),
      );
      this.invalidateTeamCache();
      return { id: current.id, value: member };
    });
  }

  private async claimInvitation(
    identity: VerifiedIdentity,
    traceId?: string,
  ): Promise<MemberAccess | null> {
    if (!identity.emailVerified || identity.provider !== 'google.com' || !identity.email)
      return null;
    const candidate = await invitationForEmail(this.database, identity.email);
    if (!candidate?.value.active) return null;
    return this.database.atomic(async (transaction) => {
      const existing = await transaction.get<ManagedAccess>('teamAccess', identity.id);
      if (existing) return existing;
      const current = await invitationForEmail(transaction, identity.email);
      const invitation = current?.value;
      if (
        current?.id !== candidate.id ||
        !invitation?.active ||
        normalizedEmail(invitation.email) !== normalizedEmail(identity.email)
      )
        return null;
      // Um e-mail já vinculado a outro UID exige ação administrativa, nunca reatribuição automática.
      const members = await transaction.find<ManagedAccess>('teamAccess');
      if (
        members.some(
          ({ value }) => normalizedEmail(value.email) === normalizedEmail(identity.email),
        )
      )
        return null;
      validateAccess(identity, invitation);
      const bound = {
        ...invitation,
        version: (invitation.version ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      const actor = accessUser(identity.id, bound);
      const member = { ...bound, handle: actor.handle };
      await incrementAccessRevision(transaction);
      transaction.put('teamAccess', identity.id, member);
      transaction.remove('crmAccessInvitations', current.id);
      appendAudit(
        transaction,
        auditEntry(
          {
            identity,
            actor,
            users: [actor],
            member,
            role: member.role,
            traceId,
            resourceIds: [identity.id],
          },
          'access.claim',
          'committed',
          { count: 1 },
        ),
      );
      this.invalidateTeamCache();
      return member;
    });
  }
}

export function accessUser(id: string, member: MemberAccess): TeamUser {
  const name =
    (typeof member.name === 'string' ? member.name.trim() : '') ||
    normalizedEmail(member.email).split('@')[0] ||
    'Usuário';
  const parts = name.split(/\s+/u);
  return {
    id,
    name,
    handle:
      (typeof member.handle === 'string' ? member.handle.trim() : '') ||
      `${name
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '.')
        .replace(/^\.|\.$/gu, '')}.${id.slice(0, 6).toLowerCase()}`,
    initials: [parts[0], ...(parts.length > 1 ? [parts.at(-1)] : [])]
      .map((part) => part?.[0] ?? '')
      .join('')
      .toUpperCase(),
  };
}
