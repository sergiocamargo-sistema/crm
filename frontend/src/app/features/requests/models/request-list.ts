import type { CitizenRequest } from '../../citizens/models/citizen-detail';
import type { PageState } from '../../../domain/contracts/pagination';
import type { TaskLabel } from '../../../core/models/task-label';

export interface RequestListItem extends Pick<
  CitizenRequest,
  | 'id'
  | 'title'
  | 'description'
  | 'protocol'
  | 'status'
  | 'createdAt'
  | 'department'
  | 'address'
  | 'labelIds'
> {
  readonly departmentId: string;
  readonly citizen: { readonly id: string; readonly name: string } | null;
}

export interface RequestAddressFilter {
  readonly street: string;
  readonly neighborhood: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
}

export interface RequestListQuery {
  readonly labelIds?: readonly string[];
  readonly address?: RequestAddressFilter;
  readonly text: string;
  readonly status: '' | CitizenRequest['status'];
  readonly includedDepartmentIds: readonly string[];
  readonly excludedDepartmentIds: readonly string[];
  readonly order: 'recent' | 'oldest';
}

export interface RequestListResult {
  readonly items: readonly RequestListItem[];
  readonly total: number;
}

export type RequestListRow = Omit<RequestListItem, 'description'>;

export interface RequestListPage extends PageState {
  readonly items: readonly RequestListRow[];
  readonly total: number;
  readonly labelCatalog?: readonly TaskLabel[];
}

export function compareRequestListOrder(
  a: Pick<RequestListItem, 'id' | 'createdAt'>,
  b: Pick<RequestListItem, 'id' | 'createdAt'>,
  order: RequestListQuery['order'],
): number {
  const difference = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return (order === 'recent' ? difference : -difference) || a.id.localeCompare(b.id);
}

export interface RequestListFilters extends RequestListQuery {
  readonly labelIds: readonly string[];
  readonly address: RequestAddressFilter;
}

export const initialRequestListQuery = (): RequestListFilters => ({
  labelIds: [],
  address: { street: '', neighborhood: '', city: '', state: '', postalCode: '' },
  text: '',
  status: '',
  includedDepartmentIds: [],
  excludedDepartmentIds: [],
  order: 'recent',
});
