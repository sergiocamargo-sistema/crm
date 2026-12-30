import { REGISTRATION_DRAFT_REPOSITORY } from '../repositories/registration-draft.repository';
import { MESSAGING_REPOSITORY } from '../../features/messaging/messaging.repository';
import { RECORD_HISTORY_REPOSITORY } from '../../shared/repositories/record-history.repository';
import { inject, type Provider } from '@angular/core';
import { ApiClient } from './api-client';
import { QueryPageCache } from './query-page-cache';
import { SessionContext } from './session-context';
import type {
  AsyncRepository,
  BackendApi,
  BackendOperation,
} from '../../domain/contracts/backend-api';
import { CITIZEN_DETAIL_REPOSITORY } from '../../features/citizens/repositories/citizen-detail-repository';
import { AUTOMATION_REPOSITORY } from '../../features/automations/repositories/automation-repository';
import { LABEL_PRINT_REPOSITORY } from '../../features/labels/repositories/label-print-repository';
import { REFERRAL_TREE_REPOSITORY } from '../../features/referral-tree/repositories/referral-tree.repository';
import { HOME_MESSAGE_REPOSITORY } from '../../features/home/repositories/home-message.repository';
import { TEAM_REPOSITORY } from '../repositories/team.repository';
import { CITIZEN_SEARCH_REPOSITORY } from '../repositories/citizen-search-repository';
import { WORKSPACE_SYNC_REPOSITORY } from '../repositories/workspace-sync.repository';
import { FILES_REPOSITORY } from '../repositories/files.repository';
import { NOTIFICATIONS_REPOSITORY } from '../repositories/notifications.repository';
import { CachedCitizenSearch } from './citizen-search-cache';
import { USER_MANAGEMENT_REPOSITORY } from '../../features/settings/repositories/user-management.repository';
import { BACKUP_REPOSITORY } from '../../features/backups/repositories/backup.repository';

// Leituras reutilizáveis das fichas, do quadro e dos seus diálogos. O cache é
// limitado, só em memória, e invalida por sessão, permissões e revisão.
const cachedReads: ReadonlySet<BackendOperation> = new Set([
  'loadDetail',
  'loadRequestOverview',
  'loadRequestSection',
  'loadCitizenProfile',
  'loadCitizenActivityCounts',
  'loadCitizenActivityPage',
  'loadCitizenTimeline',
  'loadCitizenCategories',
  'listTextReferences',
  'loadKanbanBoard',
  'loadKanbanWorkspace',
  'loadWorkHoursData',
  'listTaskRequestChoices',
  'loadTaskCollaboration',
  'listDepartments',
  'listRequestPatterns',
]);

const sharedPendingReads: ReadonlySet<BackendOperation> = new Set(['loadBackupManagement']);

