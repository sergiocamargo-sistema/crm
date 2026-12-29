import type { BrowserMessagingOperations } from './browser-messaging';
import type { MessagingOperations } from './messaging';
import type { RegistrationDraftOperations } from './registration-draft';
import type { TaskRequestChoice } from '../../features/kanban/models/kanban';
import type { CitizenActivityItem, CitizenActivitySection } from './citizen-profile';
import type { NotificationSummary, NotificationPage } from './notification-center';
import type { CitizenAddressReviewItem } from './citizen-address-review';
import type { RecordHistoryOperations } from './record-history';
import type { CitizenDetailOperations } from './citizen-operations';
import type { AutomationOperations } from './automation-operations';
import type {
  LabelConfiguration,
  LabelFormat,
  LabelTemplate,
} from '../../features/labels/models/label-print';
import type {
  ReferralTreeBranch,
  ReferralTreeQuery,
} from '../../features/referral-tree/models/referral-tree';
import type {
  CrmNotification,
  TaskMentionNotification,
  TeamUser,
} from '../../core/models/collaboration';
import type { CitizenSearchResult } from '../../core/models/citizen-summary';
import type { UserManagementOperations, AccessPermission } from './user-management';
import type { LocalBackupOperations } from './local-backup';
import type { CursorPage, PageRequest } from './pagination';
import type {
  CitizenListPage,
  CitizenListQuery,
} from '../../features/citizens/models/citizen-list';
import type {
  RequestListPage,
  RequestListQuery,
} from '../../features/requests/models/request-list';

export interface TeamProfile {
  readonly actor: TeamUser;
  readonly users: readonly TeamUser[];
  readonly access?: {
    readonly canManageUsers: boolean;
    readonly permissions: readonly AccessPermission[];
  };
}

export interface SearchCachePage {
  readonly epoch: string;
  readonly revision: number;
  readonly reset: boolean;
  readonly records: readonly (CitizenSearchResult & { readonly searchText: string })[];
  readonly removedIds: readonly string[];
  readonly nextPage: string | null;
}

export interface BackendApi
  extends
    MessagingOperations,
    BrowserMessagingOperations,
    RegistrationDraftOperations,
    CitizenDetailOperations,
    AutomationOperations,
    UserManagementOperations,
    LocalBackupOperations,
    RecordHistoryOperations {
  searchCitizens(query: string, limit: number): readonly CitizenSearchResult[];
  searchCitizenPage(
    query: string,
    page: PageRequest,
    excludedIds: readonly string[],
  ): Promise<CursorPage<CitizenSearchResult>>;
  loadCitizenListPage(
    query: CitizenListQuery,
    page: PageRequest,
    selectedIdBatches: readonly (readonly string[])[],
  ): Promise<CitizenListPage>;
  loadCitizenActivityPage(
    id: string,
    section: CitizenActivitySection,
    page: PageRequest,
  ): Promise<CursorPage<CitizenActivityItem>>;
  loadCitizenAddressReview(
    query: string,
    page: PageRequest,
  ): Promise<CursorPage<CitizenAddressReviewItem>>;
  loadCitizenListIds(query: CitizenListQuery, page: PageRequest): Promise<CursorPage<string>>;
  loadRequestListPage(query: RequestListQuery, page: PageRequest): Promise<RequestListPage>;
  searchTaskRequestChoices(
    query: string,
    page: PageRequest,
  ): Promise<CursorPage<TaskRequestChoice>>;
  loadTaskLabelRequestCount(id: string): Promise<number>;
  loadWorkspaceVersion(): { readonly epoch: string; readonly revision: number };
  loadTeam(): TeamProfile;
  loadLabelConfiguration(): LabelConfiguration;
  saveLabelTemplate(template: LabelTemplate, asNew: boolean): LabelTemplate;
  saveLabelFormat(format: LabelFormat): LabelFormat;
  loadReferralBranch(id: string | null, query?: ReferralTreeQuery): ReferralTreeBranch | null;
  loadNotifications(): readonly TaskMentionNotification[];
  loadNotificationCenter(): readonly CrmNotification[];
  loadNotificationSummary(): Promise<NotificationSummary>;
  loadNotificationPage(page: PageRequest): Promise<NotificationPage>;
  markNotificationCenterRead(notificationId: string | null): void;
  markNotificationRead(id: string): void;
  markAllNotificationsRead(): void;
  loadHomeMessage(): string;
  syncCitizenSearch(epoch: string | null, revision: number, page: string | null): SearchCachePage;
}

export type BackendOperation = keyof BackendApi;
export type AsyncRepository<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never;
};

export type ApiInvocation = {
  [K in BackendOperation]: {
    readonly operation: K;
    readonly args: Parameters<BackendApi[K]>;
    readonly requestId: string;
  };
}[BackendOperation];

export interface ApiResult<T> {
  readonly result: T;
  readonly revision: number;
}
