import { citizenInteractionFilterError } from '../../../domain/citizen-interaction-filter';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import { QueryPageCache } from '../../../core/backend/query-page-cache';
import { ApiError } from '../../../core/backend/api-client';
import { idBatches, type CursorPage } from '../../../domain/contracts/pagination';
import { DataConnection } from '../../../core/backend/data-connection';
import { SessionContext } from '../../../core/backend/session-context';
import { DestroyRef, effect, inject, Service, signal, untracked } from '@angular/core';
import { CITIZEN_DETAIL_REPOSITORY } from '../repositories/citizen-detail-repository';
import { currentCitizenCalendarDate } from '../models/citizen-birth-filters';
import { CitizenListStore, initialQuery } from '../stores/citizen-list.store';
import type {
  CitizenListFacet,
  CitizenListQuery,
  CitizenListItem,
  CitizenListPage,
} from '../models/citizen-list';
import {
  updateDepartmentFilter,
  type DepartmentFilterMode,
} from '../../requests/models/department-options';

@Service()
export class CitizenListService {
  private readonly connection = inject(DataConnection);
  private readonly session = inject(SessionContext);
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly cache = inject(QueryPageCache);
  private readonly calendarDay = signal(currentCitizenCalendarDate());
  private readonly active = signal(false);
  private readonly query = signal(initialQuery());
  readonly pages: PagedReadStore<CitizenListItem, CitizenListPage> = new PagedReadStore<
    CitizenListItem,
    CitizenListPage
  >(
    (page) =>
      this.cache.read(
        [
          'loadCitizenListPage',
          this.query(),
          page,
          this.calendarDay(),
          idBatches(this.store.selectedIds()),
        ],
        () =>
          this.repository.loadCitizenListPage(
            this.query(),
            page,
            idBatches(this.store.selectedIds()),
          ),
      ),
    {
      key: () => [this.query(), this.calendarDay()],
      enabled: () =>
        this.active() &&
        !this.store.labelBusy() &&
        !citizenInteractionFilterError(this.query().interactions),
      topics: ['citizens', 'requests', 'catalogs'],
      debounceMs: 200,
    },
  );
  readonly store: CitizenListStore = new CitizenListStore(this.pages, this.query);
  readonly model = this.store.model;
  readonly selectionMode = this.store.selectionMode;
  readonly selection = this.store.selection;
  readonly selectedIds = this.store.selectedIds;
  readonly resultIds = this.store.resultIds;
  readonly selectedOutsideResultsCount = this.store.selectedOutsideResultsCount;
  readonly facetChoices = this.store.facetChoices;
  readonly categories = this.store.categories;
  readonly categoryChoices = this.store.categoryChoices;
  readonly departmentChoices = this.store.departmentChoices;
  readonly activeFilterCount = this.store.activeFilterCount;
  readonly hasCriteria = this.store.hasCriteria;
  readonly results = this.store.results;
  private bulkGeneration = 0;
  private labelGeneration = 0;

