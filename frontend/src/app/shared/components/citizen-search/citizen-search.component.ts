import { AuthorizedRouteDirective } from '../../directives/authorized-route.directive';
import { PageLoaderComponent } from '../page-loader/page-loader.component';
import {
  afterNextRender,
  ChangeDetectorRef,
  Injector,
  Component,
  DestroyRef,
  DOCUMENT,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Location, NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import { form, FormField } from '@angular/forms/signals';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CitizenSearchService } from '../../../core/services/citizen-search';
import type { CitizenSummary, CitizenSearchResult } from '../../../core/models/citizen-summary';
import { IconComponent } from '../icon/icon.component';
import { CitizenActionsComponent } from '../../../features/citizens/components/citizen-actions/citizen-actions.component';

@Component({
  selector: 'app-citizen-search',
  imports: [
    AuthorizedRouteDirective,
    PageLoaderComponent,
    IconComponent,
    FormField,
    RouterLink,
    NgTemplateOutlet,
    NgOptimizedImage,
    CitizenActionsComponent,
  ],
  templateUrl: './citizen-search.component.html',
  styleUrl: './citizen-search.component.scss',
  host: {
    '(window:keydown)': 'onGlobalKeydown($event)',
    '(document:click)': 'onDocumentClick($event)',
    '(document:focusin)': 'onDocumentFocusIn($event)',
  },
})
export class CitizenSearchComponent {
  readonly mode = input<'header' | 'picker'>('header');
  readonly inputId = input('global-citizen-search');
  readonly excludedIds = input<ReadonlySet<string>>(new Set<string>());
  readonly citizenSelected = output<CitizenSummary>();
  protected readonly isHeader = computed(() => this.mode() === 'header');
  protected readonly panelId = computed(() => this.inputId() + '-panel');
  protected readonly resultsId = computed(() => this.inputId() + '-results');
  protected readonly hintId = computed(() => this.inputId() + '-hint');
  private readonly search = inject(CitizenSearchService);
  private readonly router = inject(Router);
  protected readonly registrationUrl = inject(Location).prepareExternalUrl('/municipes/novo');
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly pickerStore = this.search.createStore(this.excludedIds);
  private readonly headerForm = form(this.search.store.model);
  private readonly pickerForm = form(this.pickerStore.model);
  protected readonly store = computed(() =>
    this.isHeader() ? this.search.store : this.pickerStore,
  );
  protected readonly searchField = computed(() =>
    this.isHeader() ? this.headerForm.query : this.pickerForm.query,
  );
  private readonly mobileMedia = this.document.defaultView?.matchMedia?.('(max-width: 600px)');
  private readonly narrowScreen = signal(this.mobileMedia?.matches ?? false);
  protected readonly mobile = computed(() => this.isHeader() && this.narrowScreen());
  protected readonly mobileExpanded = signal(false);
  protected readonly opened = signal(false);
  protected readonly resultsOpen = computed(() => this.opened() && this.store().hasQuery());
  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');
  private readonly searchPanel = viewChild.required<ElementRef<HTMLElement>>('searchPanel');
  private readonly mobileTrigger =
    viewChild.required<ElementRef<HTMLButtonElement>>('mobileTrigger');
  private readonly resultButtons = viewChildren<ElementRef<HTMLElement>>('resultButton');
  private readonly resultActions = viewChildren(CitizenActionsComponent);
  private closing = false;
  private readonly failedAvatarUrls = signal<ReadonlySet<string>>(new Set());

  protected avatarSource(citizen: CitizenSearchResult): string | null {
    const src = citizen.avatar?.src;
    return src && !this.failedAvatarUrls().has(src) ? src : null;
  }
  protected avatarFailed(src: string): void {
    this.failedAvatarUrls.update((urls) => new Set([...urls, src]));
  }

