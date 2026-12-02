import { TestBed } from '@angular/core/testing';
import { ApiClient } from './api-client';
import { CachedCitizenSearch } from './citizen-search-cache';
import { SessionContext } from './session-context';
import type { SearchCachePage } from '../../domain/contracts/backend-api';

it('mantém busca em memória com IndexedDB indisponível e descarta os registros ao sair', async () => {
  const record = {
    id: 'person-test',
    name: 'Pessoa de teste',
    initials: 'PT',
    neighborhood: 'Centro',
    phone: '11999990000',
    whatsappUrl: '',
    socialLinks: [],
    searchText: 'pessoa de teste centro 11999990000',
  };
  const page: SearchCachePage = {
    epoch: 'search-v2:test',
    revision: 1,
    reset: true,
    records: [record],
    removedIds: [],
    nextPage: null,
  };
  const call = vi.fn().mockResolvedValue(page);
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { call } }] });
  const context = TestBed.inject(SessionContext);
  const repository = TestBed.inject(CachedCitizenSearch);
  expect(await repository.search('pessoa')).toEqual([]);
  expect(call).not.toHaveBeenCalled();
  const actor = { id: 'user-test', name: 'Equipe', initials: 'ET', handle: 'equipe' };
  context.set({ actor, users: [actor] });
  TestBed.tick();
  const people = await repository.search('pessoa');
  expect(people).toHaveLength(1);
  expect(people[0].id).toBe(record.id);
  expect(people[0]).not.toHaveProperty('searchText');
  context.set(null);
  TestBed.tick();
  expect(await repository.search('pessoa')).toEqual([]);
});

it('revogar a consulta apaga o índice do mesmo usuário e leitura sem cache usa busca remota', async () => {
  const person = {
    id: 'private-person',
    name: 'Pessoa restrita',
    initials: 'PR',
    neighborhood: '',
    phone: '',
    whatsappUrl: '',
    socialLinks: [],
  };
  const page: SearchCachePage = {
    epoch: 'search-v2:policy',
    revision: 1,
    reset: true,
    records: [{ ...person, searchText: 'pessoa restrita' }],
    removedIds: [],
    nextPage: null,
  };
  const call = vi
    .fn()
    .mockImplementation(async (operation: string) =>
      operation === 'syncCitizenSearch' ? page : [person],
    );
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { call } }] });
  const session = TestBed.inject(SessionContext);
  const repository = TestBed.inject(CachedCitizenSearch);
  const actor = { id: 'policy-user', name: 'Equipe', initials: 'ET', handle: 'equipe' };
  session.set({
    actor,
    users: [actor],
    access: { canManageUsers: false, permissions: ['records.read', 'search.sync'] },
  });
  TestBed.tick();
  expect(await repository.search('pessoa')).toEqual([person]);
  session.set({ actor, users: [actor], access: { canManageUsers: false, permissions: [] } });
  TestBed.tick();
  expect(await repository.search('pessoa')).toEqual([]);
  expect(sessionStorage.getItem('gabinete-search-key-v2-policy-user')).toBeNull();
  session.set({
    actor,
    users: [actor],
    access: { canManageUsers: false, permissions: ['records.read'] },
  });
  TestBed.tick();
  expect(await repository.search('pessoa')).toEqual([person]);
  expect(call).toHaveBeenLastCalledWith('searchCitizens', 'pessoa', 100);
});

it('uma sincronização iniciada antes da revogação não repõe o cache', async () => {
  let release: ((page: SearchCachePage) => void) | undefined;
  const pending = new Promise<SearchCachePage>((resolve) => {
    release = resolve;
  });
  const call = vi.fn().mockReturnValue(pending);
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { call } }] });
  const session = TestBed.inject(SessionContext);
  const repository = TestBed.inject(CachedCitizenSearch);
  const actor = { id: 'revoked-user', name: 'Equipe', initials: 'ET', handle: 'equipe' };
  session.set({
    actor,
    users: [actor],
    access: { canManageUsers: false, permissions: ['records.read', 'search.sync'] },
  });
  TestBed.tick();
  const previous = repository.search('pessoa');
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith('syncCitizenSearch', null, 0, null));
  session.set({ actor, users: [actor], access: { canManageUsers: false, permissions: [] } });
  TestBed.tick();
  release!({
    epoch: 'search-v2:revoked',
    revision: 1,
    reset: true,
    records: [
      {
        id: 'private',
        name: 'Pessoa restrita',
        initials: 'PR',
        neighborhood: '',
        phone: '',
        whatsappUrl: '',
        socialLinks: [],
        searchText: 'pessoa restrita',
      },
    ],
    removedIds: [],
    nextPage: null,
  });
  expect(await previous).toEqual([]);
  expect(await repository.search('pessoa')).toEqual([]);
});
