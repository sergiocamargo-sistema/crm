import { Directive, ElementRef, inject, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';

/** Fecha a superfície depois que o Router recebeu a ativação do link. */
@Directive({ selector: '[appDismissOnNavigation]' })
export class DismissOnNavigationDirective {
  readonly navigationDismiss = output<void>();

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (!(event instanceof NavigationStart)) return;
        const element = this.element.nativeElement;
        if (element instanceof HTMLDialogElement && !element.open) return;
        this.navigationDismiss.emit();
      });
  }
}
