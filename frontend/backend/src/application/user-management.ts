import { MODULE_ACCESS_OPTIONS } from '../../../src/app/domain/module-access';
import { createHash, randomUUID } from 'node:crypto';
import type {
  AccessPermissionOption,
  AccessRoleOption,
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
    description: 'Manter departamentos, padrões, categorias, colunas e etiquetas de tarefas.',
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
interface Receipt {
  readonly fingerprint: string;
  readonly result: UserAccessRecord;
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
  if (
    !['admin', 'member'].includes(draft.role) ||
    typeof draft.active !== 'boolean' ||
    (draft.permissions !== null &&
      (!Array.isArray(draft.permissions) ||
        draft.permissions.some((p) => !permissions.includes(p))))
  )
    throw new ApplicationError(422, 'INVALID_INPUT', 'Confira o perfil e as permissões.');
  const selected =
    draft.permissions === null ? null : permissions.filter((p) => draft.permissions!.includes(p));
  if (draft.role === 'member' && selected?.includes('access.manage'))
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
  return { name, email, role: draft.role, active: draft.active, permissions: selected };
}

/** Administração por caso de uso, sem tipos Firebase ou operações de conta Google. */
export class UserManagement {
  constructor(private readonly database: DocumentDatabase) {}

  async load(context: RequestContext, query: string): Promise<UserManagementResult> {
    requireManager(
      context,
      await this.database.get<MemberAccess>('teamAccess', context.identity.id),
    );
    const [members, invitations, history] = await Promise.all([
      this.database.find<ManagedAccess>('teamAccess'),
      this.database.find<ManagedAccess>('crmAccessInvitations'),
      this.database.find<UserAccessHistory>('crmAccessHistory', {
        order: { field: 'occurredAt', direction: 'descending' },
        limit: 100,
      }),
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
}
