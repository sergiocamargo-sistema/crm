import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { actor, harness, result } from './fixtures';
import { createApi, type ApiReply } from '../src/http/api';
import { MemoryDatabase } from '../src/infrastructure/memory-database';
import { AccessService, accessUser } from '../src/application/access';
import { ApplicationError } from '../src/application/error';
import { UserManagement } from '../src/application/user-management';
import { exportBackup, readBackup } from '../src/application/backup';
import type {
  DatabaseDocument,
  DatabaseQuery,
  DatabaseTransaction,
} from '../src/ports/document-database';
import type { VerifiedIdentity } from '../src/ports/identity-provider';
import type {
  AccessPermission,
  UserAccessDraft,
  UserAccessHistory,
  UserAccessRecord,
  UserManagementResult,
} from '../../src/app/domain/contracts/user-management';

type Harness = Awaited<ReturnType<typeof harness>>;
interface StoredAccess {
  readonly name?: string;
  readonly handle?: string;
  readonly email: string;
  readonly role: 'admin' | 'member';
  readonly active: boolean;
  readonly permissions?: readonly AccessPermission[];
  readonly version?: number;
}

const draft = (extra: Partial<UserAccessDraft> = {}): UserAccessDraft => ({
  name: 'Colaborador de teste',
  email: 'colaborador@tests.invalid',
  role: 'member',
  active: true,
  permissions: null,
  ...extra,
});
const identity = (id: string, email: string): VerifiedIdentity => ({
  ...actor,
  id,
  email,
  name: 'Conta Google de teste',
});

/** Outra identidade verificada usa a mesma API e o mesmo banco, sem login ou rede reais. */
function asIdentity(api: Harness, user: VerifiedIdentity) {
  const handle = createApi({
    database: api.database,
    storage: api.storage,
    identity: { verify: async () => user },
    allowedOrigins: [],
  });
  return {
    session: (): Promise<ApiReply> =>
      handle({
        method: 'GET',
        path: '/v1/session',
        headers: { authorization: 'Bearer synthetic-identity' },
        body: new Uint8Array(),
      }),
    action: (
      operation: string,
      args: readonly unknown[] = [],
      requestId = randomUUID(),
    ): Promise<ApiReply> =>
      handle({
        method: 'POST',
        path: '/v1/actions',
        headers: { authorization: 'Bearer synthetic-identity', 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify({ operation, args, requestId })),
      }),
  };
}

const save = async (api: Harness, value = draft()): Promise<UserAccessRecord> =>
  result<UserAccessRecord>(await api.action('saveUserAccess', [null, null, value]));
const load = async (api: Harness, query = ''): Promise<UserManagementResult> =>
  result<UserManagementResult>(await api.action('loadUserManagement', [query]));
const problemCode = (reply: ApiReply): string => (reply.body as { code: string }).code;

test('administrador cadastra autorização pendente e recebe catálogo/perfis sem criar outro usuário Firebase', async () => {
  const api = await harness();
  const created = await save(api, draft({ email: ' Colaborador@Tests.invalid ' }));
  const expectedId = `pending-${createHash('sha256').update('colaborador@tests.invalid').digest('hex')}`;
  assert.equal(created.id, expectedId);
  assert.equal(created.email, 'colaborador@tests.invalid');
  assert.equal(created.status, 'pending');
  assert.equal(created.uid, null);
  assert.equal(created.permissions, null);
  assert.deepEqual([...created.effectivePermissions].sort(), [
    'files.upload',
    'records.read',
    'records.write',
    'search.sync',
  ]);
  assert.equal((await api.database.find('teamAccess')).length, 1);
  assert.ok(await api.database.get('crmAccessInvitations', expectedId));
  const loaded = await load(api);
  assert.equal(loaded.actorId, actor.id);
  assert.ok(loaded.users.some(({ id }) => id === created.id));
  assert.ok(loaded.permissions.some(({ id, adminOnly }) => id === 'access.manage' && adminOnly));
  assert.ok(
    loaded.roles.some(
      ({ id, permissions }) => id === 'admin' && permissions.includes('access.manage'),
    ),
  );
  assert.ok(loaded.history.some(({ after }) => after.email === created.email));
  assert.equal((await load(api, 'COLABORADOR')).users.length, 1);
});

