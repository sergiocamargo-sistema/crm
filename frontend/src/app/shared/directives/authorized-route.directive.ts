import { Directive, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ModuleAccessService } from '../../core/services/module-access.service';

/** Usa a mesma política da guarda para os atalhos das páginas e os links relacionados. */
@Directive({
  selector: '[appAuthorizedRoute]',
  host: { '[style.display]': 'allowed() ? null : "none"' },
})
export class AuthorizedRouteDirective {
  readonly appAuthorizedRoute = input<string>();
  private readonly link = inject(RouterLink, { self: true, optional: true });
  private readonly router = inject(Router);
  private readonly access = inject(ModuleAccessService);
  protected allowed(): boolean {
    const explicit = this.appAuthorizedRoute();
    if (explicit) return this.access.canOpen(explicit);
    const url = this.link?.urlTree;
    return !url || this.access.canOpen(this.router.serializeUrl(url));
  }
}
