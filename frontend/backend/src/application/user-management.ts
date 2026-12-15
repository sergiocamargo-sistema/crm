import type { CursorPage, PageRequest } from '../../../src/app/domain/contracts/pagination';
import type { UserAccessLookup } from '../../../src/app/domain/contracts/user-management';
import { MODULE_ACCESS_OPTIONS } from '../../../src/app/domain/module-access';
import { createHash, randomUUID } from 'node:crypto';
import { MAX_USER_ACCESS_BATCH } from '../../../src/app/domain/contracts/user-management';
import type {
  AccessPermissionOption,
  AccessRoleOption,
  UserAccessBatchPatch,
  UserAccessBatchResult,
  UserAccessBatchTarget,
  UserAccessDraft,
  UserAccessRecord,
  UserAccessHistory,
  UserManagementResult,
} from '../../../src/app/domain/contracts/user-management';
import type { DocumentDatabase, DatabaseDocument } from '../ports/document-database';
import { accessUser, validateAccess, type MemberAccess, type RequestContext } from './access';
import {
  incrementAccessRevision,
  invitationId,
  normalizedEmail,
  type ManagedAccess,
} from './access-records';
import {
  appendAudit,
  auditEntry,
  canManageUsers,
  grantedPermissions,
  memberPermissions,
  permissions,
} from './security';
import { ApplicationError } from './error';

const catalog: readonly AccessPermissionOption[] = [
  ...MODULE_ACCESS_OPTIONS,
  {
    id: 'records.revert',
    name: 'Reverter alterações',
    description:
      'Desfazer alterações pelo histórico, com confirmação e registro da reversão. Exige também as permissões da ação original.',
    adminOnly: false,
  },
  {
    id: 'records.read',
    name: 'Consultar registros',
    description:
      'Consultar registros nos módulos permitidos. Selecione também os módulos que a pessoa pode acessar.',
    adminOnly: false,
  },
  {
    id: 'records.write',
    name: 'Cadastrar e editar registros',
    description: 'Salvar munícipes, solicitações, interações, comentários e tarefas.',
    adminOnly: false,
  },
  {
    id: 'catalogs.manage',
    name: 'Gerenciar cadastros auxiliares',
    description:
      'Manter departamentos, padrões, colunas e categorias de munícipes, solicitações e tarefas.',
    adminOnly: false,
  },
  {
    id: 'automations.manage',
    name: 'Gerenciar automações',
    description: 'Configurar modelos, conjuntos e regras, e repetir execuções.',
    adminOnly: false,
  },
  {
    id: 'labels.manage',
    name: 'Gerenciar modelos de impressão',
    description: 'Manter modelos e formatos de etiquetas.',
    adminOnly: false,
  },
  {
    id: 'labels.print',
    name: 'Imprimir etiquetas',
    description: 'Preparar os dados dos munícipes para impressão.',
    adminOnly: false,
  },
  {
    id: 'files.upload',
    name: 'Enviar arquivos',
    description: 'Enviar fotos e anexos aos registros autorizados.',
    adminOnly: false,
  },
  {
    id: 'search.sync',
    name: 'Usar cache da busca',
    description:
      'Sincronizar o índice local de munícipes. Exige Acessar Munícipes e Consultar registros.',
    adminOnly: false,
  },
  {
    id: 'backups.notify',
    name: 'Receber avisos de backup',
    description:
      'Ver lembretes de backup local no sino. O acesso à área de backups continua restrito aos administradores autorizados.',
    adminOnly: false,
  },
  {
    id: 'access.manage',
    name: 'Gerenciar usuários e permissões',
    description:
      'Autorizar e desativar contas e definir suas permissões. Exclusivo de administradores.',
    adminOnly: true,
  },
];
const roles: readonly AccessRoleOption[] = [
  {
    id: 'member',
    name: 'Membro',
    description:
      'Acesso aos módulos comuns, consulta e edição de registros, envio de arquivos e cache da busca.',
    permissions: memberPermissions,
  },
  {
    id: 'admin',
    name: 'Administrador',
    description: 'Todas as permissões, incluindo gestão dos usuários.',
    permissions,
  },
];
interface Receipt<T = UserAccessRecord> {
  readonly fingerprint: string;
  readonly result: T;
}