test('primeiro login Google verificado reivindica o convite uma vez e não autoriza outro UID pelo mesmo e-mail', async () => {
  const api = await harness();
  const pending = await save(api);
  const google = identity('new-google-user', pending.email);
  const client = asIdentity(api, google);
  const entered = await client.session();
  assert.equal(entered.status, 200, JSON.stringify(entered.body));
  assert.equal(
    (entered.body as { profile: { actor: { id: string } } }).profile.actor.id,
    google.id,
  );
  assert.equal(
    (await api.database.get<StoredAccess>('teamAccess', google.id))?.email,
    pending.email,
  );
  const storedHandle = (await api.database.get<StoredAccess>('teamAccess', google.id))?.handle;
  assert.ok(storedHandle);
  assert.equal(
    (entered.body as { profile: { actor: { handle: string } } }).profile.actor.handle,
    storedHandle,
  );
  assert.equal(await api.database.get('crmAccessInvitations', pending.id), null);
  assert.equal((await client.session()).status, 200);
  assert.equal((await api.database.find('teamAccess')).length, 2);
  const linked = (await load(api)).users.find(({ uid }) => uid === google.id);
  assert.equal(linked?.status, 'linked');
  const replacement = asIdentity(api, identity('another-google-user', pending.email));
  assert.equal((await replacement.session()).status, 403);
  assert.equal(await api.database.get('teamAccess', 'another-google-user'), null);
});

test('convite inativo e identidades sem e-mail verificado ou de outro provedor não recebem vínculo', async () => {
  const api = await harness();
  const pending = await save(api, draft({ active: false }));
  const google = identity('inactive-invitation-user', pending.email);
  assert.equal((await asIdentity(api, google).session()).status, 403);
  assert.equal(await api.database.get('teamAccess', google.id), null);
  const enabled = result<UserAccessRecord>(
    await api.action('saveUserAccess', [pending.id, pending.version, draft()]),
  );
  for (const invalid of [
    { ...google, emailVerified: false },
    { ...google, provider: 'password' },
  ]) {
    assert.equal((await asIdentity(api, invalid).session()).status, 403);
    assert.equal(await api.database.get('teamAccess', google.id), null);
  }
  assert.ok(await api.database.get('crmAccessInvitations', enabled.id));
  assert.equal((await asIdentity(api, google).session()).status, 200);
});

test('membro não lê nem altera acessos mesmo que receba access.manage por configuração administrativa incorreta', async () => {
  const api = await harness();
  const user = identity('member-without-administration', 'member-two@tests.invalid');
  const client = asIdentity(api, user);
  for (const permissions of [undefined, ['records.read', 'access.manage'] as const]) {
    await api.database.atomic(async (tx) =>
      tx.put('teamAccess', user.id, {
        email: user.email,
        name: user.name,
        active: true,
        role: 'member',
        ...(permissions ? { permissions } : {}),
      }),
    );
    assert.equal((await client.action('loadUserManagement', [''])).status, 403);
    assert.equal((await client.action('saveUserAccess', [null, null, draft()])).status, 403);
  }
  assert.equal((await api.database.find('crmAccessInvitations')).length, 0);
});

