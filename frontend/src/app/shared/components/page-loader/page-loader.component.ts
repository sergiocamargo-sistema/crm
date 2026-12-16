import { FeedbackMessageComponent } from '../feedback-message/feedback-message.component';
import { afterRenderEffect, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';

@Component({
  selector: 'app-page-loader',
  imports: [FeedbackMessageComponent, LoadingSpinnerComponent],
  templateUrl: './page-loader.component.html',
  styleUrl: './page-loader.component.scss',
})
export class PageLoaderComponent {
  readonly loading = input(false);
  readonly loadingMore = input(false);
  readonly hasMore = input(false);
  readonly error = input('');
  readonly enabled = input(true);
  readonly loadedCount = input(0);
  readonly loadMore = output<void>();
  readonly retry = output<void>();
  private readonly marker = viewChild.required<ElementRef<HTMLElement>>('marker');
  protected requestMore(): void {
    if (!this.loading() && !this.loadingMore() && this.hasMore()) this.loadMore.emit();
  }
  constructor() {
    afterRenderEffect((onCleanup) => {
      this.loadedCount();
      if (
        !this.enabled() ||
        this.loading() ||
        this.loadingMore() ||
        !this.hasMore() ||
        this.error() ||
        typeof IntersectionObserver === 'undefined'
      )
        return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) this.loadMore.emit();
        },
        { rootMargin: '180px' },
      );
      observer.observe(this.marker().nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }
}
