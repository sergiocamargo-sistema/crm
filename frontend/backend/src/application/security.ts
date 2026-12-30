import { createHash, randomUUID } from 'node:crypto';
import type { BackendOperation } from '../../../src/app/domain/contracts/backend-api';
import type { DocumentDatabase, DatabaseTransaction } from '../ports/document-database';
import type { MemberAccess, RequestContext } from './access';
import { MODULE_ACCESS_PERMISSIONS } from '../../../src/app/domain/contracts/user-access';
import { ApplicationError } from './error';
import {
  ACCESS_PERMISSIONS,
  type AccessPermission,
} from '../../../src/app/domain/contracts/user-management';

export const permissions = ACCESS_PERMISSIONS;
export type Permission = AccessPermission;
export const memberPermissions: readonly Permission[] = [
  ...MODULE_ACCESS_PERMISSIONS,
  'records.read',
  'records.write',
  'files.upload',
  'search.sync',
];

export function grantedPermissions(member: MemberAccess): readonly Permission[] {
  // Uma lista explícita substitui o perfil, inclusive para um administrador.
  const granted =
    member.permissions === undefined
      ? member.role === 'admin'
        ? permissions
        : memberPermissions
      : Array.isArray(member.permissions)
        ? member.permissions
        : [];
  return permissions.filter(
    (permission) =>
      granted.includes(permission) &&
      (permission !== 'access.manage' || member.role === 'admin') &&
      (permission !== 'search.sync' ||
        (granted.includes('records.read') && granted.includes('citizens.access'))),
  );
}
export function canManageUsers(member: MemberAccess): boolean {
  return (
    member.active === true &&
    member.role === 'admin' &&
    typeof member.email === 'string' &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(member.email.trim()) &&
    (member.permissions === undefined ||
      (Array.isArray(member.permissions) &&
        member.permissions.every((p) => permissions.includes(p)))) &&
    grantedPermissions(member).includes('access.manage')
  );
}
export function requirePermission(member: MemberAccess, permission: Permission): void {
  if (!grantedPermissions(member).includes(permission))
    throw new ApplicationError(
      403,
      'PERMISSION_DENIED',
      'Sua conta não tem permissão para esta operação.',
    );
}

/** Contagem compartilhada entre instâncias, sem IP/token/dados pessoais nos documentos. */
export class RequestQuota {
  constructor(private readonly database: DocumentDatabase) {}
  async consume(userId: string, scope: string, maximum: number, cost = 1): Promise<void> {
    const minute = Math.floor(Date.now() / 60_000);
    const id = createHash('sha256').update(`${userId}:${scope}:${minute}`).digest('hex');
    const accepted = await this.database.atomic(async (transaction) => {
      const previous = await transaction.get<{ count: number }>('crmRateLimits', id);
      const count = (previous?.count ?? 0) + cost;
      if (count > maximum) return false;
      transaction.put('crmRateLimits', id, {
        count,
        expiresAt: new Date((minute + 2) * 60_000).toISOString(),
      });
      return true;
    });
    if (!accepted)
      throw new ApplicationError(429, 'RATE_LIMIT', 'Aguarde um minuto antes de continuar.');
  }
}

export interface AuditEntry {
  readonly actorId: string;
  readonly operation: string;
  readonly outcome: 'attempt' | 'committed' | 'returned' | 'denied';
  readonly traceId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly count?: number;
  readonly revision?: number;
  readonly resourceIds?: readonly string[];
  readonly authenticationMethod?: import('../ports/identity-provider').VerifiedIdentity['authenticationMethod'];
}
export function auditEntry(
  context: RequestContext,
  operation: string,
  outcome: AuditEntry['outcome'],
  details: Pick<AuditEntry, 'count' | 'revision'> = {},
): AuditEntry {
  return {
    actorId: context.identity.id,
    operation,
    outcome,
    traceId: context.traceId ?? randomUUID(),
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
    ...details,
    ...(context.resourceIds?.length ? { resourceIds: context.resourceIds } : {}),
    ...(context.identity.authenticationMethod
      ? { authenticationMethod: context.identity.authenticationMethod }
      : {}),
  };
}
export function appendAudit(transaction: DatabaseTransaction, entry: AuditEntry): void {
  transaction.put('crmSecurityAudit', randomUUID(), entry);
}
export async function recordAudit(database: DocumentDatabase, entry: AuditEntry): Promise<void> {
  await database.atomic(async (transaction) => appendAudit(transaction, entry));
}