  constructor() {
    let owner = '';
    effect(() => {
      const profile = this.session.profile();
      const current = JSON.stringify([profile?.actor.id, profile?.access]);
      if (current !== owner) {
        owner = current;
        untracked(() => {
          this.labelGeneration++;
          this.store.labelTargets.set([]);
          this.store.labelDraft.set([]);
          this.store.labelProcessed.set(0);
          this.store.labelBusy.set(false);
          this.store.labelError.set('');
          this.store.labelSuccess.set('');
          this.selection.set({});
          this.selectionMode.set(false);
          this.store.bulkMatches.set(null);
          this.store.catalogue.set(null);
          this.bulkGeneration++;
          this.store.bulkBusy.set(false);
        });
      }
    });
    effect(() => {
      const items = this.pages.items();
      const response = this.pages.response();
      if (response)
        untracked(() =>
          this.store.catalogue.set({
            total: response.total,
            interactionPeriods: response.interactionPeriods,
            facetChoices: response.facetChoices,
            categories: response.categories,
            departments: response.departments,
          }),
        );
      untracked(() =>
        this.selection.update((selected) => {
          const missing = items.filter((item) => !(item.id in selected));
          return missing.length
            ? { ...Object.fromEntries(missing.map((item) => [item.id, false])), ...selected }
            : selected;
        }),
      );
    });
    const timer = setInterval(() => this.calendarDay.set(currentCitizenCalendarDate()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  activate(): void {
    this.calendarDay.set(currentCitizenCalendarDate());
    this.active.set(true);
  }

  deactivate(): void {
    this.active.set(false);
    this.bulkGeneration++;
    this.store.bulkBusy.set(false);
  }

  retry(): void {
    this.pages.retry();
  }
  ensureFresh(): void {
    this.pages.ensureFresh();
  }

  clearSearch(): void {
    this.model.update((value) => ({ ...value, query: '' }));
  }
  async selectResults(): Promise<void> {
    if (this.pages.loading() || !this.pages.matchedTotal() || this.store.bulkBusy()) return;
    if (!this.selectionMode()) {
      this.selectionMode.set(true);
      return;
    }
    try {
      const ids = await this.collectResultIds();
      this.selection.update((value) => ({
        ...value,
        ...Object.fromEntries(ids.map((id) => [id, true])),
      }));
    } catch (error) {
      this.store.bulkError.set(
        error instanceof Error ? error.message : 'Não foi possível selecionar os resultados.',
      );
    }
  }
  async labelRecipientIds(scope: 'selected' | 'results'): Promise<readonly string[]> {
    this.store.bulkError.set('');
    return scope === 'selected' ? [...this.selectedIds()] : this.collectResultIds();
  }
  private async collectResultIds(): Promise<readonly string[]> {
    if (this.store.bulkBusy()) throw new Error('Aguarde a preparação dos resultados.');
    const query = this.model();
    const owner = JSON.stringify(this.session.profile());
    const revision = this.connection.revision();
    const day = this.calendarDay();
    const generation = ++this.bulkGeneration;
    this.store.bulkBusy.set(true);
    this.store.bulkError.set('');
    const ids: string[] = [];
    const cursors = new Set<string>();
    let cursor: string | null = null;
    try {
      do {
        const result: CursorPage<string> = await this.cache.read(
          ['loadCitizenListIds', query, cursor, this.calendarDay()],
          () => this.repository.loadCitizenListIds(query, { cursor, limit: 200 }),
        );
        if (generation !== this.bulkGeneration) return [];
        if (
          query !== this.model() ||
          owner !== JSON.stringify(this.session.profile()) ||
          revision !== this.connection.revision() ||
          day !== this.calendarDay()
        )
          throw new Error('A busca mudou. Prepare os resultados novamente.');
        ids.push(...result.items);
        cursor = result.nextCursor;
        if (cursor && cursors.has(cursor))
          throw new Error('Não foi possível continuar a preparação. Tente novamente.');
        if (cursor) cursors.add(cursor);
        if (!cursor && new Set(ids).size !== result.matchedTotal)
          throw new Error('A lista mudou. Tente novamente.');
      } while (cursor);
      this.store.bulkMatches.set({ query, ids });
      return ids;
    } catch (error) {
      if (generation !== this.bulkGeneration) return [];
      if (error instanceof ApiError && error.code === 'PAGE_EXPIRED') this.connection.refresh();
      throw error;
    } finally {
      if (generation === this.bulkGeneration) this.store.bulkBusy.set(false);
    }
  }
  prepareLabelAssignment(): boolean {
    if (this.store.labelBusy() || this.store.bulkBusy() || !this.selectedIds().length) return false;
    this.labelGeneration++;
    this.store.labelTargets.set([...this.selectedIds()]);
    this.store.labelDraft.set([]);
    this.store.labelProcessed.set(0);
    this.store.labelUpdated.set(0);
    this.store.labelUnchanged.set(0);
    this.store.labelError.set('');
    this.store.labelSuccess.set('');
    return true;
  }
  setAssignmentLabels(labels: readonly string[]): void {
    if (this.store.labelBusy() || this.store.labelProcessed()) return;
    this.store.labelDraft.set([...new Set(labels)]);
    this.store.labelError.set('');
  }
  async applyAssignmentLabels(): Promise<boolean> {
    const targets = this.store.labelTargets();
    const labels = this.store.labelDraft();
    if (this.store.labelBusy() || !targets.length || !labels.length) return false;
    if (labels.length > 20) {
      this.store.labelError.set('Escolha até 20 categorias por aplicação.');
      return false;
    }
    const generation = ++this.labelGeneration;
    const owner = JSON.stringify([
      this.session.profile()?.actor.id,
      this.session.profile()?.access,
    ]);
    const current = () =>
      generation === this.labelGeneration &&
      owner === JSON.stringify([this.session.profile()?.actor.id, this.session.profile()?.access]);
    this.store.labelBusy.set(true);
    this.store.labelError.set('');
    try {
      while (this.store.labelProcessed() < targets.length) {
        if (!current()) return false;
        const from = this.store.labelProcessed();
        const ids = targets.slice(from, from + 50);
        const result = await this.repository.addCitizenCategories(ids, labels);
        if (!current()) return false;
        this.store.labelUpdated.update((value) => value + result.updatedIds.length);
        this.store.labelUnchanged.update((value) => value + result.unchangedIds.length);
        this.store.labelProcessed.set(from + ids.length);
      }
      this.store.labelSuccess.set(
        `Categorias aplicadas. ${this.store.labelUpdated()} munícipes atualizados; ${this.store.labelUnchanged()} já tinham todas as categorias.`,
      );
      return true;
    } catch (error: unknown) {
      if (current())
        this.store.labelError.set(
          error instanceof Error
            ? error.message
            : 'Não foi possível aplicar as categorias. Tente novamente.',
        );
      return false;
    } finally {
      if (current()) this.store.labelBusy.set(false);
    }
  }

  clearSelection(): void {
    this.bulkGeneration++;
    this.store.bulkBusy.set(false);
    this.selection.set(Object.fromEntries(this.results().map((person) => [person.id, false])));
    this.selectionMode.set(false);
  }
  clearFilters(): void {
    this.model.update((value) => ({ ...initialQuery(), query: value.query, order: value.order }));
  }
  setFacet(facet: CitizenListFacet, value: string, selected: boolean): void {
    if (selected && !this.facetChoices()?.[facet].some((option) => option.value === value)) return;
    this.model.update((query) => {
      const current = query[facet];
      if (current.includes(value) === selected) return query;
      return {
        ...query,
        [facet]: selected ? [...current, value] : current.filter((item) => item !== value),
      };
    });
  }
  setOrder(order: CitizenListQuery['order']): void {
    this.model.update((query) => ({ ...query, order }));
  }
  setCategoryMatch(categoryMatch: CitizenListQuery['categoryMatch']): void {
    this.model.update((query) => ({ ...query, categoryMatch }));
  }
  addDepartmentFilter(mode: DepartmentFilterMode, id: string): void {
    if (!this.departmentChoices().some((department) => department.value === id)) return;
    this.model.update((value) => ({
      ...value,
      ...updateDepartmentFilter(value, mode, id, true),
    }));
  }
  removeDepartmentFilter(mode: DepartmentFilterMode, id: string): void {
    this.model.update((value) => ({ ...value, ...updateDepartmentFilter(value, mode, id, false) }));
  }
  addCategoryFilter(mode: 'include' | 'exclude', name: string): void {
    if (!this.categories().includes(name)) return;
    this.model.update((value) => ({
      ...value,
      includedCategories:
        mode === 'include'
          ? [...new Set([...value.includedCategories, name])]
          : value.includedCategories.filter((category) => category !== name),
      excludedCategories:
        mode === 'exclude'
          ? [...new Set([...value.excludedCategories, name])]
          : value.excludedCategories.filter((category) => category !== name),
    }));
  }
  removeCategoryFilter(mode: 'include' | 'exclude', name: string): void {
    this.model.update((value) =>
      mode === 'include'
        ? {
            ...value,
            includedCategories: value.includedCategories.filter((category) => category !== name),
          }
        : {
            ...value,
            excludedCategories: value.excludedCategories.filter((category) => category !== name),
          },
    );
  }
  reset(): void {
    this.model.set(initialQuery());
  }
  setCommunicationOptOutFilter(enabled: boolean): void {
    this.model.update((query) => ({ ...query, onlyWhatsappCommunicationsOptOut: enabled }));
  }
}
