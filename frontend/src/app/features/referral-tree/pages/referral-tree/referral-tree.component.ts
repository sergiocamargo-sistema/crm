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
import type { CabinetRating } from '../../../../core/models/cabinet-rating';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';
import type { ReferralTreeQuery } from '../../models/referral-tree';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { Router, RouterLink } from '@angular/router';
import { CabinetRatingComponent } from '../../../../shared/components/cabinet-rating/cabinet-rating.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ReferralTreeService } from '../../services/referral-tree.service';

@Component({
  imports: [
    FormField,
    CitizenSearchComponent,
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
  private readonly router = inject(Router);
  protected readonly filters = signal({
    rootsOnly: false,
    descendants: false,
    search: '',
    childrenMoreThan: '',
    ratedChildrenMoreThan: '',
    rating: null as CabinetRating | null,
  });
  protected readonly fields = form(this.filters);
  protected readonly filterError = computed(() => {
    const filters = this.filters();
    for (const text of [filters.childrenMoreThan, filters.ratedChildrenMoreThan]) {
      if (text.trim() && (!/^\d+$/u.test(text.trim()) || !Number.isSafeInteger(Number(text))))
        return 'Informe quantidades inteiras maiores ou iguais a zero.';
    }
    return filters.ratedChildrenMoreThan.trim() && filters.rating === null
      ? 'Escolha a avaliação dos filhos para filtrar a quantidade.'
      : '';
  });
  protected readonly query = computed<ReferralTreeQuery>(() => {
    const filters = this.filters();
    return {
      scope: this.id()
        ? filters.descendants
          ? 'descendants'
          : 'direct'
        : filters.rootsOnly
          ? 'roots'
          : 'parents',
      search: filters.search,
      childrenMoreThan: filters.childrenMoreThan.trim() ? Number(filters.childrenMoreThan) : null,
      ratedChildrenMoreThan: filters.ratedChildrenMoreThan.trim()
        ? Number(filters.ratedChildrenMoreThan)
        : null,
      rating: filters.rating,
    };
  });
  protected readonly state = inject(ReferralTreeService).observeBranch(
    this.id,
    this.query,
    computed(() => !this.filterError()),
  );
  protected readonly filterDialog = viewChild.required(ManagementDialogComponent);
  protected selectParent(person: CitizenSummary): void {
    this.filterDialog().close();
    this.filters.update((filters) => ({ ...filters, search: '' }));
    void this.router.navigate(['/arvore', person.id]);
  }
  protected setRootsOnly(value: boolean): void {
    this.filters.update((filters) => ({ ...filters, rootsOnly: value }));
  }
  protected setDescendants(value: boolean): void {
    this.filters.update((filters) => ({ ...filters, descendants: value }));
  }
  protected readonly filterCount = computed(() => {
    const filters = this.filters();
    return (
      Number(!!filters.search.trim()) +
      Number(filters.rootsOnly && !this.id()) +
      Number(filters.descendants && !!this.id()) +
      Number(!!filters.childrenMoreThan.trim()) +
      Number(!!filters.ratedChildrenMoreThan.trim())
    );
  });
  protected clearFilters(): void {
    this.filters.set({
      rootsOnly: false,
      descendants: false,
      search: '',
      childrenMoreThan: '',
      ratedChildrenMoreThan: '',
      rating: null,
    });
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