/** Limite barato antes de consultas externas; complementa, não substitui, um WAF na borda. */
export class AdmissionLimiter {
  private readonly windows = new Map<string, { minute: number; count: number }>();
  private total = { minute: 0, count: 0 };
  accept(remoteAddress?: string): void {
    const minute = Math.floor(Date.now() / 60_000);
    if (this.total.minute !== minute) {
      this.total = { minute, count: 0 };
      this.windows.clear();
    }
    if (++this.total.count > 1200) this.deny();
    // A chave vem exclusivamente do adaptador HTTP, nunca de um header escolhido pelo cliente.
    if (!remoteAddress) return;
    const id = createHash('sha256').update(remoteAddress).digest('hex');
    const window = this.windows.get(id) ?? { minute, count: 0 };
    if (++window.count > 300) this.deny();
    this.windows.set(id, window);
  }
  private deny(): never {
    throw new ApplicationError(429, 'RATE_LIMIT', 'Muitas requisições. Aguarde um minuto.');
  }
}

export function operationPermission(operation: BackendOperation): Permission | null {
  return operationPermissions[operation];
}

// A lista fechada abaixo é verificada pelo TypeScript ao adicionar uma operação à API.
const operationPermissions = {
  addBrowserConversationNote: 'access.manage',
  resolveCommunicationDelivery: 'access.manage',
  registerMessagingBrowser: 'access.manage',
  revokeMessagingBrowser: 'access.manage',
  createCommunicationCampaign: 'access.manage',
  loadCommunicationTemplateCatalog: 'access.manage',
  loadCommunicationAudienceMembers: 'access.manage',
  loadCommunicationTemplates: 'access.manage',
  saveCommunicationTemplate: 'access.manage',
  deleteCommunicationTemplate: 'access.manage',
  updateCommunicationCampaign: 'access.manage',
  deleteCommunicationCampaign: 'access.manage',
  loadCommunicationCampaigns: 'access.manage',
  loadCommunicationDeliveries: 'access.manage',
  controlCommunicationCampaign: 'access.manage',
  loadBrowserConversations: 'access.manage',
  loadBrowserConversationMessages: 'access.manage',
  replyBrowserConversation: 'access.manage',

  loadMessagingStatus: 'access.manage',
  connectMessaging: 'access.manage',
  disconnectMessaging: 'access.manage',
  saveMessagingLimits: 'access.manage',
  synchronizeMessagingContacts: 'access.manage',
  loadMessagingContacts: 'access.manage',
  reviewMessagingContact: 'access.manage',
  startMessagingImport: 'access.manage',
  loadMessagingImport: 'access.manage',
  advanceMessagingImport: 'access.manage',
  cancelMessagingImport: 'access.manage',

  loadRegistrationDraft: 'records.write',
  saveRegistrationDraft: 'records.write',
  removeRegistrationDraft: 'records.write',
  loadRecordHistory: 'records.read',
  loadRecordHistoryChanges: 'records.read',
  revertRecordHistory: 'records.revert',
  searchCitizenPage: 'records.read',
  loadCitizenListPage: 'records.read',
  loadCitizenAddressReview: 'records.write',
  loadCitizenListIds: 'records.read',
  loadRequestListPage: 'records.read',
  loadBackupManagement: 'access.manage',
  registerBackupDevice: 'access.manage',
  revokeBackupDevice: 'access.manage',
  prepareLocalBackup: 'access.manage',
  loadLocalBackupFiles: 'access.manage',
  loadLocalBackupChunk: 'access.manage',
  completeLocalBackup: 'access.manage',
  loadUserManagement: 'access.manage',
  loadUserAccessTargets: 'access.manage',
  loadUserAccessHistory: 'access.manage',
  saveUserAccess: 'access.manage',
  saveUserAccessBatch: 'access.manage',
  loadCitizenRegistration: 'records.read',
  createCitizen: 'records.write',
  loadCitizenForEdit: 'records.read',
  updateCitizen: 'records.write',
  correctCitizenAddress: 'records.write',
  listTaskLabels: 'records.read',
  loadTaskLabelManagement: 'records.read',
  loadTaskLabelRequestCount: 'records.read',
  saveTaskLabel: 'catalogs.manage',
  deleteTaskLabel: 'catalogs.manage',
  loadRequestList: 'records.read',
  loadKanbanWorkspace: 'records.read',
  loadWorkHoursData: 'records.read',
  loadKanbanBoard: 'records.read',
  listTaskRequestChoices: 'records.read',
  searchTaskRequestChoices: 'records.read',
  saveKanbanTask: 'records.write',
  loadTaskCollaboration: 'records.read',
  addTaskComment: 'records.write',
  addTaskAttachments: 'records.write',
  listTextReferences: 'records.read',
  resolveTextReferences: 'records.read',
  moveKanbanTask: 'records.write',
  positionKanbanTask: 'records.write',
  assignKanbanTaskColumn: 'records.write',
  createKanbanColumn: 'catalogs.manage',
  loadCitizenList: 'records.read',
  prepareLabelRecipients: 'labels.print',
  loadDetail: 'records.read',
  loadCitizenProfile: 'records.read',
  loadCitizenActivityCounts: 'records.read',
  loadCitizenActivityPage: 'records.read',
  loadActivityDetail: 'records.read',
  saveRequest: 'records.write',
  createRequest: 'records.write',
  loadRequestWorkspace: 'records.read',
  loadRequestOverview: 'records.read',
  loadRequestSection: 'records.read',
  loadRequestForEdit: 'records.read',
  listRequestAutomationPlans: 'records.read',
  startRequestAutomation: 'records.write',
  loadCitizenTimeline: 'records.read',
  listDepartments: 'records.read',
  searchDepartments: 'records.read',
  saveDepartment: 'catalogs.manage',
  deleteDepartment: 'catalogs.manage',
  listRequestPatterns: 'records.read',
  loadRequestPatternManagement: 'records.read',
  saveRequestPattern: 'catalogs.manage',
  deleteRequestPattern: 'catalogs.manage',
  assignRequestDepartment: 'records.write',
  createAndAssignDepartment: 'catalogs.manage',
  assignRequestPattern: 'records.write',
  addRequestComment: 'records.write',
  addRequestTask: 'records.write',
  addRequestAttachments: 'records.write',
  addRequestAwareness: 'records.write',
  removeRequestAwareness: 'records.write',
  registerRequestContact: 'records.write',
  setRequestTaskCompleted: 'records.write',
  registerContact: 'records.write',
  saveObservations: 'records.write',
  saveCabinetRating: 'records.write',
  loadCitizenCategories: 'records.read',
  createCitizenCategory: 'catalogs.manage',
  addCategory: 'records.write',
  addCitizenCategories: 'records.write',
  removeCategory: 'records.write',
  loadAutomationWorkspace: 'records.read',
  saveAutomationTemplate: 'automations.manage',
  deleteAutomationTemplate: 'automations.manage',
  saveAutomationSet: 'automations.manage',
  deleteAutomationSet: 'automations.manage',
  saveAutomationRule: 'automations.manage',
  deleteAutomationRule: 'automations.manage',
  retryAutomationRun: 'automations.manage',
  searchCitizens: 'records.read',
  loadWorkspaceVersion: null,
  loadTeam: null,
  loadLabelConfiguration: 'records.read',
  saveLabelTemplate: 'labels.manage',
  saveLabelFormat: 'labels.manage',
  loadReferralBranch: 'records.read',
  loadNotifications: 'records.read',
  loadNotificationCenter: null,
  loadNotificationSummary: null,
  loadNotificationPage: null,
  markNotificationCenterRead: null,
  markNotificationRead: 'records.write',
  markAllNotificationsRead: 'records.write',
  loadHomeMessage: null,
  syncCitizenSearch: 'search.sync',
} satisfies Record<BackendOperation, Permission | null>;

