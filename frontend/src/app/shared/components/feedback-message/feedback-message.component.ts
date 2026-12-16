import {
  afterRenderEffect,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { FeedbackService } from '../../../core/services/feedback.service';
import type { FeedbackTone } from '../../../core/stores/feedback.store';

let sequence = 0;
/** Ponte de apresentação: mantém a mensagem na origem e permite reabrir o aviso. */
@Component({
  selector: 'app-feedback-message',
  templateUrl: './feedback-message.component.html',
})
export class FeedbackMessageComponent {
  readonly message = input.required<string>();
  readonly title = input('');
  readonly tone = input<FeedbackTone>('error');
  readonly retryLabel = input('');
  readonly autoOpen = input(true);
  readonly linkLabel = input('Ver aviso');
  readonly retried = output<void>();
  readonly dismissed = output<void>();
  private readonly feedback = inject(FeedbackService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly id = `feedback-${++sequence}`;
  constructor() {
    afterRenderEffect(() => {
      this.message();
      this.title();
      this.tone();
      this.retryLabel();
      const autoOpen = this.autoOpen();
      untracked(() => {
        const visible = !this.element.nativeElement.closest('[hidden], dialog:not([open])');
        if (this.message() && autoOpen && visible) this.open();
        else this.feedback.remove(this.id, !this.message());
      });
    });
    inject(DestroyRef).onDestroy(() => this.feedback.remove(this.id));
  }
  protected open(): void {
    this.feedback.show({
      id: this.id,
      title:
        this.title() ||
        (this.tone() === 'error'
          ? 'Não foi possível concluir'
          : this.tone() === 'success'
            ? 'Concluído'
            : 'Informação'),
      message: this.message(),
      tone: this.tone(),
      actionLabel: this.retryLabel(),
      action: this.retryLabel() ? () => this.retried.emit() : undefined,
      dismissed: () => this.dismissed.emit(),
    });
  }
}
