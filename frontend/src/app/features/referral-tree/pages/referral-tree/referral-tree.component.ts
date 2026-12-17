import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { CABINET_RATING_LEVELS } from '../../../../core/models/cabinet-rating';
import type { ReferralTreeQuery } from '../../models/referral-tree';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { RouterLink } from '@angular/router';
import { CabinetRatingComponent } from '../../../../shared/components/cabinet-rating/cabinet-rating.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ReferralTreeService } from '../../services/referral-tree.service';

@Component({
  imports: [
    FormField,
    ManagementDialogComponent,
    CheckboxOptionComponent,
    FeedbackMessageComponent,
    LoadingSpinnerComponent,
    AuthorizedRouteDirective,
    RouterLink,
    IconComponent,
    CabinetRatingComponent,
  ],
  selector: 'app-referral-tree',
  styleUrl: './referral-tree.component.scss',
  templateUrl: './referral-tree.component.html',
})
export class ReferralTreeComponent {
  readonly id = input<string>();
  protected readonly descendants = signal(false);
  protected readonly ratingThresholds = [0, ...CABINET_RATING_LEVELS];
  protected readonly filters = signal({
    search: '',
    childrenMoreThan: '',
    starsMoreThan: '',
  });
  protected readonly fields = form(this.filters);
  protected readonly filterError = computed(() => {
    const filters = this.filters();
    const count = filters.childrenMoreThan.trim();
    if (count && (!/^\d+$/u.test(count) || !Number.isSafeInteger(Number(count))))
      return 'Informe uma quantidade inteira maior ou igual a zero.';
    const stars = filters.starsMoreThan.trim();
    return stars && !/^[0-5]$/u.test(stars) ? 'Informe um número de estrelas entre 0 e 5.' : '';
  });
  protected readonly query = computed<ReferralTreeQuery>(() => {
    const filters = this.filters();
    return {
      scope: this.id() ? (this.descendants() ? 'descendants' : 'direct') : 'parents',
      search: filters.search,
      childrenMoreThan: filters.childrenMoreThan.trim() ? Number(filters.childrenMoreThan) : null,
      ratedChildrenMoreThan: null,
      rating: null,
      starsMoreThan: filters.starsMoreThan.trim() ? Number(filters.starsMoreThan) : null,
    };
  });
  protected readonly state = inject(ReferralTreeService).observeBranch(
    this.id,
    this.query,
    computed(() => !this.filterError()),
  );
  protected readonly filterDialog = viewChild.required(ManagementDialogComponent);
  protected readonly filterCount = computed(() => {
    const filters = this.filters();
    return (
      Number(!!filters.search.trim()) +
      Number(!!filters.childrenMoreThan.trim()) +
      Number(!!filters.starsMoreThan.trim())
    );
  });
  protected clearFilters(): void {
    this.filters.set({ search: '', childrenMoreThan: '', starsMoreThan: '' });
  }
  private readonly injector = inject(Injector);
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('heading');

  private readonly ancestry = computed(() => this.state.branch()?.ancestry ?? []);
  protected readonly current = computed(() => this.ancestry().at(-1));
  protected readonly ancestors = computed(() => this.ancestry().slice(0, -1));
  private readonly parent = computed(() => this.ancestors().at(-1));
  protected readonly backLink = computed(() => {
    const parent = this.parent();
    if (parent) return ['/arvore', parent.id];
    return [this.id() ? '/arvore' : '/'];
  });
  protected readonly backLabel = computed(() => {
    const parent = this.parent();
    if (parent) return 'Voltar para ' + parent.name;
    return this.id() ? 'Voltar aos pais' : 'Voltar ao início';
  });

  constructor() {
    let focusedId: string | undefined | null = null;
    effect((onCleanup) => {
      const id = this.id();
      if (this.state.loading() || focusedId === id) return;
      const render = afterNextRender(
        () => {
          this.heading().nativeElement.focus({ preventScroll: true });
          focusedId = id;
        },
        { injector: this.injector },
      );
      onCleanup(() => render.destroy());
    });
  }

  protected retry(): void {
    this.heading().nativeElement.focus({ preventScroll: true });
    this.state.retry();
  }
}
