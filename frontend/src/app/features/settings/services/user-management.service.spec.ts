import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../../core/backend/api-client';
import { SessionContext } from '../../../core/backend/session-context';
import type { TeamProfile } from '../../../domain/contracts/backend-api';
import type {
  UserAccessDraft,
  UserAccessRecord,
  UserManagementResult,
} from '../../../domain/contracts/user-management';
import {
  USER_MANAGEMENT_REPOSITORY,
  type UserManagementRepository,
} from '../repositories/user-management.repository';
import { UserManagementService } from './user-management.service';

const actor = {
  id: 'administrator-test',
  name: 'Administrador de teste',
  initials: 'AT',
  handle: 'administrador',
};
const draft: UserAccessDraft = {
  name: 'Usuário de teste',
  email: 'usuario@example.test',
  role: 'member',
  active: true,
  permissions: ['records.read'],
};
const person = (id = 'member-test', version = 1): UserAccessRecord => ({
  ...draft,
  id,
  uid: id,
  version,
  status: 'linked',
  effectivePermissions: ['records.read'],
});
const response = (user = person()): UserManagementResult => ({
  actorId: actor.id,
  users: [user],
  total: 1,
  permissions: [
    {
      id: 'records.read',
      name: 'Consultar registros',
      description: 'Permite consultar os registros.',
      adminOnly: false,
    },
  ],
  roles: [
    {
      id: 'member',
      name: 'Membro',
      description: 'Membro da equipe.',
      permissions: ['records.read'],
    },
  ],
  history: [
    {
      id: 'history-test',
      actorId: actor.id,
      actorName: actor.name,
      subjectId: user.id,
      occurredAt: '2026-11-30T12:00:00.000Z',
      before: null,
      after: draft,
    },
  ],
});
const profile = (canManageUsers: boolean): TeamProfile => ({
  actor,
  users: [actor],
  access: {
    canManageUsers,
    permissions: canManageUsers ? ['access.manage', 'records.read'] : ['records.read'],
  },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function setup(canManageUsers = true) {
  const load = vi
    .fn<UserManagementRepository['loadUserManagement']>()
    .mockResolvedValue(response());
  const save = vi.fn<UserManagementRepository['saveUserAccess']>().mockResolvedValue(person());
  TestBed.configureTestingModule({
    providers: [
      {
        provide: USER_MANAGEMENT_REPOSITORY,
        useValue: { loadUserManagement: load, saveUserAccess: save },
      },
    ],
  });
  const session = TestBed.inject(SessionContext);
  session.set(profile(canManageUsers));
  const service = TestBed.inject(UserManagementService);
  return { load, save, session, service };
}
async function settle(): Promise<void> {
  await Promise.resolve();
  TestBed.tick();
}

beforeEach(() => TestBed.resetTestingModule());

it('não consulta a gestão nem expõe dados quando a sessão não permite administrar usuários', () => {
  const { load, service, session } = setup(false);
  TestBed.tick();
  expect(load).not.toHaveBeenCalled();
  expect(service.store.users()).toEqual([]);
  expect(service.store.forbidden()).toBe(true);
  session.set(null);
  service.reload();
  TestBed.tick();
  expect(load).not.toHaveBeenCalled();
});

it('descarta uma resposta antiga quando a busca já mudou', async () => {
  const { load, service } = setup();
  const previous = deferred<UserManagementResult>(),
    current = deferred<UserManagementResult>();
  load.mockImplementation((query) => (query === 'anterior' ? previous.promise : current.promise));
  service.store.search.set({ text: 'anterior' });
  TestBed.tick();
  service.store.search.set({ text: 'atual' });
  TestBed.tick();
  current.resolve(response(person('current-user')));
  await settle();
  expect(service.store.users()[0]?.id).toBe('current-user');
  previous.resolve(response(person('old-user')));
  await settle();
  expect(service.store.users()[0]?.id).toBe('current-user');
  expect(service.store.loading()).toBe(false);
});

it('limpa usuários, catálogos e histórico ao perder a permissão e ignora a resposta que estava em trânsito', async () => {
  const { load, session, service } = setup();
  TestBed.tick();
  await settle();
  expect(service.store.users()).toHaveLength(1);
  expect(service.store.history()).toHaveLength(1);
  const pending = deferred<UserManagementResult>();
  load.mockReturnValueOnce(pending.promise);
  service.store.search.set({ text: 'pendente' });
  TestBed.tick();
  session.set(profile(false));
  TestBed.tick();
  expect(service.store.users()).toEqual([]);
  expect(service.store.history()).toEqual([]);
  expect(service.store.permissions()).toEqual([]);
  expect(service.store.roles()).toEqual([]);
  expect(service.store.actorId()).toBe('');
  pending.resolve(response(person('late-user')));
  await settle();
  expect(service.store.users()).toEqual([]);
  expect(service.store.forbidden()).toBe(true);
});

it('limpa dados privados quando uma atualização da listagem recebe 403', async () => {
  const { load, service } = setup();
  TestBed.tick();
  await settle();
  load.mockRejectedValueOnce(new ApiError(403, 'PERMISSION_DENIED', 'Acesso negado.'));
  service.reload();
  TestBed.tick();
  await settle();
  expect(service.store.users()).toEqual([]);
  expect(service.store.history()).toEqual([]);
  expect(service.store.forbidden()).toBe(true);
});

it('limpa dados privados se o backend revogar a autorização durante uma gravação', async () => {
  const { save, service } = setup();
  TestBed.tick();
  await settle();
  save.mockRejectedValueOnce(new ApiError(403, 'PERMISSION_DENIED', 'Acesso negado.'));
  expect(await service.save('member-test', 1, draft)).toBeNull();
  expect(service.store.users()).toEqual([]);
  expect(service.store.history()).toEqual([]);
  expect(service.store.actionError()).toBe('Acesso negado.');
  expect(service.store.saving()).toBe(false);
});

it('distingue conflito de versão de e-mail duplicado e preserva o comando recusado', async () => {
  const { save, service } = setup();
  TestBed.tick();
  await settle();
  const localDraft: UserAccessDraft = { ...draft, name: 'Rascunho local' };
  save.mockRejectedValueOnce(
    new ApiError(409, 'VERSION_CONFLICT', 'Outro administrador alterou o acesso.'),
  );
  expect(await service.save('member-test', 1, localDraft)).toBeNull();
  expect(service.store.conflict()).toBe(true);
  expect(localDraft).toEqual({ ...draft, name: 'Rascunho local' });
  save.mockRejectedValueOnce(new ApiError(409, 'EMAIL_IN_USE', 'Este e-mail já está autorizado.'));
  expect(await service.save(null, null, localDraft)).toBeNull();
  expect(service.store.conflict()).toBe(false);
  expect(service.store.actionError()).toBe('Este e-mail já está autorizado.');
});

it('recarrega a versão somente por solicitação explícita sem reenviar ou alterar o rascunho', async () => {
  const { load, save, service } = setup();
  TestBed.tick();
  await settle();
  const localDraft: UserAccessDraft = { ...draft, name: 'Edição preservada' };
  save.mockRejectedValueOnce(new ApiError(409, 'VERSION_CONFLICT', 'Versão antiga.'));
  await service.save('member-test', 1, localDraft);
  expect(save).toHaveBeenCalledTimes(1);
  load.mockResolvedValueOnce(response(person('member-test', 2)));
  const latest = await service.latest('member-test', draft.email);
  expect(latest?.version).toBe(2);
  expect(save).toHaveBeenCalledTimes(1);
  expect(service.store.conflict()).toBe(false);
  expect(localDraft.name).toBe('Edição preservada');
  await service.save(latest!.id, latest!.version, localDraft);
  expect(save).toHaveBeenLastCalledWith('member-test', 2, localDraft);
});

it('não sobrescreve uma política de sessão mais nova com a resposta de uma gravação anterior', async () => {
  const { save, service, session } = setup();
  TestBed.tick();
  await settle();
  const pending = deferred<UserAccessRecord>();
  save.mockReturnValueOnce(pending.promise);
  const saving = service.save(actor.id, 1, {
    ...draft,
    name: actor.name,
    email: 'administrator@example.test',
    role: 'admin',
    permissions: ['access.manage', 'records.read', 'records.write'],
  });
  const currentPolicy: TeamProfile = {
    ...profile(true),
    access: { canManageUsers: true, permissions: ['access.manage'] },
  };
  session.set(currentPolicy);
  pending.resolve({
    ...person(actor.id, 2),
    name: actor.name,
    email: 'administrator@example.test',
    role: 'admin',
    permissions: ['access.manage', 'records.read', 'records.write'],
    effectivePermissions: ['access.manage', 'records.read', 'records.write'],
  });
  await saving;
  expect(session.profile()).toBe(currentPolicy);
  expect(session.profile()?.access?.permissions).toEqual(['access.manage']);
});
