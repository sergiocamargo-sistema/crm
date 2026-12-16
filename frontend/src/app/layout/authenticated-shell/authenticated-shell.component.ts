import { FeedbackMessageComponent } from '../../shared/components/feedback-message/feedback-message.component';
import { LoadingSpinnerComponent } from '../../shared/components/loading-spinner/loading-spinner.component';
import { ModuleAccessService } from '../../core/services/module-access.service';
import { Component, computed, effect, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { WorkspaceSyncService } from '../../core/services/workspace-sync.service';
import { DataConnection } from '../../core/backend/data-connection';
import { AuthStore } from '../../core/stores/auth.store';
import { AppHeaderComponent } from '../app-header/app-header.component';

@Component({
  imports: [FeedbackMessageComponent, LoadingSpinnerComponent, RouterOutlet, AppHeaderComponent],
  selector: 'app-authenticated-shell',
  styleUrl: './authenticated-shell.component.scss',
  templateUrl: './authenticated-shell.component.html',
})
export class AuthenticatedShellComponent {
  private readonly sync = inject(WorkspaceSyncService);
  protected readonly data = inject(DataConnection);
  protected readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly access = inject(ModuleAccessService);
  protected readonly routeAllowed = computed(() => {
    this.router.currentNavigation();
    return this.access.canOpen(this.router.url);
  });

  constructor() {
    effect(() => {
      const session = this.auth.session();
      const navigating = this.router.currentNavigation();
      const allowed = this.routeAllowed();
      if (session.status === 'authorized' && !navigating && !allowed) {
        void this.router.navigate(['/'], { replaceUrl: true });
      }
      if (session.status !== 'loading' && session.status !== 'authorized' && !navigating) {
        void this.router.navigate(['/login'], {
          queryParams: { returnUrl: this.router.url },
          replaceUrl: true,
        });
      }
    });
  }
}