function requireManager(
  context: RequestContext,
  member: MemberAccess | null,
): asserts member is MemberAccess {
  validateAccess(context.identity, member);
  if (!canManageUsers(member!))
    throw new ApplicationError(
      403,
      'PERMISSION_DENIED',
      'Somente administradores autorizados podem gerenciar usuários.',
    );
}
function record(document: DatabaseDocument<ManagedAccess>, pending: boolean): UserAccessRecord {
  const value = document.value;
  const email = typeof value.email === 'string' ? normalizedEmail(value.email) : '';
  return {
    id: document.id,
    version: value.version ?? 0,
    uid: pending ? null : document.id,
    status: pending || value.authenticationUid === null ? 'pending' : 'linked',
    name:
      (typeof value.name === 'string' ? value.name.trim() : '') ||
      email.split('@')[0] ||
      'Conta sem nome',
    email,
    role: value.role === 'admin' ? 'admin' : 'member',
    active: value.active === true,
    permissions:
      value.permissions === undefined
        ? null
        : Array.isArray(value.permissions)
          ? permissions.filter((p) => value.permissions!.includes(p))
          : [],
    effectivePermissions: grantedPermissions(value),
  };
}
function snapshot(value: UserAccessRecord): UserAccessDraft {
  return {
    name: value.name,
    email: value.email,
    role: value.role,
    active: value.active,
    permissions: value.permissions,
  };
}
function normalizeDraft(draft: UserAccessDraft): UserAccessDraft {
  const name = draft.name.trim().replace(/\s+/gu, ' ');
  const email = normalizedEmail(draft.email);
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/u.test(name))
    throw new ApplicationError(422, 'INVALID_INPUT', 'Informe um nome de até 120 caracteres.');
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
    throw new ApplicationError(422, 'INVALID_INPUT', 'Informe um e-mail válido.');
  return { name, email, ...normalizePolicy(draft) };
}

type AccessPolicy = Pick<UserAccessDraft, 'role' | 'active' | 'permissions'>;

function normalizePolicy(policy: AccessPolicy): AccessPolicy {
  const { role, active, permissions: custom } = policy;
  if (
    !['admin', 'member'].includes(role) ||
    typeof active !== 'boolean' ||
    (custom !== null && (!Array.isArray(custom) || custom.some((p) => !permissions.includes(p))))
  )
    throw new ApplicationError(422, 'INVALID_INPUT', 'Confira o perfil e as permissões.');
  const selected = custom === null ? null : permissions.filter((p) => custom.includes(p));
  if (role === 'member' && selected?.includes('access.manage'))
    throw new ApplicationError(
      422,
      'INVALID_PERMISSIONS',
      'A gestão de usuários exige o perfil Administrador.',
    );
  if (
    selected?.includes('search.sync') &&
    (!selected.includes('records.read') || !selected.includes('citizens.access'))
  )
    throw new ApplicationError(
      422,
      'INVALID_PERMISSIONS',
      'O cache da busca exige Acessar Munícipes e Consultar registros.',
    );
  return { role, active, permissions: selected };
}

function batchPolicy(user: UserAccessRecord, patch: UserAccessBatchPatch): AccessPolicy {
  const role = patch.role ?? user.role;
  const active = patch.active ?? user.active;
  const { permissions: operation } = patch;
  const existing =
    user.role === 'admin' && role === 'member'
      ? (user.permissions?.filter((permission) => permission !== 'access.manage') ?? null)
      : user.permissions;
  let custom = existing;
  if (operation.mode === 'profile') custom = null;
  if (operation.mode === 'replace') custom = operation.values;
  if (operation.mode === 'add' || operation.mode === 'remove') {
    const current = existing ?? (role === 'admin' ? permissions : memberPermissions);
    const next = new Set(current);
    for (const permission of operation.values) {
      if (operation.mode === 'add') next.add(permission);
      else next.delete(permission);
    }
    if (operation.mode === 'remove' && (!next.has('records.read') || !next.has('citizens.access')))
      next.delete('search.sync');
    if (next.size !== current.length || current.some((permission) => !next.has(permission)))
      custom = [...next];
  }
  return normalizePolicy({ role, active, permissions: custom });
}

