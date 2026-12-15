import { afterRenderEffect, Directive, ElementRef, inject, input, output } from '@angular/core';

@Directive({ selector: '[appOnVisible]' })
export class OnVisibleDirective {
  readonly becameVisible = output<void>();
  readonly visibilityKey = input<unknown>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect((onCleanup) => {
      this.visibilityKey();
      if (typeof IntersectionObserver === 'undefined') {
        this.becameVisible.emit();
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            this.becameVisible.emit();
          }
        },
        { rootMargin: '100px' },
      );
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }
}
