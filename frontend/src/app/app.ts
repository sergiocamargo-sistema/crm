import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthStore } from './core/stores/auth.store';
import { BackendActivityStore } from './core/stores/backend-activity.store';
import { LoadingSpinnerComponent } from './shared/components/loading-spinner/loading-spinner.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, LoadingSpinnerComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly activity = inject(BackendActivityStore);
  private readonly auth = inject(AuthStore);
  private readonly busy = computed(() => this.activity.busy() || this.auth.busy());
  private readonly indicator = viewChild.required<ElementRef<HTMLElement>>('backendActivity');

  constructor() {
    afterRenderEffect(() => {
      const indicator = this.indicator().nativeElement;
      const open = indicator.matches(':popover-open');
      // A camada nativa mantém o indicador visível também sobre diálogos modais.
      // Sem foco automático ou bloqueio dos controles que já estão na tela.
      if (this.busy() && !open) indicator.showPopover();
      else if (!this.busy() && open) indicator.hidePopover();
    });
  }
}
