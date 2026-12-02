import type { UserManagementResult } from '../../../domain/contracts/user-management';
import { UserManagementStore } from './user-management.store';

const response: UserManagementResult = {
  actorId: 'admin-test',
  users: [],
  total: 3,
  permissions: [
    { id: 'records.read', name: 'Leitura', description: 'Consultar registros.', adminOnly: false },
  ],
  roles: [{ id: 'member', name: 'Membro', description: 'Equipe.', permissions: ['records.read'] }],
  history: [],
};

it('identifica uma nova busca como pendente antes da próxima resposta e preserva o estado da busca', () => {
  const store = new UserManagementStore();
  store.receive(response, '');
  expect(store.loading()).toBe(false);
  store.search.set({ text: 'novo filtro' });
  expect(store.loading()).toBe(true);
  store.startLoading();
  store.receive({ ...response, total: 1 }, 'novo filtro');
  expect(store.loading()).toBe(false);
  expect(store.total()).toBe(1);
  expect(store.search().text).toBe('novo filtro');
});

it('remove catálogos e identificação administrativa quando o acesso é negado', () => {
  const store = new UserManagementStore();
  store.receive(response, '');
  expect(store.permissions()).toHaveLength(1);
  store.clear();
  expect(store.permissions()).toEqual([]);
  expect(store.roles()).toEqual([]);
  expect(store.actorId()).toBe('');
  expect(store.total()).toBe(0);
  expect(store.forbidden()).toBe(true);
  expect(store.loading()).toBe(false);
});