test('autorizações respeitam unicidade, versão e edição do e-mail antes do vínculo Google', async () => {
  const api = await harness();
  const pending = await save(api);
  const duplicate = await api.action('saveUserAccess', [
    null,
    null,
    draft({ email: 'COLABORADOR@TESTS.INVALID' }),
  ]);
  assert.equal(duplicate.status, 409);
  assert.equal(problemCode(duplicate), 'EMAIL_IN_USE');
  const stale = await api.action('saveUserAccess', [
    pending.id,
    pending.version + 1,
    draft({ name: 'Nome obsoleto' }),
  ]);
  assert.equal(stale.status, 409);
  assert.equal(problemCode(stale), 'VERSION_CONFLICT');
  const latest = result<UserAccessRecord>(
    await api.action('saveUserAccess', [
      pending.id,
      pending.version,
      draft({ name: 'Nome atualizado', permissions: ['records.read'] }),
    ]),
  );
  assert.equal(latest.version, pending.version + 1);
  assert.deepEqual(latest.effectivePermissions, ['records.read']);
  const renamed = result<UserAccessRecord>(
    await api.action('saveUserAccess', [
      latest.id,
      latest.version,
      draft({
        name: latest.name,
        email: ' Outra@Tests.invalid ',
        permissions: latest.permissions,
      }),
    ]),
  );
  assert.equal(renamed.id, pending.id);
  assert.equal(renamed.version, latest.version + 1);
  assert.equal(renamed.status, 'pending');
  assert.equal(renamed.uid, null);
  assert.deepEqual(renamed.effectivePermissions, latest.effectivePermissions);
  const stored = (await load(api)).users.find(({ id }) => id === latest.id);
  assert.equal(stored?.name, 'Nome atualizado');
  assert.equal(stored?.email, 'outra@tests.invalid');
  const history = (await load(api)).history.find(
    ({ before, after }) => before?.email === pending.email && after.email === renamed.email,
  );
  assert.equal(history?.subjectId, pending.id);
});

test('reautorizar o e-mail anterior preserva o convite editado e ambos permitem o login correto', async () => {
  const api = await harness();
  const pending = await save(api);
  const renamed = result<UserAccessRecord>(
    await api.action('saveUserAccess', [
      pending.id,
      pending.version,
      draft({ email: 'corrigido@tests.invalid' }),
    ]),
  );
  assert.equal(renamed.id, pending.id);
  assert.equal(
    (await asIdentity(api, identity('old-email-before-authorization', pending.email)).session())
      .status,
    403,
  );
  const restored = await save(api);
  assert.notEqual(restored.id, pending.id);
  assert.match(restored.id, /^pending-[0-9a-f-]{36}$/u);
  assert.equal(
    (await api.database.get<StoredAccess>('crmAccessInvitations', pending.id))?.email,
    renamed.email,
  );
  assert.equal((await api.database.find('crmAccessInvitations')).length, 2);
  for (const [uid, email] of [
    ['corrected-email-user', renamed.email],
    ['reauthorized-email-user', restored.email],
  ]) {
    assert.equal((await asIdentity(api, identity(uid, email)).session()).status, 200);
    assert.equal((await api.database.get<StoredAccess>('teamAccess', uid))?.email, email);
  }
  assert.equal((await api.database.find('crmAccessInvitations')).length, 0);
});

test('editar e-mail pendente não duplica outra autorização ou conta vinculada', async () => {
  const api = await harness();
  const pending = await save(api);
  const other = await save(api, draft({ email: 'outro@tests.invalid' }));
  for (const email of [other.email.toUpperCase(), actor.email]) {
    const duplicate = await api.action('saveUserAccess', [
      pending.id,
      pending.version,
      draft({ email }),
    ]);
    assert.equal(duplicate.status, 409);
    assert.equal(problemCode(duplicate), 'EMAIL_IN_USE');
  }
  assert.equal(
    (await api.database.get<StoredAccess>('crmAccessInvitations', pending.id))?.email,
    pending.email,
  );
});

