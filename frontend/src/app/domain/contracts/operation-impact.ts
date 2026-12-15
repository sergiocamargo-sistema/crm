import type { BackendOperation } from './backend-api';

export const DATA_TOPICS = [
  'citizens',
  'requests',
  'tasks',
  'kanban',
  'catalogs',
  'automations',
  'team',
  'notifications',
  'labels',
  'backups',
] as const;
export type DataTopic = (typeof DATA_TOPICS)[number];

/** Operações ainda sem classificação específica conservam invalidação ampla. */
export function mutationTopics(operation: BackendOperation): readonly DataTopic[] {
  switch (operation) {
    case 'saveRegistrationDraft':
    case 'removeRegistrationDraft':
      return [];
    case 'positionKanbanTask':
      return ['tasks', 'requests', 'automations', 'notifications'];
    case 'markNotificationCenterRead':
    case 'markNotificationRead':
    case 'markAllNotificationsRead':
      return [];
    case 'saveObservations':
      return ['citizens', 'requests', 'notifications'];
    case 'saveCabinetRating':
    case 'correctCitizenAddress':
    case 'addCitizenCategories':
    case 'addCategory':
    case 'removeCategory':
      return ['citizens'];
    case 'createCitizenCategory':
      return ['catalogs', 'citizens'];
    case 'saveLabelTemplate':
    case 'saveLabelFormat':
      return ['labels'];
    case 'saveTaskLabel':
      return ['catalogs', 'tasks', 'kanban', 'requests', 'automations'];
    case 'saveRequestPattern':
      return ['catalogs', 'requests', 'automations'];
    case 'saveAutomationTemplate':
    case 'saveAutomationSet':
    case 'saveAutomationRule':
    case 'deleteAutomationTemplate':
    case 'deleteAutomationSet':
    case 'deleteAutomationRule':
      return ['automations', 'notifications'];
    default:
      return DATA_TOPICS;
  }
}

export function readTopics(operation: string): readonly DataTopic[] {
  switch (operation) {
    case 'loadBackupManagement':
      return ['backups'];
    case 'loadUserAccessTargets':
    case 'loadUserAccessHistory':
    case 'loadUserManagement':
      return ['team'];
    case 'loadNotificationSummary':
    case 'loadNotificationPage':
    case 'loadNotificationCenter':
      return ['notifications', 'team', 'backups'];
    case 'loadWorkHoursData':
      return ['tasks'];
    case 'loadCitizenProfile':
    case 'loadCitizenActivityCounts':
    case 'loadCitizenActivityPage':
    case 'loadDetail':
    case 'loadCitizenForEdit':
    case 'searchCitizenPage':
    case 'loadReferralBranch':
    case 'loadCitizenAddressReview':
    case 'prepareLabelRecipients':
      return ['citizens', 'requests'];
    case 'loadCitizenCategories':
    case 'loadCitizenRegistration':
      return ['catalogs', 'citizens'];
    case 'listDepartments':
    case 'listRequestPatterns':
    case 'listTaskLabels':
      return ['catalogs'];
    case 'loadLabelConfiguration':
      return ['labels'];
    case 'searchTaskRequestChoices':
    case 'loadRequestListPage':
    case 'loadRequestForEdit':
      return ['requests', 'citizens', 'catalogs'];
    case 'loadRequestOverview':
      return ['requests', 'citizens', 'tasks', 'catalogs'];
    case 'loadRequestSection':
      return ['requests', 'citizens', 'tasks', 'automations', 'catalogs'];
    case 'loadKanbanBoard':
      return ['kanban', 'tasks', 'requests', 'citizens', 'catalogs'];
    case 'loadTaskCollaboration':
      return ['tasks', 'requests', 'citizens', 'catalogs'];
    case 'loadAutomationWorkspace':
    case 'listRequestAutomationPlans':
      return ['automations', 'tasks', 'requests', 'catalogs'];
    default:
      return DATA_TOPICS;
  }
}
