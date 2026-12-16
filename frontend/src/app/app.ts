import { FeedbackDialogComponent } from './shared/components/feedback-dialog/feedback-dialog.component';
import { NavigationRecoveryService } from './core/services/navigation-recovery.service';
import { ToastComponent } from './shared/components/toast/toast.component';
import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthStore } from './core/stores/auth.store';
import { BackendActivityStore } from './core/stores/backend-activity.store';
import { LoadingSpinnerComponent } from './shared/components/loading-spinner/loading-spinner.component';
import { supportsNativePopover } from './shared/browser/popover-support';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, LoadingSpinnerComponent, ToastComponent, FeedbackDialogComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly navigation = inject(NavigationRecoveryService);
  private readonly document = inject(DOCUMENT);
  protected readonly navigationReturnFocus = computed(() => {
    this.navigation.messageId();
    return this.document.getElementById('main-content');
  });
  private readonly activity = inject(BackendActivityStore);
  private readonly auth = inject(AuthStore);
  protected readonly busy = computed(() => this.activity.busy() || this.auth.busy());
  protected readonly nativePopover = supportsNativePopover(inject(DOCUMENT));
  private readonly indicator = viewChild.required<ElementRef<HTMLElement>>('backendActivity');

  constructor() {
    afterRenderEffect(() => {
      if (!this.nativePopover) return;
      const indicator = this.indicator().nativeElement;
      const open = indicator.matches(':popover-open');
      // A camada nativa mantém o indicador visível também sobre diálogos modais.
      // Sem foco automático ou bloqueio dos controles que já estão na tela.
      if (this.busy() && !open) indicator.showPopover();
      else if (!this.busy() && open) indicator.hidePopover();
    });
  }
}