test('e-mail de conta Google vinculada permanece imutável sem afetar seu acesso', async () => {
  const api = await harness();
  const pending = await save(api);
  const google = identity('linked-email-user', pending.email);
  const client = asIdentity(api, google);
  assert.equal((await client.session()).status, 200);
  const linked = (await load(api)).users.find(({ uid }) => uid === google.id)!;
  const changed = await api.action('saveUserAccess', [
    linked.id,
    linked.version,
    draft({ email: 'outra-conta@tests.invalid' }),
  ]);
  assert.equal(changed.status, 422);
  assert.equal(problemCode(changed), 'EMAIL_IMMUTABLE');
  assert.equal(
    (await api.database.get<StoredAccess>('teamAccess', google.id))?.email,
    pending.email,
  );
  assert.equal((await client.session()).status, 200);
  assert.equal((await api.database.find('crmAccessInvitations')).length, 0);
});

test('login preserva convite legado por hash mesmo com e-mail ainda sem normalização', async () => {
  const api = await harness();
  const pending = await save(api);
  const stored = await api.database.get<StoredAccess>('crmAccessInvitations', pending.id);
  assert.ok(stored);
  await api.database.atomic(async (tx) =>
    tx.put('crmAccessInvitations', pending.id, {
      ...stored,
      email: ' Colaborador@Tests.invalid ',
    }),
  );
  const google = identity('legacy-pending-email-user', pending.email);
  assert.equal((await asIdentity(api, google).session()).status, 200);
  assert.equal(await api.database.get('crmAccessInvitations', pending.id), null);
});

test('convites ambíguos não autorizam o primeiro login, incluindo duplicado legado por hash', async () => {
  const api = await harness();
  const pending = await save(api);
  const stored = await api.database.get<StoredAccess>('crmAccessInvitations', pending.id);
  assert.ok(stored);
  await api.database.atomic(async (tx) => {
    tx.put('crmAccessInvitations', pending.id, {
      ...stored,
      email: ' Colaborador@Tests.invalid ',
    });
    tx.put('crmAccessInvitations', 'pending-duplicate', stored);
  });
  const google = identity('ambiguous-pending-email-user', pending.email);
  assert.equal((await asIdentity(api, google).session()).status, 403);
  assert.equal(await api.database.get('teamAccess', google.id), null);
  assert.equal((await api.database.find('crmAccessInvitations')).length, 2);
});

test('edição concorrente do e-mail impede reivindicação pelo endereço anterior', async () => {
  class BeforeClaimDatabase extends MemoryDatabase {
    beforeNextAtomic: (() => Promise<void>) | undefined;
    override async atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T> {
      const before = this.beforeNextAtomic;
      this.beforeNextAtomic = undefined;
      if (before) await before();
      return super.atomic(action);
    }
  }
  const database = new BeforeClaimDatabase();
  const api = await harness(database);
  const pending = await save(api);
  const corrected = draft({ email: 'concurrent-correction@tests.invalid' });
  database.beforeNextAtomic = async () => {
    result(await api.action('saveUserAccess', [pending.id, pending.version, corrected]));
  };
  const old = identity('concurrent-old-email-user', pending.email);
  assert.equal((await asIdentity(api, old).session()).status, 403);
  assert.equal(await database.get('teamAccess', old.id), null);
  assert.equal(
    (await database.get<StoredAccess>('crmAccessInvitations', pending.id))?.email,
    corrected.email,
  );
  const current = identity('concurrent-corrected-email-user', corrected.email);
  assert.equal((await asIdentity(api, current).session()).status, 200);
});

test('desativar o vínculo impede novas chamadas e não permite recriar convite para a mesma conta', async () => {
  const api = await harness();
  const pending = await save(api);
  const google = identity('revoked-google-user', pending.email);
  const client = asIdentity(api, google);
  assert.equal((await client.session()).status, 200);
  const linked = (await load(api)).users.find(({ uid }) => uid === google.id)!;
  result(await api.action('saveUserAccess', [linked.id, linked.version, draft({ active: false })]));
  assert.equal((await client.session()).status, 403);
  assert.equal((await client.action('loadTeam')).status, 403);
  const duplicate = await api.action('saveUserAccess', [null, null, draft()]);
  assert.equal(duplicate.status, 409);
  assert.equal(problemCode(duplicate), 'EMAIL_IN_USE');
});

