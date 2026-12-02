import { Component, effect, ElementRef, inject, input, output } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

/** Aviso compartilhado com fechamento automático e pausa durante a interação. */
@Component({
  selector: 'app-toast',
  imports: [IconComponent],
  templateUrl: './toast.component.html',
})
export class ToastComponent {
  readonly message = input.required<string>();
  readonly messageId = input(0);
  readonly tone = input<'info' | 'success' | 'error'>('info');
  readonly durationMs = input(5000);
  readonly returnFocus = input<HTMLElement | null>(null);
  readonly dismissed = output<void>();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private hovered = false;
  private focused = false;

  constructor() {
    effect((cleanup) => {
      const message = this.message();
      this.messageId();
      if (!message) {
        this.hovered = false;
        this.focused = false;
      }
      this.restartTimer();
      cleanup(() => this.clearTimer());
    });
  }

  protected setHovered(hovered: boolean): void {
    this.hovered = hovered;
    this.restartTimer();
  }

  protected onFocusIn(): void {
    this.focused = true;
    this.clearTimer();
  }

  protected onFocusOut(event: FocusEvent): void {
    this.focused =
      event.relatedTarget instanceof Node &&
      this.element.nativeElement.contains(event.relatedTarget);
    this.restartTimer();
  }

  protected dismiss(): void {
    this.clearTimer();
    const host = this.element.nativeElement;
    if (host.contains(host.ownerDocument.activeElement)) {
      this.returnFocus()?.focus({ preventScroll: true });
    }
    this.dismissed.emit();
  }

  private restartTimer(): void {
    this.clearTimer();
    const duration = this.durationMs();
    if (!this.message() || duration <= 0 || this.hovered || this.focused) return;
    this.timer = setTimeout(() => this.dismiss(), duration);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
