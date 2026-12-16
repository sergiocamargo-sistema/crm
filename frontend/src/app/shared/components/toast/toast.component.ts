import { Component, DestroyRef, effect, inject, input, output, untracked } from '@angular/core';
import { FeedbackService } from '../../../core/services/feedback.service';

let sequence = 0;
/** Compatibilidade dos consumidores existentes: avisos agora usam o modal compartilhado. */
@Component({
  selector: 'app-toast',
  templateUrl: './toast.component.html',
})
export class ToastComponent {
  readonly message = input.required<string>();
  readonly messageId = input(0);
  readonly tone = input<'info' | 'success' | 'error'>('info');
  readonly durationMs = input(5000);
  readonly returnFocus = input<HTMLElement | null>(null);
  readonly dismissed = output<void>();
  private readonly feedback = inject(FeedbackService);
  private readonly id = `notice-${++sequence}`;
  constructor() {
    effect(() => {
      const message = this.message();
      this.messageId();
      const tone = this.tone();
      const returnFocus = this.returnFocus();
      untracked(() => {
        if (!message) {
          this.feedback.remove(this.id, true);
          return;
        }
        this.feedback.show({
          id: this.id,
          message,
          tone,
          returnFocus,
          title:
            tone === 'error'
              ? 'Não foi possível concluir'
              : tone === 'success'
                ? 'Concluído'
                : 'Informação',
          dismissed: () => this.dismissed.emit(),
        });
      });
    });
    inject(DestroyRef).onDestroy(() => this.feedback.remove(this.id));
  }
}