test('membro não pode receber administração de acessos e o administrador não pode retirar o próprio acesso', async () => {
  const api = await harness();
  const escalation = await api.action('saveUserAccess', [
    null,
    null,
    draft({ permissions: ['records.read', 'access.manage'] }),
  ]);
  assert.equal(escalation.status, 422);
  const self = (await load(api)).users.find(({ uid }) => uid === actor.id)!;
  const ownDraft: UserAccessDraft = {
    name: self.name,
    email: self.email,
    role: self.role,
    active: true,
    permissions: null,
  };
  for (const change of [
    { active: false },
    { role: 'member' as const },
    { permissions: ['records.read'] as const },
  ]) {
    const rejected = await api.action('saveUserAccess', [
      self.id,
      self.version,
      { ...ownDraft, ...change },
    ]);
    assert.ok([403, 409, 422].includes(rejected.status), JSON.stringify(rejected.body));
  }
  const kept = await api.database.get<StoredAccess>('teamAccess', actor.id);
  assert.equal(kept?.active, true);
  assert.equal(kept?.role, 'admin');
});

test('um administrador pendente não substitui o último administrador vinculado', async () => {
  const api = await harness();
  await save(api, draft({ role: 'admin' }));
  const self = (await load(api)).users.find(({ uid }) => uid === actor.id)!;
  const rejected = await api.action('saveUserAccess', [
    self.id,
    self.version,
    {
      name: self.name,
      email: self.email,
      role: 'member',
      active: true,
      permissions: null,
    },
  ]);
  assert.ok([403, 409, 422].includes(rejected.status), JSON.stringify(rejected.body));
  assert.equal((await api.database.get<StoredAccess>('teamAccess', actor.id))?.role, 'admin');
});

test('duas desativações concorrentes de administradores preservam um administrador ativo', async () => {
  const api = await harness();
  const second = identity('second-active-admin', 'admin-two@tests.invalid');
  await api.database.atomic(async (tx) =>
    tx.put('teamAccess', second.id, {
      email: second.email,
      name: second.name,
      role: 'admin',
      active: true,
    }),
  );
  const users = (await load(api)).users;
  const firstRecord = users.find(({ uid }) => uid === actor.id)!;
  const secondRecord = users.find(({ uid }) => uid === second.id)!;
  const secondClient = asIdentity(api, second);
  const replies = await Promise.all([
    api.action('saveUserAccess', [
      secondRecord.id,
      secondRecord.version,
      {
        name: secondRecord.name,
        email: secondRecord.email,
        role: 'admin',
        active: false,
        permissions: null,
      },
    ]),
    secondClient.action('saveUserAccess', [
      firstRecord.id,
      firstRecord.version,
      {
        name: firstRecord.name,
        email: firstRecord.email,
        role: 'admin',
        active: false,
        permissions: null,
      },
    ]),
  ]);
  assert.equal(replies.filter(({ status }) => status === 200).length, 1, JSON.stringify(replies));
  assert.ok(
    replies.some(({ status }) => [403, 409].includes(status)),
    JSON.stringify(replies),
  );
  const kept = (await api.database.find<StoredAccess>('teamAccess')).filter(
    ({ value }) => value.active && value.role === 'admin',
  );
  assert.equal(kept.length, 1);
});

