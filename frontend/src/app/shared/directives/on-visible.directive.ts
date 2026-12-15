import { afterNextRender, DestroyRef, Directive, ElementRef, inject, output } from '@angular/core';

@Directive({ selector: '[appOnVisible]' })
export class OnVisibleDirective {
  readonly becameVisible = output<void>();

  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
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
      destroy.onDestroy(() => observer.disconnect());
    });
  }
}