/** Qualquer módulo listado pode usar a consulta compartilhada; ações continuam exigindo sua permissão própria. */
const operationModules = {
  addBrowserConversationNote: ['conversations.access'],
  resolveCommunicationDelivery: ['citizens.access'],
  registerMessagingBrowser: ['citizens.access'],
  revokeMessagingBrowser: ['citizens.access'],
  createCommunicationCampaign: ['citizens.access'],
  loadCommunicationTemplateCatalog: ['citizens.access'],
  loadCommunicationAudienceMembers: ['citizens.access'],
  loadCommunicationTemplates: ['citizens.access'],
  saveCommunicationTemplate: ['citizens.access'],
  deleteCommunicationTemplate: ['citizens.access'],
  updateCommunicationCampaign: ['citizens.access'],
  deleteCommunicationCampaign: ['citizens.access'],
  loadCommunicationCampaigns: ['citizens.access'],
  loadCommunicationDeliveries: ['citizens.access'],
  controlCommunicationCampaign: ['citizens.access'],
  loadBrowserConversations: ['conversations.access'],
  loadBrowserConversationMessages: ['conversations.access'],
  replyBrowserConversation: ['conversations.access'],

  loadMessagingStatus: ['citizens.access'],
  connectMessaging: ['citizens.access'],
  disconnectMessaging: ['citizens.access'],
  saveMessagingLimits: ['citizens.access'],
  synchronizeMessagingContacts: ['citizens.access'],
  loadMessagingContacts: ['citizens.access'],
  reviewMessagingContact: ['citizens.access'],
  startMessagingImport: ['citizens.access'],
  loadMessagingImport: ['citizens.access'],
  advanceMessagingImport: ['citizens.access'],
  cancelMessagingImport: ['citizens.access'],

  loadRegistrationDraft: ['citizens.access', 'requests.access'],
  saveRegistrationDraft: ['citizens.access', 'requests.access'],
  removeRegistrationDraft: ['citizens.access', 'requests.access'],
  loadRecordHistory: ['citizens.access', 'requests.access'],
  loadRecordHistoryChanges: ['citizens.access', 'requests.access'],
  revertRecordHistory: ['citizens.access', 'requests.access'],
  searchCitizenPage: ['citizens.access', 'requests.access', 'tasks.access'],
  loadCitizenListPage: ['citizens.access'],
  loadCitizenAddressReview: ['citizens.access'],
  loadCitizenListIds: ['citizens.access'],
  loadRequestListPage: ['requests.access'],
  loadBackupManagement: [],
  registerBackupDevice: [],
  revokeBackupDevice: [],
  prepareLocalBackup: [],
  loadLocalBackupFiles: [],
  loadLocalBackupChunk: [],
  completeLocalBackup: [],
  loadUserManagement: [],
  loadUserAccessTargets: [],
  loadUserAccessHistory: [],
  saveUserAccess: [],
  saveUserAccessBatch: [],
  loadCitizenRegistration: ['citizens.access'],
  createCitizen: ['citizens.access'],
  loadCitizenForEdit: ['citizens.access'],
  updateCitizen: ['citizens.access'],
  correctCitizenAddress: ['citizens.access'],
  listTaskLabels: ['tasks.access', 'requests.access', 'automations.access'],
  loadTaskLabelManagement: ['tasks.access', 'requests.access'],
  loadTaskLabelRequestCount: ['tasks.access', 'requests.access'],
  saveTaskLabel: ['tasks.access', 'requests.access'],
  deleteTaskLabel: ['tasks.access', 'requests.access'],
  loadRequestList: ['requests.access'],
  loadKanbanWorkspace: ['tasks.access', 'reports.access'],
  loadWorkHoursData: ['reports.access'],
  loadKanbanBoard: ['tasks.access'],
  listTaskRequestChoices: ['tasks.access'],
  searchTaskRequestChoices: ['tasks.access'],
  saveKanbanTask: ['tasks.access'],
  loadTaskCollaboration: ['tasks.access'],
  addTaskComment: ['tasks.access'],
  addTaskAttachments: ['tasks.access'],
  listTextReferences: MODULE_ACCESS_PERMISSIONS,
  resolveTextReferences: MODULE_ACCESS_PERMISSIONS,
  moveKanbanTask: ['tasks.access'],
  positionKanbanTask: ['tasks.access'],
  assignKanbanTaskColumn: ['tasks.access'],
  createKanbanColumn: ['tasks.access'],
  loadCitizenList: ['citizens.access'],
  prepareLabelRecipients: ['citizens.access'],
  loadDetail: ['citizens.access'],
  loadCitizenProfile: ['citizens.access'],
  loadCitizenActivityCounts: ['citizens.access'],
  loadCitizenActivityPage: ['citizens.access'],
  loadActivityDetail: ['citizens.access', 'conversations.access', 'requests.access'],
  saveRequest: ['requests.access'],
  createRequest: ['requests.access'],
  loadRequestWorkspace: ['requests.access'],
  loadRequestOverview: ['requests.access'],
  loadRequestSection: ['requests.access'],
  loadRequestForEdit: ['requests.access'],
  listRequestAutomationPlans: ['requests.access'],
  startRequestAutomation: ['requests.access'],
  loadCitizenTimeline: ['citizens.access'],
  listDepartments: ['citizens.access', 'requests.access', 'tasks.access', 'automations.access'],
  searchDepartments: ['citizens.access', 'requests.access', 'tasks.access', 'automations.access'],
  saveDepartment: ['requests.access'],
  deleteDepartment: ['requests.access'],
  listRequestPatterns: ['citizens.access', 'requests.access', 'automations.access'],
  loadRequestPatternManagement: ['requests.access'],
  saveRequestPattern: ['requests.access'],
  deleteRequestPattern: ['requests.access'],
  assignRequestDepartment: ['requests.access'],
  createAndAssignDepartment: ['requests.access'],
  assignRequestPattern: ['requests.access'],
  addRequestComment: ['requests.access'],
  addRequestTask: ['requests.access'],
  addRequestAttachments: ['requests.access'],
  addRequestAwareness: ['requests.access'],
  removeRequestAwareness: ['requests.access'],
  registerRequestContact: ['requests.access'],
  setRequestTaskCompleted: ['requests.access'],
  registerContact: ['citizens.access'],
  saveObservations: ['citizens.access'],
  saveCabinetRating: ['citizens.access'],
  loadCitizenCategories: ['citizens.access'],
  createCitizenCategory: ['citizens.access'],
  addCategory: ['citizens.access'],
  addCitizenCategories: ['citizens.access'],
  removeCategory: ['citizens.access'],
  loadAutomationWorkspace: ['automations.access'],
  saveAutomationTemplate: ['automations.access'],
  deleteAutomationTemplate: ['automations.access'],
  saveAutomationSet: ['automations.access'],
  deleteAutomationSet: ['automations.access'],
  saveAutomationRule: ['automations.access'],
  deleteAutomationRule: ['automations.access'],
  retryAutomationRun: ['automations.access'],
  searchCitizens: ['citizens.access', 'requests.access', 'tasks.access'],
  loadWorkspaceVersion: [],
  loadTeam: [],
  loadLabelConfiguration: ['citizens.access'],
  saveLabelTemplate: ['citizens.access'],
  saveLabelFormat: ['citizens.access'],
  loadReferralBranch: ['referrals.access'],
  loadNotifications: ['tasks.access'],
  loadNotificationCenter: [],
  loadNotificationSummary: [],
  loadNotificationPage: [],
  markNotificationCenterRead: [],
  markNotificationRead: ['tasks.access'],
  markAllNotificationsRead: ['tasks.access'],
  loadHomeMessage: [],
  syncCitizenSearch: ['citizens.access'],
} satisfies Record<BackendOperation, readonly Permission[]>;

export function requireOperationPermission(
  member: MemberAccess,
  operation: BackendOperation,
): void {
  const permission = operationPermission(operation);
  if (permission) requirePermission(member, permission);
  const modules: readonly Permission[] = operationModules[operation];
  if (modules.length) {
    requirePermission(member, 'records.read');
    const granted = grantedPermissions(member);
    if (!modules.some((module) => granted.includes(module)))
      throw new ApplicationError(
        403,
        'PERMISSION_DENIED',
        'Sua conta não tem acesso a este módulo.',
      );
  }
  if (
    [
      'loadTaskLabelManagement',
      'loadTaskLabelRequestCount',
      'loadRequestPatternManagement',
    ].includes(operation)
  )
    requirePermission(member, 'catalogs.manage');
  if (operation === 'loadLabelConfiguration') requirePermission(member, 'labels.print');
}
