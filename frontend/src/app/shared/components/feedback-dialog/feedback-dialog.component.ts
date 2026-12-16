import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FeedbackService } from '../../../core/services/feedback.service';
import { ManagementDialogComponent } from '../management-dialog/management-dialog.component';

@Component({
  selector: 'app-feedback-dialog',
  imports: [ManagementDialogComponent],
  templateUrl: './feedback-dialog.component.html',
})
export class FeedbackDialogComponent {
  protected readonly service = inject(FeedbackService);
  protected readonly current = this.service.store.current;
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild.required(ManagementDialogComponent);
  private shown: string | null = null;
  private closing: string | null = null;
  private readonly closeRevision = signal(0);
  protected readonly returnFocus = signal<HTMLElement | null>(null);
  protected readonly message = computed(() => {
    const raw = this.current()?.message ?? '';
    if (/appcheck\/recaptcha-error|appcheck\/token-error|reCAPTCHA error/iu.test(raw))
      return 'Não foi possível verificar a segurança desta sessão. Tente novamente. Se continuar, recarregue a página e confira sua conexão.';
    return raw;
  });
  protected readonly technicalDetails = computed(() =>
    this.message() !== this.current()?.message ? this.current()?.message : '',
  );
  constructor() {
    afterRenderEffect(() => {
      const entry = this.current();
      this.closeRevision();
      untracked(() => {
        if (!entry) {
          if (this.shown) {
            this.closing = this.shown;
            this.dialog().closeAfterSuccess();
          }
          this.shown = null;
        } else if (entry.id !== this.shown) {
          if (this.closing) return;
          const alreadyOpen = this.shown !== null;
          this.shown = entry.id;
          this.returnFocus.set(entry.returnFocus ?? this.document.getElementById('main-content'));
          if (alreadyOpen) return;
          const focused = this.document.activeElement;
          this.dialog().open(focused instanceof HTMLElement ? focused : undefined);
        }
      });
    });
  }
  protected closed(): void {
    const id = this.closing ?? this.shown;
    this.closing = null;
    if (this.shown === id) this.shown = null;
    if (id) this.service.dismiss(id);
    this.closeRevision.update((value) => value + 1);
  }
  protected dismiss(): void {
    this.closing = this.shown;
    this.dialog().close();
  }
  protected retry(): void {
    const id = this.shown;
    this.closing = id;
    this.dialog().close();
    this.shown = null;
    if (id) this.service.act(id);
  }
}