/** Administração por caso de uso, sem tipos Firebase ou operações de conta Google. */
export class UserManagement {
  constructor(private readonly database: DocumentDatabase) {}

  async load(
    context: RequestContext,
    query: string,
    includeHistory = true,
  ): Promise<UserManagementResult> {
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    const [members, invitations, history] = await Promise.all([
      this.database.find<ManagedAccess>('teamAccess'),
      this.database.find<ManagedAccess>('crmAccessInvitations'),
      includeHistory
        ? this.database.find<UserAccessHistory>('crmAccessHistory', {
            order: { field: 'occurredAt', direction: 'descending' },
            limit: 100,
          })
        : Promise.resolve([]),
    ]);
    const all = [
      ...members.map((item) => record(item, false)),
      ...invitations.map((item) => record(item, true)),
    ];
    const text = query.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    // Revalidar antes de devolver nomes, e-mails e histórico administrativo.
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    return {
      actorId: context.identity.id,
      total: all.length,
      permissions: catalog,
      roles,
      users: all
        .filter((user) =>
          `${user.name} ${user.email}`
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .includes(text),
        )
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id)),
      history: history.map(({ value }) => value),
    };
  }

  async targets(
    context: RequestContext,
    targets: readonly UserAccessLookup[],
  ): Promise<readonly UserAccessRecord[]> {
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    if (targets.length > MAX_USER_ACCESS_BATCH)
      throw new ApplicationError(400, 'INVALID_INPUT', 'Informe até 100 acessos.');
    const results = await Promise.all(
      targets.map(async (target) => {
        if (!/^[\w-]{1,160}$/u.test(target.id))
          throw new ApplicationError(400, 'INVALID_INPUT', 'Acesso inválido.');
        const [member, invitation] = await Promise.all([
          this.database.get<ManagedAccess>('teamAccess', target.id),
          this.database.get<ManagedAccess>('crmAccessInvitations', target.id),
        ]);
        if (member) return [record({ id: target.id, value: member }, false)];
        if (invitation) return [record({ id: target.id, value: invitation }, true)];
        if (!target.email) return [];
        const email = normalizedEmail(target.email);
        const [members, invitations] = await Promise.all([
          this.database.find<ManagedAccess>('teamAccess', {
            filters: [{ field: 'email', operator: 'equals', value: email }],
            limit: 2,
          }),
          this.database.find<ManagedAccess>('crmAccessInvitations', {
            filters: [{ field: 'email', operator: 'equals', value: email }],
            limit: 2,
          }),
        ]);
        return [
          ...members.map((item) => record(item, false)),
          ...invitations.map((item) => record(item, true)),
        ];
      }),
    );
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    return [...new Map(results.flat().map((user) => [user.id, user])).values()];
  }

  async history(
    context: RequestContext,
    page: PageRequest,
  ): Promise<CursorPage<UserAccessHistory>> {
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    if (
      !Number.isInteger(page.limit) ||
      page.limit < 1 ||
      page.limit > 100 ||
      (page.cursor?.length ?? 0) > 2048
    )
      throw new ApplicationError(400, 'INVALID_PAGE_SIZE', 'Use uma página de até 100 alterações.');
    const version = await this.database.get<{ revision: number }>('crmAccessMeta', 'head');
    const revision = version?.revision ?? 0;
    let after: { id: string; occurredAt: string } | undefined;
    if (page.cursor) {
      let cursor: unknown;
      try {
        cursor = JSON.parse(Buffer.from(page.cursor, 'base64url').toString());
      } catch {
        throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
      }
      if (
        !cursor ||
        typeof cursor !== 'object' ||
        Reflect.get(cursor, 'actor') !== context.actor.id ||
        typeof Reflect.get(cursor, 'id') !== 'string' ||
        typeof Reflect.get(cursor, 'occurredAt') !== 'string' ||
        !/^[\w-]{1,160}$/u.test(Reflect.get(cursor, 'id') as string) ||
        !Number.isFinite(Date.parse(Reflect.get(cursor, 'occurredAt') as string))
      )
        throw new ApplicationError(400, 'INVALID_CURSOR', 'Continuação inválida.');
      if (Reflect.get(cursor, 'revision') !== revision)
        throw new ApplicationError(409, 'PAGE_EXPIRED', 'O histórico mudou. Atualize a lista.');
      after = {
        id: Reflect.get(cursor, 'id') as string,
        occurredAt: Reflect.get(cursor, 'occurredAt') as string,
      };
    }
    const [rows, total] = await Promise.all([
      this.database.find<UserAccessHistory>('crmAccessHistory', {
        order: { field: 'occurredAt', direction: 'descending' },
        startAfterId: after?.id,
        startAfterValue: after?.occurredAt,
        limit: page.limit + 1,
      }),
      this.database.count
        ? this.database.count('crmAccessHistory')
        : this.database.find('crmAccessHistory', { select: [] }).then((items) => items.length),
    ]);
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    const confirmed = await this.database.get<{ revision: number }>('crmAccessMeta', 'head');
    if ((confirmed?.revision ?? 0) !== revision)
      throw new ApplicationError(409, 'PAGE_EXPIRED', 'O histórico mudou. Atualize a lista.');
    const selected = rows.slice(0, page.limit);
    const last = selected.at(-1);
    return {
      epoch: 'access-history',
      revision,
      items: selected.map(({ value }) => value),
      matchedTotal: total,
      nextCursor:
        rows.length > page.limit && last
          ? Buffer.from(
              JSON.stringify({
                actor: context.actor.id,
                revision,
                id: last.id,
                occurredAt: last.value.occurredAt,
              }),
            ).toString('base64url')
          : null,
    };
  }

  async save(
    context: RequestContext,
    id: string | null,
    version: number | null,
    input: UserAccessDraft,
    requestId: string,
  ): Promise<UserAccessRecord> {
    requireManager(context, context.member);
    const draft = normalizeDraft(input);
    if (
      (id === null && version !== null) ||
      (id !== null && (!Number.isSafeInteger(version) || version! < 0))
    )
      throw new ApplicationError(422, 'INVALID_VERSION', 'Recarregue a lista antes de editar.');
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ id, version, draft }))
      .digest('hex');
    const receiptId = createHash('sha256')
      .update(`access:${context.identity.id}:${requestId}`)
      .digest('hex');
    return this.database.atomic(async (transaction) => {
      const [actor, members, invitations, receipt] = await Promise.all([
        transaction.get<MemberAccess>('teamAccess', context.identity.id),
        transaction.find<ManagedAccess>('teamAccess'),
        transaction.find<ManagedAccess>('crmAccessInvitations'),
        transaction.get<Receipt>('crmReceipts', receiptId),
      ]);
      requireManager(context, actor);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint)
          throw new ApplicationError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Esta operação já foi usada com outros dados.',
          );
        return receipt.result;
      }
      const previous =
        id === null
          ? undefined
          : (members.find((user) => user.id === id) ?? invitations.find((user) => user.id === id));
      if (id !== null && (!previous || (previous.value.version ?? 0) !== version))
        throw new ApplicationError(
          409,
          'VERSION_CONFLICT',
          'Este acesso foi alterado. Recarregue a lista e revise seu rascunho.',
        );
      const pending = id === null || invitations.some((user) => user.id === id);
      const linkedEmailChanged =
        previous && !pending && normalizedEmail(previous.value.email) !== draft.email;
      const entries = [...members, ...invitations];
      if (
        entries.some((user) => user.id !== id && normalizedEmail(user.value.email) === draft.email)
      )
        throw new ApplicationError(
          409,
          'EMAIL_IN_USE',
          'Este e-mail já possui um acesso cadastrado.',
        );
      let targetId = id ?? invitationId(draft.email);
      // O ID de um convite editado permanece estável, inclusive nas autorias importadas.
      // Reautorizar o e-mail anterior não pode sobrescrever esse mesmo documento.
      while (id === null && entries.some((user) => user.id === targetId))
        targetId = `pending-${randomUUID()}`;
      const now = new Date().toISOString();
      const { permissions: custom, ...fields } = draft;
      const { permissions: _oldPermissions, ...previousFields } = previous?.value ?? {};
      const value: ManagedAccess = {
        ...previousFields,
        ...fields,
        ...(custom === null ? {} : { permissions: custom }),
        ...(linkedEmailChanged ? { authenticationUid: null } : {}),
        ...(!pending && previous ? { handle: accessUser(targetId, previous.value).handle } : {}),
        version: (previous?.value.version ?? 0) + 1,
        createdAt: previous?.value.createdAt ?? now,
        updatedAt: now,
      };
      const next = record({ id: targetId, value }, pending);
      if (!pending && !canManageUsers(value)) {
        const managers = members.filter(
          (user) => user.id !== targetId && canManageUsers(user.value),
        );
        if (canManageUsers(previous!.value) && !managers.length)
          throw new ApplicationError(
            409,
            'LAST_ADMIN',
            'Mantenha pelo menos um administrador ativo com permissão para gerenciar usuários.',
          );
        if (targetId === context.identity.id)
          throw new ApplicationError(
            422,
            'SELF_ACCESS_CHANGE',
            'Peça a outro administrador para retirar seu acesso de administração.',
          );
      }
      const before = previous ? snapshot(record(previous, pending)) : null;
      const canonicalBefore = before && {
        ...before,
        name: before.name.trim().replace(/\s+/gu, ' '),
        email: normalizedEmail(before.email),
        permissions:
          before.permissions === null
            ? null
            : permissions.filter((p) => before.permissions!.includes(p)),
      };
      const previousPermissionsValid =
        previous &&
        ['admin', 'member'].includes(previous.value.role) &&
        typeof previous.value.active === 'boolean' &&
        (previous.value.permissions === undefined ||
          (Array.isArray(previous.value.permissions) &&
            previous.value.permissions.every((p) => permissions.includes(p))));
      if (
        previous &&
        previousPermissionsValid &&
        JSON.stringify(canonicalBefore) === JSON.stringify(draft)
      ) {
        const result = record(previous, pending);
        transaction.put('crmReceipts', receiptId, {
          fingerprint,
          result,
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        });
        return result;
      }
      const history: UserAccessHistory = {
        id: randomUUID(),
        actorId: context.identity.id,
        actorName: actor!.name?.trim() || context.actor.name,
        subjectId: targetId,
        occurredAt: now,
        before: previous ? snapshot(record(previous, pending)) : null,
        after: draft,
      };
      await incrementAccessRevision(transaction);
      transaction.put(pending ? 'crmAccessInvitations' : 'teamAccess', targetId, value);
      transaction.put('crmAccessHistory', history.id, {
        ...history,
        expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      });
      appendAudit(
        transaction,
        auditEntry({ ...context, resourceIds: [targetId] }, 'saveUserAccess', 'committed', {
          count: 1,
        }),
      );
      transaction.put('crmReceipts', receiptId, {
        fingerprint,
        result: next,
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      });
      return next;
    });
  }
  async saveBatch(
    context: RequestContext,
    targets: readonly UserAccessBatchTarget[],
    patch: UserAccessBatchPatch,
    requestId: string,
  ): Promise<UserAccessBatchResult> {
    requireManager(context, context.member);
    if (targets.length < 2 || targets.length > MAX_USER_ACCESS_BATCH)
      throw new ApplicationError(
        422,
        'INVALID_BATCH_SIZE',
        `Selecione de 2 a ${MAX_USER_ACCESS_BATCH} usuários.`,
      );
    if (
      new Set(targets.map(({ id }) => id)).size !== targets.length ||
      targets.some(({ id, version }) => !id.trim() || !Number.isSafeInteger(version) || version < 0)
    )
      throw new ApplicationError(422, 'INVALID_BATCH_TARGETS', 'Confira os usuários selecionados.');
    if (patch.role === null && patch.active === null && patch.permissions.mode === 'keep')
      throw new ApplicationError(422, 'INVALID_INPUT', 'Escolha pelo menos uma alteração.');
    if (
      'values' in patch.permissions &&
      (patch.permissions.values.some((permission) => !permissions.includes(permission)) ||
        (patch.permissions.mode !== 'replace' && !patch.permissions.values.length))
    )
      throw new ApplicationError(
        422,
        'INVALID_PERMISSIONS',
        'Selecione as permissões para alterar.',
      );

    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ targets, patch }))
      .digest('hex');
    const receiptId = createHash('sha256')
      .update(`access-batch:${context.identity.id}:${requestId}`)
      .digest('hex');
    return this.database.atomic(async (transaction) => {
      const [actor, members, invitations, receipt] = await Promise.all([
        transaction.get<MemberAccess>('teamAccess', context.identity.id),
        transaction.find<ManagedAccess>('teamAccess'),
        transaction.find<ManagedAccess>('crmAccessInvitations'),
        transaction.get<Receipt<UserAccessBatchResult>>('crmReceipts', receiptId),
      ]);
      requireManager(context, actor);
      if (receipt) {
        if (receipt.fingerprint !== fingerprint)
          throw new ApplicationError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'Esta operação já foi usada com outros dados.',
          );
        return receipt.result;
      }
      const byId = new Map([...members, ...invitations].map((item) => [item.id, item]));
      const pendingIds = new Set(invitations.map(({ id }) => id));
      const now = new Date().toISOString();
      const changes = targets.map(({ id, version }) => {
        const previous = byId.get(id);
        if (!previous || (previous.value.version ?? 0) !== version)
          throw new ApplicationError(
            409,
            'VERSION_CONFLICT',
            'Um acesso do lote foi alterado. Recarregue os usuários e revise as mudanças.',
          );
        const pending = pendingIds.has(id);
        const before = record(previous, pending);
        const policy = batchPolicy(before, patch);
        const { permissions: custom, ...fields } = policy;
        const changed =
          before.role !== policy.role ||
          before.active !== policy.active ||
          JSON.stringify(before.permissions) !== JSON.stringify(custom);
        const { permissions: _old, ...metadata } = previous.value;
        const value: ManagedAccess = changed
          ? {
              ...metadata,
              ...fields,
              ...(custom === null ? {} : { permissions: custom }),
              version: version + 1,
              updatedAt: now,
            }
          : previous.value;
        const after = changed ? record({ id, value }, pending) : before;
        return { id, pending, before, after, value, changed };
      });
      const planned = new Map(changes.map(({ id, value }) => [id, value]));
      if (
        !members.some(({ id, value }) => {
          const access = planned.get(id) ?? value;
          return access.authenticationUid !== null && canManageUsers(access);
        })
      )
        throw new ApplicationError(
          409,
          'LAST_ADMIN',
          'Mantenha pelo menos um administrador ativo com permissão para gerenciar usuários.',
        );
      if (!canManageUsers(planned.get(context.identity.id) ?? actor))
        throw new ApplicationError(
          422,
          'SELF_ACCESS_CHANGE',
          'Peça a outro administrador para retirar seu acesso de administração.',
        );
      const changed = changes.filter((change) => change.changed);
      if (changed.length) {
        await incrementAccessRevision(transaction);
        const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
        for (const { id, pending, before, after, value } of changed) {
          const history: UserAccessHistory = {
            id: randomUUID(),
            actorId: context.identity.id,
            actorName: actor.name?.trim() || context.actor.name,
            subjectId: id,
            occurredAt: now,
            before: snapshot(before),
            after: snapshot(after),
          };
          transaction.put(pending ? 'crmAccessInvitations' : 'teamAccess', id, value);
          transaction.put('crmAccessHistory', history.id, { ...history, expiresAt });
        }
        appendAudit(
          transaction,
          auditEntry(
            { ...context, resourceIds: changed.map(({ id }) => id) },
            'saveUserAccessBatch',
            'committed',
            { count: changed.length },
          ),
        );
      }
      const result = { users: changes.map(({ after }) => after), changedCount: changed.length };
      transaction.put('crmReceipts', receiptId, {
        fingerprint,
        result,
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      });
      return result;
    });
  }
}
