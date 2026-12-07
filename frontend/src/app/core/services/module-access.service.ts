import { inject, Service } from '@angular/core';
import { PRIMARY_OUTLET, Router, type UrlSegmentGroup } from '@angular/router';
import { SessionContext } from '../backend/session-context';
import { canAccessRoute } from '../../domain/module-access';
import type { AccessPermission } from '../../domain/contracts/user-access';

@Service()
export class ModuleAccessService {
  private readonly session = inject(SessionContext);
  private readonly router = inject(Router);

  has(permission: AccessPermission): boolean {
    return this.session.profile()?.access?.permissions.includes(permission) === true;
  }

  canOpen(url: string): boolean {
    const profile = this.session.profile();
    if (!profile) return false;
    const segments: string[] = [];
    let group: UrlSegmentGroup | undefined = this.router.parseUrl(url).root;
    while (group) {
      segments.push(...group.segments.map((segment) => segment.path));
      group = group.children[PRIMARY_OUTLET];
    }
    return canAccessRoute(
      '/' + segments.join('/'),
      profile.access?.permissions ?? [],
      profile.access?.canManageUsers === true,
    );
  }
}
