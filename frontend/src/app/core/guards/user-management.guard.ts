import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { SessionContext } from '../backend/session-context';
import { AuthService } from '../services/auth.service';

export const userManagementGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const session = inject(SessionContext);
  const router = inject(Router);
  await auth.ready;
  return session.profile()?.access?.canManageUsers === true || router.createUrlTree(['/']);
};
