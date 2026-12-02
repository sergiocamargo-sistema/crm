import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  type RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { SessionContext } from '../backend/session-context';
import { AuthService } from '../services/auth.service';
import { userManagementGuard } from './user-management.guard';

const actor = { id: 'user-test', name: 'Pessoa de teste', initials: 'PT', handle: 'pessoa' };
function setup(ready: Promise<void> = Promise.resolve()) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AuthService, useValue: { ready } }],
  });
  return { session: TestBed.inject(SessionContext), router: TestBed.inject(Router) };
}
function runGuard() {
  return TestBed.runInInjectionContext(() =>
    userManagementGuard(new ActivatedRouteSnapshot(), {
      url: '/configuracoes/usuarios',
    } as RouterStateSnapshot),
  );
}
beforeEach(() => TestBed.resetTestingModule());

it('aguarda a confirmação da sessão antes de decidir o acesso administrativo', async () => {
  let confirm!: () => void;
  const { session } = setup(
    new Promise<void>((resolve) => {
      confirm = resolve;
    }),
  );
  const pending = runGuard();
  let resolved = false;
  void Promise.resolve(pending).then(() => {
    resolved = true;
  });
  await Promise.resolve();
  expect(resolved).toBe(false);
  session.set({
    actor,
    users: [actor],
    access: { canManageUsers: true, permissions: ['access.manage'] },
  });
  confirm();
  expect(await pending).toBe(true);
});

it('redireciona para o início quando a sessão não autoriza a gestão, mesmo com uma lista local de permissões', async () => {
  const { session, router } = setup();
  session.set({
    actor,
    users: [actor],
    access: { canManageUsers: false, permissions: ['access.manage'] },
  });
  const result = await runGuard();
  expect(result).toBeInstanceOf(UrlTree);
  expect(router.serializeUrl(result as UrlTree)).toBe('/');
});

it('falha fechado quando não há capacidades administrativas na sessão', async () => {
  const { session, router } = setup();
  session.set({ actor, users: [actor] });
  expect(router.serializeUrl((await runGuard()) as UrlTree)).toBe('/');
});
