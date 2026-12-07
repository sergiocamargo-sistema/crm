import { AuthorizedRouteDirective } from '../../../shared/directives/authorized-route.directive';
import { afterNextRender, Component, effect, inject, Injector, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ManagementDialogComponent } from '../../../shared/components/management-dialog/management-dialog.component';
import { ToastComponent } from '../../../shared/components/toast/toast.component';
import { BackupService } from '../services/backup.service';

@Component({
  selector: 'app-backup-prompt',
  imports: [AuthorizedRouteDirective, RouterLink, ManagementDialogComponent, ToastComponent],
  templateUrl: './backup-prompt.component.html',
})
export class BackupPromptComponent {
  protected readonly state = inject(BackupService).store;
  private readonly dialog = viewChild.required<ManagementDialogComponent>('dialog');
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  constructor() {
    effect(() => {
      const prompt = this.state.prompt();
      afterNextRender(
        () => {
          if (!prompt || this.router.url.startsWith('/configuracoes/backups'))
            this.dialog().close();
          else this.dialog().open();
        },
        { injector: this.injector },
      );
    });
  }
}