function apiRepository(): AsyncRepository<BackendApi> {
  const client = inject(ApiClient);
  const cache = inject(QueryPageCache);
  const call = client.call.bind(client) as (
    operation: BackendOperation,
    ...args: readonly unknown[]
  ) => Promise<unknown>;
  return new Proxy({} as AsyncRepository<BackendApi>, {
    get: (_target, key) =>
      typeof key === 'string' && key !== 'then'
        ? (...args: readonly unknown[]) => {
            const operation = key as BackendOperation;
            return cachedReads.has(operation) || sharedPendingReads.has(operation)
              ? cache.read(
                  [operation, args],
                  () => call(operation, ...args),
                  sharedPendingReads.has(operation) ? 0 : 30_000,
                )
              : call(operation, ...args);
          }
        : undefined,
  });
}
/** A aplicação escolhe os contratos aqui; nenhum componente conhece o provedor do banco. */
export const BACKEND_PROVIDERS: Provider[] = [
  {
    provide: MESSAGING_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return {
        registerMessagingBrowser: (...args: Parameters<BackendApi['registerMessagingBrowser']>) =>
          api.call('registerMessagingBrowser', ...args),
        revokeMessagingBrowser: () => api.call('revokeMessagingBrowser'),
        createCommunicationCampaign: (
          ...args: Parameters<BackendApi['createCommunicationCampaign']>
        ) => api.call('createCommunicationCampaign', ...args),
        loadCommunicationCampaigns: () => api.call('loadCommunicationCampaigns'),
        loadCommunicationTemplateCatalog: () => api.call('loadCommunicationTemplateCatalog'),
        loadCommunicationTemplates: () => api.call('loadCommunicationTemplates'),
        loadCommunicationAudienceMembers: (
          ...args: Parameters<BackendApi['loadCommunicationAudienceMembers']>
        ) => api.call('loadCommunicationAudienceMembers', ...args),
        saveCommunicationTemplate: (...args: Parameters<BackendApi['saveCommunicationTemplate']>) =>
          api.call('saveCommunicationTemplate', ...args),
        deleteCommunicationTemplate: (
          ...args: Parameters<BackendApi['deleteCommunicationTemplate']>
        ) => api.call('deleteCommunicationTemplate', ...args),
        updateCommunicationCampaign: (
          ...args: Parameters<BackendApi['updateCommunicationCampaign']>
        ) => api.call('updateCommunicationCampaign', ...args),
        deleteCommunicationCampaign: (
          ...args: Parameters<BackendApi['deleteCommunicationCampaign']>
        ) => api.call('deleteCommunicationCampaign', ...args),
        loadCommunicationDeliveries: (
          ...args: Parameters<BackendApi['loadCommunicationDeliveries']>
        ) => api.call('loadCommunicationDeliveries', ...args),
        controlCommunicationCampaign: (
          ...args: Parameters<BackendApi['controlCommunicationCampaign']>
        ) => api.call('controlCommunicationCampaign', ...args),
        loadBrowserConversations: (...args: Parameters<BackendApi['loadBrowserConversations']>) =>
          api.call('loadBrowserConversations', ...args),
        loadBrowserConversationMessages: (
          ...args: Parameters<BackendApi['loadBrowserConversationMessages']>
        ) => api.call('loadBrowserConversationMessages', ...args),
        replyBrowserConversation: (...args: Parameters<BackendApi['replyBrowserConversation']>) =>
          api.call('replyBrowserConversation', ...args),
        resolveCommunicationDelivery: (
          ...args: Parameters<BackendApi['resolveCommunicationDelivery']>
        ) => api.call('resolveCommunicationDelivery', ...args),
        addBrowserConversationNote: (
          ...args: Parameters<BackendApi['addBrowserConversationNote']>
        ) => api.call('addBrowserConversationNote', ...args),
        loadMessagingStatus: () => api.call('loadMessagingStatus'),
        connectMessaging: () => api.call('connectMessaging'),
        disconnectMessaging: () => api.call('disconnectMessaging'),
        saveMessagingLimits: (...args: Parameters<BackendApi['saveMessagingLimits']>) =>
          api.call('saveMessagingLimits', ...args),
        synchronizeMessagingContacts: (
          ...args: Parameters<BackendApi['synchronizeMessagingContacts']>
        ) => api.call('synchronizeMessagingContacts', ...args),
        loadMessagingContacts: (...args: Parameters<BackendApi['loadMessagingContacts']>) =>
          api.call('loadMessagingContacts', ...args),
        reviewMessagingContact: (...args: Parameters<BackendApi['reviewMessagingContact']>) =>
          api.call('reviewMessagingContact', ...args),
        startMessagingImport: () => api.call('startMessagingImport'),
        loadMessagingImport: () => api.call('loadMessagingImport'),
        advanceMessagingImport: (...args: Parameters<BackendApi['advanceMessagingImport']>) =>
          api.call('advanceMessagingImport', ...args),
        cancelMessagingImport: (...args: Parameters<BackendApi['cancelMessagingImport']>) =>
          api.call('cancelMessagingImport', ...args),
      } satisfies import('../../domain/contracts/messaging').MessagingOperations &
        import('../../domain/contracts/browser-messaging').BrowserMessagingOperations;
    },
  },
  { provide: REGISTRATION_DRAFT_REPOSITORY, useFactory: apiRepository },
  { provide: RECORD_HISTORY_REPOSITORY, useFactory: apiRepository },
  { provide: BACKUP_REPOSITORY, useFactory: apiRepository },
  { provide: USER_MANAGEMENT_REPOSITORY, useFactory: apiRepository },
  {
    provide: WORKSPACE_SYNC_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return { loadVersion: () => api.call('loadWorkspaceVersion') };
    },
  },
  {
    provide: FILES_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return { upload: (file: File) => api.upload(file) };
    },
  },
  {
    provide: NOTIFICATIONS_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      const cache = inject(QueryPageCache);
      let generation = 0;
      return {
        loadSummary: () =>
          cache.read(
            ['loadNotificationSummary', generation],
            () => api.call('loadNotificationSummary'),
            0,
          ),
        loadPage: (page: import('../../domain/contracts/pagination').PageRequest) =>
          cache.read(
            ['loadNotificationPage', generation, page],
            () => api.call('loadNotificationPage', page),
            0,
          ),
        load: () =>
          cache.read(
            ['loadNotificationCenter', generation],
            () => api.call('loadNotificationCenter'),
            0,
          ),
        markRead: async (id: string | null) => {
          await api.call('markNotificationCenterRead', id);
          generation++;
        },
      };
    },
  },
  { provide: CITIZEN_DETAIL_REPOSITORY, useFactory: apiRepository },
  { provide: AUTOMATION_REPOSITORY, useFactory: apiRepository },
  {
    provide: TEAM_REPOSITORY,
    useFactory: () => {
      const session = inject(SessionContext);
      return { load: () => session.require() };
    },
  },
  { provide: CITIZEN_SEARCH_REPOSITORY, useExisting: CachedCitizenSearch },
  {
    provide: LABEL_PRINT_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return {
        loadConfiguration: () => api.call('loadLabelConfiguration'),
        saveTemplate: (...args: Parameters<BackendApi['saveLabelTemplate']>) =>
          api.call('saveLabelTemplate', ...args),
        saveFormat: (...args: Parameters<BackendApi['saveLabelFormat']>) =>
          api.call('saveLabelFormat', ...args),
      };
    },
  },
  {
    provide: REFERRAL_TREE_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return {
        loadBranch: (...args: Parameters<BackendApi['loadReferralBranch']>) =>
          api.call('loadReferralBranch', ...args),
      };
    },
  },
  {
    provide: HOME_MESSAGE_REPOSITORY,
    useFactory: () => {
      const api = inject(ApiClient);
      return { loadMessage: () => api.call('loadHomeMessage') };
    },
  },
];