test('repetição idempotente não duplica convite/histórico e rejeita reutilização da chave com outro conteúdo', async () => {
  const api = await harness();
  const requestId = randomUUID();
  const first = result<UserAccessRecord>(
    await api.action('saveUserAccess', [null, null, draft()], requestId),
  );
  const repeated = result<UserAccessRecord>(
    await api.action('saveUserAccess', [null, null, draft()], requestId),
  );
  assert.deepEqual(repeated, first);
  assert.equal((await api.database.find('crmAccessInvitations')).length, 1);
  const history = await api.database.find<UserAccessHistory>('crmAccessHistory');
  assert.equal(history.filter(({ value }) => value.after.email === first.email).length, 1);
  const conflict = await api.action(
    'saveUserAccess',
    [null, null, draft({ name: 'Outra alteração' })],
    requestId,
  );
  assert.equal(conflict.status, 409);
  assert.equal(problemCode(conflict), 'IDEMPOTENCY_CONFLICT');
  const audit = JSON.stringify(await api.database.find('crmSecurityAudit'));
  assert.equal(audit.includes(first.email), false);
  assert.equal(audit.includes(first.name), false);
});

test('falha de histórico reverte a autorização e não modifica registros de negócio ou notificações', async () => {
  class HistoryFailureDatabase extends MemoryDatabase {
    override atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T> {
      return super.atomic((transaction) =>
        action({
          ...transaction,
          put: (collection, id, value): void => {
            if (collection === 'crmAccessHistory') throw new Error('Histórico indisponível');
            transaction.put(collection, id, value);
          },
        }),
      );
    }
  }
  const api = await harness(new HistoryFailureDatabase());
  result(await api.action('createCitizen', [api.citizen('Registro a preservar')]));
  await api.database.atomic(async (tx) => {
    tx.put('crmNotifications', 'notification-unchanged', {
      id: 'notification-unchanged',
      recipientId: actor.id,
      actor: actor.name,
      taskId: 'task-test',
      taskTitle: 'Tarefa preservada',
      commentId: null,
      createdAt: '2026-11-30T12:00:00.000Z',
      readAt: null,
    });
  });
  const records = await api.database.find('crmRecords');
  const notifications = await api.database.find('crmNotifications');
  const reply = await api.action('saveUserAccess', [null, null, draft()]);
  assert.equal(reply.status, 500);
  assert.equal((await api.database.find('crmAccessInvitations')).length, 0);
  assert.equal((await api.database.find('teamAccess')).length, 1);
  assert.equal((await api.database.find('crmAccessHistory')).length, 0);
  assert.deepEqual(await api.database.find('crmRecords'), records);
  assert.deepEqual(await api.database.find('crmNotifications'), notifications);
});

test('permissão revogada após autorizar o contexto impede a gravação administrativa', async () => {
  const api = await harness();
  const access = new AccessService({ verify: async () => actor }, api.database);
  const context = await access.authorize('synthetic-identity');
  const previous = await api.database.get<StoredAccess>('teamAccess', actor.id);
  assert.ok(previous);
  await api.database.atomic(async (tx) =>
    tx.put('teamAccess', actor.id, {
      ...previous,
      permissions: ['records.read'],
    }),
  );
  await assert.rejects(
    new UserManagement(api.database).save(context, null, null, draft(), randomUUID()),
    (error: unknown) =>
      error instanceof ApplicationError &&
      error.status === 403 &&
      error.code === 'PERMISSION_DENIED',
  );
  assert.equal((await api.database.find('crmAccessInvitations')).length, 0);
  assert.equal((await api.database.find('crmAccessHistory')).length, 0);
  assert.equal((await api.database.find('crmSecurityAudit')).length, 0);
});

test('editar o convite já reivindicado retorna conflito sem alterar o vínculo criado no login', async () => {
  const api = await harness();
  const pending = await save(api);
  const google = identity('claimed-before-edit', pending.email);
  assert.equal((await asIdentity(api, google).session()).status, 200);
  const stale = await api.action('saveUserAccess', [
    pending.id,
    pending.version,
    draft({ role: 'admin', name: 'Edição obsoleta' }),
  ]);
  assert.equal(stale.status, 409);
  assert.equal(problemCode(stale), 'VERSION_CONFLICT');
  const linked = await api.database.get<StoredAccess>('teamAccess', google.id);
  assert.equal(linked?.role, 'member');
  assert.equal(linked?.name, pending.name);
  assert.equal(await api.database.get('crmAccessInvitations', pending.id), null);
});

