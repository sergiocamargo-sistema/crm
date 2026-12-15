import type { CitizenSummary } from '../../../core/models/citizen-summary';
import type { CitizenDetail, CitizenPhoto } from './citizen-detail';
import type { DepartmentOption } from '../../requests/models/department-options';
import type { PageState } from '../../../domain/contracts/pagination';

// Projeção para a listagem; não transporta históricos, conversas ou anexos.
export interface CitizenListItem extends CitizenSummary {
  readonly cra: string | null;
  readonly photo: CitizenPhoto | null;
  readonly whatsappUrl: string;
  readonly socialLinks: CitizenDetail['socialLinks'];
  readonly categories: readonly string[];
  readonly pendingRequests: number;
  readonly completedRequests: number;
  readonly lastInteractionAt: string | null;
}

export interface CitizenInteractionFilter {
  readonly operator: 'greater' | 'less' | 'equal';
  readonly count: string;
  readonly period: 'all' | '3-months' | '1-year' | '2-years' | '3-years' | 'custom';
  readonly from: string;
  readonly until: string;
}
export const emptyCitizenInteractionFilter = (): CitizenInteractionFilter => ({
  operator: 'greater',
  count: '',
  period: 'all',
  from: '',
  until: '',
});
export const CITIZEN_INTERACTION_PERIODS = [
  { value: 'all', label: 'Todo o período' },
  { value: '3-months', label: 'Últimos 3 meses' },
  { value: '1-year', label: 'Último ano' },
  { value: '2-years', label: 'Últimos 2 anos' },
  { value: '3-years', label: 'Últimos 3 anos' },
  { value: 'custom', label: 'Personalizado' },
] as const;

export interface CitizenListResult {
  readonly items: readonly CitizenListItem[];
  readonly interactionPeriods?: readonly {
    readonly value: CitizenInteractionFilter['period'];
    readonly label: string;
  }[];
  readonly total: number;
  readonly facetChoices: CitizenListFacetChoices;
  readonly categories: readonly string[];
  readonly departments: readonly DepartmentOption[];
}

export interface CitizenListPage extends CitizenListResult, PageState {
  readonly matchingSelectedIds: readonly string[];
}

export const CITIZEN_LIST_FACETS = [
  'neighborhoods',
  'cabinetRatings',
  'ageRanges',
  'birthdayDays',
  'birthdayMonths',
  'requestStatuses',
] as const;

export type CitizenListFacet = (typeof CITIZEN_LIST_FACETS)[number];
export type CitizenListFacetChoices = Readonly<
  Record<CitizenListFacet, readonly { readonly value: string; readonly label: string }[]>
>;

export interface CitizenListQuery extends Readonly<Record<CitizenListFacet, readonly string[]>> {
  readonly interactions?: CitizenInteractionFilter;
  readonly query: string;
  readonly includedCategories: readonly string[];
  readonly excludedCategories: readonly string[];
  readonly categoryMatch: 'all' | 'any';
  readonly includedDepartmentIds: readonly string[];
  readonly excludedDepartmentIds: readonly string[];
  readonly order: 'name-asc' | 'name-desc' | 'recent';
}

export const AGE_RANGES = [
  { value: '16-24', label: '16 a 24 anos', min: 16, max: 24 },
  { value: '25-39', label: '25 a 39 anos', min: 25, max: 39 },
  { value: '40-59', label: '40 a 59 anos', min: 40, max: 59 },
  { value: '60-plus', label: '60 anos ou mais', min: 60, max: Infinity },
] as const;

export const BIRTHDAY_MONTHS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
].map((label, index) => ({ value: String(index + 1), label }));
