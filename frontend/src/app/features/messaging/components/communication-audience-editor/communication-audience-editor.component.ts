import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';
import type { CommunicationAudience } from '../../../../domain/contracts/communication-templates';
import { citizenInteractionFilterError } from '../../../../domain/citizen-interaction-filter';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { CitizenFiltersComponent } from '../../../citizens/components/citizen-filters/citizen-filters.component';
import type { CitizenListFacet } from '../../../citizens/models/citizen-list';
import { CitizenListService } from '../../../citizens/services/citizen-list.service';
import { initialQuery } from '../../../citizens/stores/citizen-list.store';
import { CommunicationAudienceService } from '../../communication-audience.service';

const modeLabels: Record<CommunicationAudience['kind'], string> = {
  all: 'Todos os munícipes',
  query: 'Grupo por filtros',
  selected: 'Munícipes escolhidos',
};
const facetLabels: Record<CitizenListFacet, string> = {
  neighborhoods: 'Bairros',
  cabinetRatings: 'Avaliação do gabinete',
  ageRanges: 'Faixa etária',
  birthdayDays: 'Dias do aniversário',
  birthdayMonths: 'Meses do aniversário',
  requestStatuses: 'Situação das solicitações',
};

@Component({
  imports: [FormField, RouterLink, CitizenSearchComponent, CitizenFiltersComponent],
  providers: [CitizenListService, CommunicationAudienceService],
  selector: 'app-communication-audience-editor',
  styleUrl: './communication-audience-editor.component.scss',
  templateUrl: './communication-audience-editor.component.html',
})
export class CommunicationAudienceEditorComponent {
  readonly value = model<CommunicationAudience>({ kind: 'all', label: modeLabels.all });
  readonly disabled = input(false);
  readonly controlId = input('communication-audience');
  protected readonly list = inject(CitizenListService);
  protected readonly members = inject(CommunicationAudienceService);
  protected readonly mode = computed(() => this.value().kind);
  private readonly names = signal<ReadonlyMap<string, string>>(new Map());
  private readonly rememberedIds = signal<readonly string[]>([]);
  private readonly selectedKey = computed(() => {
    const audience = this.value();
    return JSON.stringify(audience.kind === 'selected' ? audience.citizenIds : []);
  });
  private readonly name = linkedSignal(() => ({ label: this.value().label }));
  protected readonly nameForm = form(this.name, (schema) => {
    required(schema.label);
    maxLength(schema.label, 120);
  });
  protected readonly excluded = computed(() => {
    const audience = this.value();
    return new Set(audience.kind === 'selected' ? audience.citizenIds : []);
  });
  protected readonly selectedPeople = computed(() => {
    const audience = this.value();
    return audience.kind !== 'selected'
      ? []
      : audience.citizenIds.map((id) => ({
          id,
          name:
            this.names().get(id) ??
            this.members.names().get(id) ??
            this.list.results().find((item) => item.id === id)?.name ??
            'Abrir ficha do munícipe',
        }));
  });
  readonly valid = computed(() => {
    const audience = this.value();
    return (
      !!audience.label.trim() &&
      audience.label.length <= 120 &&
      (audience.kind !== 'selected' || audience.citizenIds.length > 0) &&
      (audience.kind !== 'query' || !citizenInteractionFilterError(audience.query.interactions))
    );
  });
  protected readonly criteria = computed(() => {
    const query = this.list.model();
    const result: string[] = [];
    if (query.query.trim()) result.push(`Busca: ${query.query}`);
    for (const facet of Object.keys(facetLabels) as CitizenListFacet[]) {
      if (!query[facet].length) continue;
      const choices = this.list.facetChoices()?.[facet] ?? [];
      result.push(
        `${facetLabels[facet]}: ${query[facet].map((id) => choices.find((choice) => choice.value === id)?.label ?? id).join(', ')}`,
      );
    }
    if (query.includedCategories.length)
      result.push(
        `Categorias incluídas (${query.categoryMatch === 'all' ? 'todas' : 'qualquer uma'}): ${query.includedCategories.join(', ')}`,
      );
    if (query.excludedCategories.length)
      result.push(`Categorias excluídas: ${query.excludedCategories.join(', ')}`);
    for (const [key, label] of [
      ['includedDepartmentIds', 'Departamentos incluídos'],
      ['excludedDepartmentIds', 'Departamentos excluídos'],
    ] as const) {
      if (query[key].length)
        result.push(
          `${label}: ${query[key].map((id) => this.list.departmentChoices().find((item) => item.value === id)?.label ?? id).join(', ')}`,
        );
    }
    if (query.onlyWhatsappCommunicationsOptOut)
      result.push('Somente quem não deseja receber comunicados');
    if (query.interactions.count || query.interactions.period !== 'all') {
      const comparisons = { greater: 'maior que', less: 'menor que', equal: 'igual a' };
      const period =
        this.list.store
          .interactionPeriods()
          .find((item) => item.value === query.interactions.period)?.label ??
        query.interactions.period;
      result.push(
        `Interações: ${query.interactions.count ? comparisons[query.interactions.operator] + ' ' + query.interactions.count : 'alguma'}; ${period}${query.interactions.period === 'custom' ? ` (${query.interactions.from} a ${query.interactions.until})` : ''}`,
      );
    }
    return result;
  });
  constructor() {
    effect(() => {
      const ids = JSON.parse(this.selectedKey()) as readonly string[];
      untracked(() => {
        if (ids.length) void this.members.load(ids);
        else this.members.clear();
      });
    });
    effect(() => {
      const audience = this.value();
      untracked(() => {
        if (audience.kind === 'selected') this.rememberedIds.set(audience.citizenIds);
        if (audience.kind === 'query') {
          const normalized = {
            ...initialQuery(),
            ...audience.query,
            interactions: audience.query.interactions ?? initialQuery().interactions,
          };
          if (JSON.stringify(normalized) !== JSON.stringify(this.list.model()))
            this.list.model.set(normalized);
        } else if (audience.kind === 'all' && this.list.hasCriteria()) this.list.reset();
      });
    });
    effect(() => {
      const query = this.list.model();
      untracked(() => {
        const audience = this.value();
        if (audience.kind === 'query' && JSON.stringify(audience.query) !== JSON.stringify(query))
          this.value.set({ ...audience, query: structuredClone(query) });
      });
    });
    effect(() => {
      const label = this.name().label;
      untracked(() => {
        if (this.value().label !== label) this.value.update((current) => ({ ...current, label }));
      });
    });
    effect(() => {
      const active = this.mode() !== 'selected' && !this.disabled();
      untracked(() => (active ? this.list.activate() : this.list.deactivate()));
    });
    inject(DestroyRef).onDestroy(() => {
      this.list.deactivate();
      this.members.clear();
    });
  }
  protected chooseMode(kind: CommunicationAudience['kind']): void {
    if (this.disabled() || kind === this.mode()) return;
    const current = this.value();
    const label = current.label === modeLabels[current.kind] ? modeLabels[kind] : current.label;
    this.value.set(
      kind === 'selected'
        ? { kind, label, citizenIds: this.rememberedIds() }
        : kind === 'query'
          ? { kind, label, query: structuredClone(this.list.model()) }
          : { kind, label },
    );
  }
  protected add(person: CitizenSummary): void {
    const audience = this.value();
    if (this.disabled() || audience.kind !== 'selected' || audience.citizenIds.includes(person.id))
      return;
    this.names.update((names) => new Map([...names, [person.id, person.name]]));
    this.value.set({ ...audience, citizenIds: [...audience.citizenIds, person.id] });
  }
  protected remove(id: string): void {
    const audience = this.value();
    if (!this.disabled() && audience.kind === 'selected')
      this.value.set({
        ...audience,
        citizenIds: audience.citizenIds.filter((item) => item !== id),
      });
  }
}
