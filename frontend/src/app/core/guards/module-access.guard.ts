import { inject } from '@angular/core';
import { Router, type CanActivateChildFn } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { ModuleAccessService } from '../services/module-access.service';

export const moduleAccessGuard: CanActivateChildFn = async (_route, state) => {
  const auth = inject(AuthService);
  const access = inject(ModuleAccessService);
  const router = inject(Router);
  await auth.ready;
  return access.canOpen(state.url) || router.createUrlTree(['/']);
};