test('cache de busca exige leitura tanto na gravação quanto em uma configuração legada', async () => {
  const api = await harness();
  const invalid = await api.action('saveUserAccess', [
    null,
    null,
    draft({ permissions: ['search.sync'] }),
  ]);
  assert.equal(invalid.status, 422);
  assert.equal(problemCode(invalid), 'INVALID_PERMISSIONS');
  const google = identity('legacy-cache-without-read', 'cache-member@tests.invalid');
  await api.database.atomic(async (tx) =>
    tx.put('teamAccess', google.id, {
      email: google.email,
      name: google.name,
      active: true,
      role: 'member',
      permissions: ['search.sync'],
    }),
  );
  const client = asIdentity(api, google);
  const session = await client.session();
  assert.equal(session.status, 200);
  const granted = (
    session.body as { profile: { access: { permissions: readonly AccessPermission[] } } }
  ).profile.access.permissions;
  assert.equal(granted.includes('search.sync'), false);
  assert.equal((await client.action('syncCitizenSearch', [null, 0, null])).status, 403);
  const legacy = (await load(api)).users.find(({ uid }) => uid === google.id)!;
  const fixed = result<UserAccessRecord>(
    await api.action('saveUserAccess', [
      legacy.id,
      legacy.version,
      {
        name: legacy.name,
        email: legacy.email,
        active: true,
        role: 'member',
        permissions: ['records.read', 'search.sync'],
      },
    ]),
  );
  assert.deepEqual([...fixed.effectivePermissions].sort(), ['records.read', 'search.sync']);
  assert.equal((await client.action('syncCitizenSearch', [null, 0, null])).status, 200);
});

test('renomear um membro legado conserva seu identificador de menção e o persiste no vínculo', async () => {
  const api = await harness();
  const google = identity('legacy-mention-user', 'legacy-mention@tests.invalid');
  const legacy: StoredAccess = {
    name: 'Nome anterior',
    email: google.email,
    role: 'member',
    active: true,
  };
  await api.database.atomic(async (tx) => tx.put('teamAccess', google.id, legacy));
  const previousHandle = accessUser(google.id, legacy).handle;
  const current = (await load(api)).users.find(({ uid }) => uid === google.id)!;
  const updated = result<UserAccessRecord>(
    await api.action('saveUserAccess', [
      current.id,
      current.version,
      {
        name: 'Nome completamente novo',
        email: current.email,
        role: 'member',
        active: true,
        permissions: null,
      },
    ]),
  );
  assert.equal(updated.name, 'Nome completamente novo');
  const stored = await api.database.get<StoredAccess>('teamAccess', google.id);
  assert.equal(stored?.handle, previousHandle);
  const session = await asIdentity(api, google).session();
  assert.equal(session.status, 200);
  const profile = (session.body as { profile: { actor: { name: string; handle: string } } })
    .profile;
  assert.equal(profile.actor.name, updated.name);
  assert.equal(profile.actor.handle, previousHandle);
});

test('permissões legadas numéricas ou em objeto são exibidas sem concessões e podem ser reparadas', async () => {
  const api = await harness();
  for (const [index, invalid] of [7, { 'records.read': true }].entries()) {
    const google = identity(`malformed-permissions-${index}`, `malformed-${index}@tests.invalid`);
    await api.database.atomic(async (tx) =>
      tx.put('teamAccess', google.id, {
        name: google.name,
        email: google.email,
        role: 'member',
        active: true,
        version: 1,
        permissions: invalid,
      }),
    );
    const listed = (await load(api)).users.find(({ uid }) => uid === google.id)!;
    assert.deepEqual(listed.permissions, []);
    assert.deepEqual(listed.effectivePermissions, []);
    assert.equal((await asIdentity(api, google).session()).status, 403);
    // O DTO é idêntico ao estado desejado; mesmo assim o valor bruto inválido precisa ser reparado.
    const fixed = result<UserAccessRecord>(
      await api.action('saveUserAccess', [
        listed.id,
        listed.version,
        {
          name: listed.name,
          email: listed.email,
          role: 'member',
          active: true,
          permissions: [],
        },
      ]),
    );
    assert.equal(fixed.version, listed.version + 1);
    assert.deepEqual(
      (await api.database.get<StoredAccess>('teamAccess', google.id))?.permissions,
      [],
    );
    assert.equal((await asIdentity(api, google).session()).status, 200);
  }
});