  constructor() {
    effect(() => this.store().active.set(this.opened()));
    this.destroyRef.onDestroy(() => {
      this.store().active.set(false);
      this.pickerStore.active.set(false);
    });
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationStart) this.closeSearch();
    });
    effect(() => {
      const results = this.store().results();
      this.resultsOpen();
      untracked(() => {
        this.closeResultActions();
        const visible = new Set(results.map((person) => person.avatar?.src));
        this.failedAvatarUrls.update(
          (urls) => new Set([...urls].filter((url) => visible.has(url))),
        );
      });
    });
    const media = this.mobileMedia;
    if (!media) return;
    const onChange = (event: MediaQueryListEvent): void => {
      if (!this.isHeader()) return;
      const panel = this.searchPanel().nativeElement;
      const hadFocus = panel.contains(this.document.activeElement);
      if (this.mobile()) this.closeMobileSearch(false);
      this.narrowScreen.set(event.matches);
      this.opened.set(false);
      if (hadFocus) {
        afterNextRender(() => this.focusSearch(), { injector: this.injector });
      }
    };
    media.addEventListener('change', onChange);
    this.destroyRef.onDestroy(() => media.removeEventListener('change', onChange));
  }

  protected openMobileSearch(): void {
    this.focusSearch(true);
  }

  protected closeMobileSearch(restoreFocus = true): void {
    this.closeSearch();
    if (restoreFocus) this.mobileTrigger().nativeElement.focus({ preventScroll: true });
  }

  private focusSearch(select = false): void {
    this.opened.set(true);
    if (this.mobile()) {
      this.mobileExpanded.set(true);
      // O Safari precisa do campo já renderizado no gesto que abre o teclado.
      // Não adiar o foco para toggle, animação, timer ou afterNextRender.
      this.changeDetector.detectChanges();
    }
    const input = this.searchInput().nativeElement;
    // Foco dentro do próprio gesto de toque, sem aguardar a animação.
    input.focus({ preventScroll: true });
    if (select) input.select();
  }

  reset(): void {
    this.closeResultActions();
    this.store().model.set({ query: '' });
    this.opened.set(false);
  }

  focus(): void {
    this.focusSearch();
  }

  protected clear(): void {
    this.reset();
    this.searchInput().nativeElement.focus();
  }

  protected closeSearch(): void {
    if (this.closing) return;
    this.closing = true;
    // Limpar primeiro: o fechamento de um menu nativo pode devolver foco ao input.
    this.opened.set(false);
    this.mobileExpanded.set(false);
    try {
      this.closeResultActions();
      const active = this.document.activeElement;
      if (active instanceof HTMLElement && this.searchPanel().nativeElement.contains(active))
        active.blur();
    } finally {
      this.closing = false;
    }
  }

  protected onSearchFocus(): void {
    if (this.closing) return;
    this.opened.set(true);
    this.store().ensureFresh();
  }

  private closeResultActions(): void {
    for (const actions of this.resultActions()) actions.close(false);
  }

  protected openRegistration(event: MouseEvent): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    if (
      this.router.isActive(this.router.createUrlTree(['/municipes/novo']), {
        paths: 'exact',
        queryParams: 'ignored',
        fragment: 'ignored',
        matrixParams: 'ignored',
      })
    ) {
      this.closeSearch();
      return;
    }
    // Iniciar a navegação antes de fechar a busca mantém o clique válido no Safari.
    // NavigationStart fecha o painel; o handler global trata falhas de carregamento.
    void this.router.navigate(['/municipes/novo']).catch(() => undefined);
  }

  protected chooseCitizen(citizen: CitizenSummary): void {
    this.closeSearch();
    if (this.isHeader()) {
      void this.router.navigate(['/municipes', citizen.id]);
    } else {
      this.citizenSelected.emit(citizen);
    }
  }

  protected onInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' && this.store().results().length > 0) {
      event.preventDefault();
      this.opened.set(true);
      afterNextRender(() => this.resultButtons()[0]?.nativeElement.focus(), {
        injector: this.injector,
      });
    } else if (event.key === 'Enter') {
      const firstResult = this.resultsOpen() ? this.store().results()[0] : undefined;
      if (firstResult || !this.isHeader()) event.preventDefault();
      if (firstResult) this.chooseCitizen(firstResult);
    } else if (event.key === 'Escape' && (this.mobile() || this.resultsOpen())) {
      event.preventDefault();
      if (this.mobile()) this.closeMobileSearch();
      else this.opened.set(false);
    }
  }

  protected onResultKeydown(event: KeyboardEvent, index: number): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.mobile()) {
        this.closeMobileSearch();
        return;
      }
      this.searchInput().nativeElement.focus();
      this.opened.set(false);
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (index === this.store().results().length - 1) this.store().loadMore();
      this.resultButtons()[
        Math.min(index + 1, this.resultButtons().length - 1)
      ]?.nativeElement.focus();
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index === 0) this.searchInput().nativeElement.focus();
      else this.resultButtons()[index - 1]?.nativeElement.focus();
    }
  }

  protected onGlobalKeydown(event: KeyboardEvent): void {
    if (
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      this.mobileExpanded() &&
      event.target instanceof Element &&
      !event.target.closest('[popover]')
    ) {
      event.preventDefault();
      this.closeMobileSearch();
      return;
    }
    if (
      this.isHeader() &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'k' &&
      !this.document.querySelector('dialog[open]')
    ) {
      event.preventDefault();
      this.focusSearch(true);
    }
  }

  protected onDocumentClick(event: MouseEvent): void {
    if (event.target instanceof Node && !this.element.nativeElement.contains(event.target))
      this.closeSearch();
  }

  protected onDocumentFocusIn(event: FocusEvent): void {
    // No Safari, perder o foco ao tocar em um link pode ter relatedTarget nulo
    // antes do click. Fechar apenas quando outro elemento recebe foco fora da
    // busca mantém o resultado disponível até a navegação ou seleção acontecer.
    if (event.target instanceof Node && !this.element.nativeElement.contains(event.target)) {
      this.closeSearch();
    }
  }
}
