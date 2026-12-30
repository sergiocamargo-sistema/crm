// Gerado de BackendApi e seus contratos. Não editar manualmente.
import type { CitizenListQuery, CitizenListResult, CitizenListPage } from '../../../src/app/features/citizens/models/citizen-list';
import type { CommunicationAudience, CommunicationMedia, CommunicationPart, CommunicationTemplateDraft, CommunicationTemplate, CommunicationTemplateCatalog, CommunicationTemplateOperations } from '../../../src/app/domain/contracts/communication-templates';
import type { MessagingConnectionState, MessagingLimits, ContactImportState, ContactReviewCommand, MessagingOperations } from '../../../src/app/domain/contracts/messaging';
import type { BrowserDeviceStatus, BrowserDeviceCredentials, BrowserDeviceRegistration, BrowserContact, BrowserMessage, BrowserHeartbeat, BrowserCommand, BrowserCommandResult, BrowserInvocation, CommunicationCampaignDraft, CommunicationCampaign, CommunicationDelivery, BrowserConversation, BrowserMessagePage, BrowserMessagingOperations } from '../../../src/app/domain/contracts/browser-messaging';
import type { RequestOverview, RequestDetailSection, RequestSectionData } from '../../../src/app/domain/contracts/request-screen';
import type { CitizenProfile, CitizenActivityCounts, CitizenActivityItem, CitizenActivitySection } from '../../../src/app/domain/contracts/citizen-profile';
import type { WorkHoursData, WorkHoursQuery } from '../../../src/app/domain/contracts/work-hours-data';
import type { CitizenDetail, NewCitizenInteraction, NewCitizenRequest, CitizenPhoto } from '../../../src/app/features/citizens/models/citizen-detail';
import type { CitizenEditingData, CitizenRegistrationCommand, CitizenRegistrationConfiguration, CitizenRegistrationResult, CitizenUpdateCommand, CitizenRegistrationDraft } from '../../../src/app/features/citizens/models/citizen-registration';
import type { LabelRecipient, LabelConfiguration, LabelFormat, LabelTemplate } from '../../../src/app/features/labels/models/label-print';
import type { TaskStatus } from '../../../src/app/core/models/task';
import type { CitizenAddressCorrection, CitizenAddressReviewItem } from '../../../src/app/domain/contracts/citizen-address-review';
import type { CabinetRating } from '../../../src/app/core/models/cabinet-rating';
import type { TaskLabel, TaskLabelDraft, TaskLabelManagementResult } from '../../../src/app/core/models/task-label';
import type { KanbanBoard, KanbanWorkspace, TaskRequestChoice, TaskDraft, TaskCollaboration, KanbanMoveTarget, KanbanMoveResult, KanbanBoardVersion } from '../../../src/app/features/kanban/models/kanban';
import type { TextReference, CrmNotification, TaskMentionNotification, TeamUser } from '../../../src/app/core/models/collaboration';
import type { ActivityKind, ActivityRecord } from '../../../src/app/features/activities/models/activity-detail';
import type { TimelineEntry } from '../../../src/app/features/activities/models/timeline-entry';
import type { Department, DepartmentDraft, RequestPattern, RequestPatternDraft, RequestWorkspace, RequestEditingData, RequestEditorDraft, RequestAutomationPlan, NewRequestComment, NewRequestTask, RequestAttachment } from '../../../src/app/features/requests/models/request-detail';
import type { RequestListQuery, RequestListResult, RequestListPage } from '../../../src/app/features/requests/models/request-list';
import type { DepartmentOption } from '../../../src/app/features/requests/models/department-options';
import type { RequestPatternManagementResult } from '../../../src/app/features/requests/models/request-pattern-management';
import type { CursorPage, PageRequest } from '../../../src/app/domain/contracts/pagination';
import type { RecordHistorySubject, RecordHistoryOperations } from '../../../src/app/domain/contracts/record-history';
import type { CitizenSummary, CitizenSearchResult } from '../../../src/app/core/models/citizen-summary';
import type { RegistrationDraftKey, RegistrationDraftData, RegistrationDraftOperations } from '../../../src/app/domain/contracts/registration-draft';
import type { AutomationRule, AutomationRuleDraft, AutomationWorkspace, TaskSet, TaskSetDraft, TaskTemplate, TaskTemplateDraft } from '../../../src/app/features/automations/models/automation';
import type { UserAccessHistory, UserAccessLookup, UserManagementResult, UserAccessRecord, UserAccessDraft, UserAccessBatchPatch, UserAccessBatchResult, UserAccessBatchTarget } from '../../../src/app/domain/contracts/user-access';
import type { BackupCredentials, BackupChunkRequest, LocalBackupOperations } from '../../../src/app/domain/contracts/local-backup';
import type { NotificationSummary, NotificationPage } from '../../../src/app/domain/contracts/notification-center';
import type { CitizenDetailOperations } from '../../../src/app/domain/contracts/citizen-operations';
import type { AutomationOperations } from '../../../src/app/domain/contracts/automation-operations';
import type { ReferralTreeBranch, ReferralTreeQuery } from '../../../src/app/features/referral-tree/models/referral-tree';
import type { UserManagementOperations, AccessPermission } from '../../../src/app/domain/contracts/user-management';
export type ConcreteInvocation =
  | { readonly operation: 'loadCommunicationAudienceMembers'; readonly requestId: string; readonly args: [ids: readonly string[]] }
  | { readonly operation: 'loadCommunicationTemplateCatalog'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadCommunicationTemplates'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'saveCommunicationTemplate'; readonly requestId: string; readonly args: [id: string | null, draft: CommunicationTemplateDraft, expectedVersion: number | null] }
  | { readonly operation: 'deleteCommunicationTemplate'; readonly requestId: string; readonly args: [id: string, expectedVersion: number] }
  | { readonly operation: 'registerMessagingBrowser'; readonly requestId: string; readonly args: [name: string, credentials: BrowserDeviceCredentials] }
  | { readonly operation: 'revokeMessagingBrowser'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'createCommunicationCampaign'; readonly requestId: string; readonly args: [draft: CommunicationCampaignDraft] }
  | { readonly operation: 'updateCommunicationCampaign'; readonly requestId: string; readonly args: [id: string, draft: CommunicationCampaignDraft, expectedVersion: number] }
  | { readonly operation: 'deleteCommunicationCampaign'; readonly requestId: string; readonly args: [id: string, expectedVersion: number] }
  | { readonly operation: 'loadCommunicationCampaigns'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadCommunicationDeliveries'; readonly requestId: string; readonly args: [campaignId: string | null, after: string | null] }
  | { readonly operation: 'controlCommunicationCampaign'; readonly requestId: string; readonly args: [id: string, action: 'pause' | 'resume' | 'cancel'] }
  | { readonly operation: 'loadBrowserConversations'; readonly requestId: string; readonly args: [after: string | null] }
  | { readonly operation: 'loadBrowserConversationMessages'; readonly requestId: string; readonly args: [id: string, after: string | null] }
  | { readonly operation: 'addBrowserConversationNote'; readonly requestId: string; readonly args: [id: string, text: string] }
  | { readonly operation: 'replyBrowserConversation'; readonly requestId: string; readonly args: [id: string, text: string] }
  | { readonly operation: 'resolveCommunicationDelivery'; readonly requestId: string; readonly args: [id: string, decision: 'confirmed' | 'cancelled', reason: string] }
  | { readonly operation: 'loadMessagingStatus'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'connectMessaging'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'disconnectMessaging'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'saveMessagingLimits'; readonly requestId: string; readonly args: [limits: MessagingLimits] }
  | { readonly operation: 'synchronizeMessagingContacts'; readonly requestId: string; readonly args: [restart: boolean] }
  | { readonly operation: 'loadMessagingContacts'; readonly requestId: string; readonly args: [state: ContactImportState | null, after: string | null] }
  | { readonly operation: 'reviewMessagingContact'; readonly requestId: string; readonly args: [command: ContactReviewCommand] }
  | { readonly operation: 'startMessagingImport'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadMessagingImport'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'advanceMessagingImport'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'cancelMessagingImport'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadRequestOverview'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadRequestSection'; readonly requestId: string; readonly args: [id: string, section: RequestDetailSection] }
  | { readonly operation: 'loadCitizenProfile'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadCitizenActivityCounts'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadCitizenRegistration'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'createCitizen'; readonly requestId: string; readonly args: [command: CitizenRegistrationCommand] }
  | { readonly operation: 'loadCitizenForEdit'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'updateCitizen'; readonly requestId: string; readonly args: [id: string, command: CitizenUpdateCommand] }
  | { readonly operation: 'correctCitizenAddress'; readonly requestId: string; readonly args: [id: string, correction: CitizenAddressCorrection] }
  | { readonly operation: 'listTaskLabels'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadTaskLabelManagement'; readonly requestId: string; readonly args: [query: string] }
  | { readonly operation: 'saveTaskLabel'; readonly requestId: string; readonly args: [id: string | null, draft: TaskLabelDraft] }
  | { readonly operation: 'deleteTaskLabel'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadRequestList'; readonly requestId: string; readonly args: [query: RequestListQuery] }
  | { readonly operation: 'loadKanbanWorkspace'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadWorkHoursData'; readonly requestId: string; readonly args: [query?: WorkHoursQuery] }
  | { readonly operation: 'loadKanbanBoard'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'listTaskRequestChoices'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'saveKanbanTask'; readonly requestId: string; readonly args: [id: string | null, draft: TaskDraft] }
  | { readonly operation: 'loadTaskCollaboration'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'addTaskComment'; readonly requestId: string; readonly args: [id: string, text: string, parentId: string | null] }
  | { readonly operation: 'addTaskAttachments'; readonly requestId: string; readonly args: [id: string, attachments: readonly RequestAttachment[]] }
  | { readonly operation: 'listTextReferences'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'resolveTextReferences'; readonly requestId: string; readonly args: [hrefs: readonly string[]] }
  | { readonly operation: 'moveKanbanTask'; readonly requestId: string; readonly args: [id: string, status: TaskStatus] }
  | { readonly operation: 'positionKanbanTask'; readonly requestId: string; readonly args: [id: string, target: KanbanMoveTarget, beforeId: string | null, knownVersion?: KanbanBoardVersion] }
  | { readonly operation: 'assignKanbanTaskColumn'; readonly requestId: string; readonly args: [id: string, columnId: string | null] }
  | { readonly operation: 'createKanbanColumn'; readonly requestId: string; readonly args: [name: string] }
  | { readonly operation: 'loadCitizenList'; readonly requestId: string; readonly args: [query: CitizenListQuery] }
  | { readonly operation: 'prepareLabelRecipients'; readonly requestId: string; readonly args: [citizenIds: readonly string[]] }
  | { readonly operation: 'loadDetail'; readonly requestId: string; readonly args: [citizenId: string] }
  | { readonly operation: 'loadActivityDetail'; readonly requestId: string; readonly args: [kind: ActivityKind, id: string] }
  | { readonly operation: 'saveRequest'; readonly requestId: string; readonly args: [id: string | null, draft: RequestEditorDraft] }
  | { readonly operation: 'createRequest'; readonly requestId: string; readonly args: [citizenId: string | null, request: NewCitizenRequest] }
  | { readonly operation: 'loadRequestWorkspace'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadRequestForEdit'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'listRequestAutomationPlans'; readonly requestId: string; readonly args: [patternId: string | null, requestId?: string] }
  | { readonly operation: 'startRequestAutomation'; readonly requestId: string; readonly args: [requestId: string, ruleId: string] }
  | { readonly operation: 'loadCitizenTimeline'; readonly requestId: string; readonly args: [citizenId: string] }
  | { readonly operation: 'listDepartments'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'searchDepartments'; readonly requestId: string; readonly args: [query: string] }
  | { readonly operation: 'saveDepartment'; readonly requestId: string; readonly args: [id: string | null, draft: DepartmentDraft] }
  | { readonly operation: 'deleteDepartment'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'listRequestPatterns'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadRequestPatternManagement'; readonly requestId: string; readonly args: [query: string] }
  | { readonly operation: 'saveRequestPattern'; readonly requestId: string; readonly args: [id: string | null, draft: RequestPatternDraft] }
  | { readonly operation: 'deleteRequestPattern'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'assignRequestDepartment'; readonly requestId: string; readonly args: [requestId: string, departmentId: string] }
  | { readonly operation: 'createAndAssignDepartment'; readonly requestId: string; readonly args: [requestId: string, name: string] }
  | { readonly operation: 'assignRequestPattern'; readonly requestId: string; readonly args: [requestId: string, patternId: string | null] }
  | { readonly operation: 'addRequestComment'; readonly requestId: string; readonly args: [requestId: string, comment: NewRequestComment] }
  | { readonly operation: 'addRequestTask'; readonly requestId: string; readonly args: [requestId: string, task: NewRequestTask] }
  | { readonly operation: 'addRequestAttachments'; readonly requestId: string; readonly args: [requestId: string, attachments: readonly RequestAttachment[]] }
  | { readonly operation: 'addRequestAwareness'; readonly requestId: string; readonly args: [requestId: string, citizenId: string] }
  | { readonly operation: 'removeRequestAwareness'; readonly requestId: string; readonly args: [requestId: string, awarenessId: string] }
  | { readonly operation: 'registerRequestContact'; readonly requestId: string; readonly args: [requestId: string, contact: NewCitizenInteraction] }
  | { readonly operation: 'setRequestTaskCompleted'; readonly requestId: string; readonly args: [requestId: string, taskId: string, completed: boolean] }
  | { readonly operation: 'registerContact'; readonly requestId: string; readonly args: [citizenId: string, contact: NewCitizenInteraction] }
  | { readonly operation: 'saveObservations'; readonly requestId: string; readonly args: [citizenId: string, text: string] }
  | { readonly operation: 'saveCabinetRating'; readonly requestId: string; readonly args: [citizenId: string, rating: CabinetRating | null] }
  | { readonly operation: 'loadCitizenCategories'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'createCitizenCategory'; readonly requestId: string; readonly args: [name: string] }
  | { readonly operation: 'addCategory'; readonly requestId: string; readonly args: [citizenId: string, name: string] }
  | { readonly operation: 'addCitizenCategories'; readonly requestId: string; readonly args: [citizenIds: readonly string[], names: readonly string[]] }
  | { readonly operation: 'removeCategory'; readonly requestId: string; readonly args: [citizenId: string, name: string] }
  | { readonly operation: 'loadRecordHistory'; readonly requestId: string; readonly args: [subject: RecordHistorySubject, page: PageRequest] }
  | { readonly operation: 'loadRecordHistoryChanges'; readonly requestId: string; readonly args: [subject: RecordHistorySubject, eventId: string, page: PageRequest] }
  | { readonly operation: 'revertRecordHistory'; readonly requestId: string; readonly args: [subject: RecordHistorySubject, eventId: string] }
  | { readonly operation: 'loadRegistrationDraft'; readonly requestId: string; readonly args: [key: RegistrationDraftKey] }
  | { readonly operation: 'saveRegistrationDraft'; readonly requestId: string; readonly args: [key: RegistrationDraftKey, version: number | null, data: RegistrationDraftData] }
  | { readonly operation: 'removeRegistrationDraft'; readonly requestId: string; readonly args: [key: RegistrationDraftKey, version: number] }
  | { readonly operation: 'loadAutomationWorkspace'; readonly requestId: string; readonly args: [query: string] }
  | { readonly operation: 'saveAutomationTemplate'; readonly requestId: string; readonly args: [id: string | null, version: number | null, draft: TaskTemplateDraft] }
  | { readonly operation: 'deleteAutomationTemplate'; readonly requestId: string; readonly args: [id: string, version: number] }
  | { readonly operation: 'saveAutomationSet'; readonly requestId: string; readonly args: [id: string | null, version: number | null, draft: TaskSetDraft] }
  | { readonly operation: 'deleteAutomationSet'; readonly requestId: string; readonly args: [id: string, version: number] }
  | { readonly operation: 'saveAutomationRule'; readonly requestId: string; readonly args: [id: string | null, version: number | null, draft: AutomationRuleDraft] }
  | { readonly operation: 'deleteAutomationRule'; readonly requestId: string; readonly args: [id: string, version: number] }
  | { readonly operation: 'retryAutomationRun'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadUserManagement'; readonly requestId: string; readonly args: [query: string, includeHistory?: boolean] }
  | { readonly operation: 'loadUserAccessTargets'; readonly requestId: string; readonly args: [targets: readonly UserAccessLookup[]] }
  | { readonly operation: 'loadUserAccessHistory'; readonly requestId: string; readonly args: [page: PageRequest] }
  | { readonly operation: 'saveUserAccess'; readonly requestId: string; readonly args: [id: string | null, version: number | null, draft: UserAccessDraft] }
  | { readonly operation: 'saveUserAccessBatch'; readonly requestId: string; readonly args: [targets: readonly UserAccessBatchTarget[], patch: UserAccessBatchPatch] }
  | { readonly operation: 'loadBackupManagement'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'registerBackupDevice'; readonly requestId: string; readonly args: [input: {
    readonly id: string;
    readonly name: string;
    readonly secret: string;
  }] }
  | { readonly operation: 'revokeBackupDevice'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'prepareLocalBackup'; readonly requestId: string; readonly args: [input: BackupCredentials] }
  | { readonly operation: 'loadLocalBackupFiles'; readonly requestId: string; readonly args: [input: BackupCredentials & { readonly jobId: string; readonly page: number }] }
  | { readonly operation: 'loadLocalBackupChunk'; readonly requestId: string; readonly args: [input: BackupChunkRequest] }
  | { readonly operation: 'completeLocalBackup'; readonly requestId: string; readonly args: [input: BackupCredentials & {
      readonly jobId: string;
      readonly snapshotHash: string;
      readonly manifestHash: string;
      readonly fileCount: number;
      readonly totalBytes: number;
    }] }
  | { readonly operation: 'searchCitizens'; readonly requestId: string; readonly args: [query: string, limit: number] }
  | { readonly operation: 'searchCitizenPage'; readonly requestId: string; readonly args: [query: string, page: PageRequest, excludedIds: readonly string[]] }
  | { readonly operation: 'loadCitizenListPage'; readonly requestId: string; readonly args: [query: CitizenListQuery, page: PageRequest, selectedIdBatches: readonly (readonly string[])[]] }
  | { readonly operation: 'loadCitizenActivityPage'; readonly requestId: string; readonly args: [id: string, section: CitizenActivitySection, page: PageRequest] }
  | { readonly operation: 'loadCitizenAddressReview'; readonly requestId: string; readonly args: [query: string, page: PageRequest] }
  | { readonly operation: 'loadCitizenListIds'; readonly requestId: string; readonly args: [query: CitizenListQuery, page: PageRequest] }
  | { readonly operation: 'loadRequestListPage'; readonly requestId: string; readonly args: [query: RequestListQuery, page: PageRequest] }
  | { readonly operation: 'searchTaskRequestChoices'; readonly requestId: string; readonly args: [query: string, page: PageRequest] }
  | { readonly operation: 'loadTaskLabelRequestCount'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'loadWorkspaceVersion'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadTeam'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadLabelConfiguration'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'saveLabelTemplate'; readonly requestId: string; readonly args: [template: LabelTemplate, asNew: boolean] }
  | { readonly operation: 'saveLabelFormat'; readonly requestId: string; readonly args: [format: LabelFormat] }
  | { readonly operation: 'loadReferralBranch'; readonly requestId: string; readonly args: [id: string | null, query?: ReferralTreeQuery] }
  | { readonly operation: 'loadNotifications'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadNotificationCenter'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadNotificationSummary'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadNotificationPage'; readonly requestId: string; readonly args: [page: PageRequest] }
  | { readonly operation: 'markNotificationCenterRead'; readonly requestId: string; readonly args: [notificationId: string | null] }
  | { readonly operation: 'markNotificationRead'; readonly requestId: string; readonly args: [id: string] }
  | { readonly operation: 'markAllNotificationsRead'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'loadHomeMessage'; readonly requestId: string; readonly args: [] }
  | { readonly operation: 'syncCitizenSearch'; readonly requestId: string; readonly args: [epoch: string | null, revision: number, page: string | null] };
type RequireComplete<T extends never> = T;
export type MissingApiOperations = RequireComplete<Exclude<keyof import('../../../src/app/domain/contracts/backend-api').BackendApi, ConcreteInvocation['operation']>>;