test('alterações efetivas e primeiro login avançam a revisão de acessos e entram no backup portátil', async () => {
  const api = await harness();
  const revision = async (): Promise<number> =>
    (await api.database.get<{ revision: number }>('crmAccessMeta', 'head'))?.revision ?? 0;
  const businessHead = await api.database.get('crmMeta', 'head');
  assert.equal(await revision(), 0);
  const pending = await save(api);
  assert.equal(await revision(), 1);
  const editedDraft = draft({ name: 'Nome da autorização revisada' });
  const edited = result<UserAccessRecord>(
    await api.action('saveUserAccess', [pending.id, pending.version, editedDraft]),
  );
  assert.equal(await revision(), 2);
  const noChange = result<UserAccessRecord>(
    await api.action('saveUserAccess', [edited.id, edited.version, editedDraft]),
  );
  assert.equal(noChange.version, edited.version);
  assert.equal(await revision(), 2);
  const beforeClaim = readBackup(await exportBackup(api.database));
  assert.ok(beforeClaim.collections['crmAccessInvitations'].some(({ id }) => id === pending.id));
  assert.equal(beforeClaim.collections['crmAccessHistory'].length, 2);
  assert.ok(beforeClaim.collections['crmAccessMeta'].some(({ id }) => id === 'head'));
  const google = identity('backup-revision-member', pending.email);
  assert.equal((await asIdentity(api, google).session()).status, 200);
  assert.equal(await revision(), 3);
  assert.deepEqual(await api.database.get('crmMeta', 'head'), businessHead);
  const afterClaim = readBackup(await exportBackup(api.database));
  assert.ok(afterClaim.collections['teamAccess'].some(({ id }) => id === google.id));
  assert.equal(afterClaim.collections['crmAccessInvitations'].length, 0);
});

test('backup concorrente com primeiro login repete a leitura e não perde o vínculo nem o convite', async () => {
  class ClaimDuringBackupDatabase extends MemoryDatabase {
    onTeamAccessRead: (() => Promise<void>) | undefined;
    override async find<T>(
      collection: string,
      options: DatabaseQuery = {},
    ): Promise<readonly DatabaseDocument<T>[]> {
      const rows = await super.find<T>(collection, options);
      if (collection === 'teamAccess' && this.onTeamAccessRead) {
        const claim = this.onTeamAccessRead;
        this.onTeamAccessRead = undefined;
        await claim();
      }
      return rows;
    }
  }
  const database = new ClaimDuringBackupDatabase();
  const api = await harness(database);
  const pending = await save(api);
  const google = identity('claim-while-exporting', pending.email);
  const client = asIdentity(api, google);
  let claims = 0;
  database.onTeamAccessRead = async () => {
    claims++;
    assert.equal((await client.session()).status, 200);
  };
  const backup = readBackup(await exportBackup(database));
  assert.equal(claims, 1);
  assert.ok(backup.collections['teamAccess'].some(({ id }) => id === google.id));
  assert.equal(backup.collections['crmAccessInvitations'].length, 0);
  const exportedHead = backup.collections['crmAccessMeta'].find(({ id }) => id === 'head')
    ?.value as { revision: number };
  assert.equal(exportedHead.revision, 2);
  assert.equal(backup.collections['crmAccessHistory'].length, 1);
});
