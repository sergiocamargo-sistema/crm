import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';
import {
  afterNextRender,
  Component,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  viewChild,
} from '@angular/core';
import { IconComponent } from '../icon/icon.component';

/** Modal dos catálogos: mesmo teclado, foco e bloqueio durante gravação. */
@Component({
  selector: 'app-management-dialog',
  imports: [LoadingSpinnerComponent, IconComponent],
  templateUrl: './management-dialog.component.html',
})
export class ManagementDialogComponent {
  readonly dialogId = input.required<string>();
  readonly heading = input.required<string>();
  readonly descriptionId = input<string | null>(null);
  readonly busy = input(false);
  readonly initialFocus = input('[data-dialog-first]');
  readonly fallbackFocus = input<HTMLElement | null>(null);
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly injector = inject(Injector);
  private trigger: HTMLElement | null = null;

  open(trigger?: HTMLElement): void {
    this.trigger = trigger ?? null;
    if (!this.dialog().nativeElement.open) this.dialog().nativeElement.showModal();
    this.focusInitial();
  }
  focusInitial(): void {
    afterNextRender(
      () => {
        const dialog = this.dialog().nativeElement;
        if (dialog.open)
          dialog.querySelector<HTMLElement>(this.initialFocus())?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
  close(): void {
    if (!this.busy()) this.dialog().nativeElement.close();
  }
  /** A gravação já terminou; o input busy ainda pode aguardar a próxima renderização. */
  closeAfterSuccess(): void {
    this.dialog().nativeElement.close();
  }
  protected onCancel(event: Event): void {
    if (this.busy()) event.preventDefault();
  }
  protected onClosed(): void {
    const target =
      this.trigger?.isConnected &&
      !this.trigger.matches(':disabled') &&
      !this.trigger.closest('[hidden], dialog:not([open])')
        ? this.trigger
        : this.fallbackFocus();
    target?.focus({ preventScroll: true });
    this.trigger = null;
    this.closed.emit();
  }
}
