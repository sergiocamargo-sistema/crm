import { BrowserChannel } from './browser-channel';
import { CommunicationTemplates } from './communication-templates';
import { Communications } from './communications';
import { RegistrationDrafts } from './registration-drafts';
import { Messaging } from './messaging';
import type { MessagingProvider } from '../ports/messaging-provider';
import type { KanbanBoard, KanbanMoveResult } from '../../../src/app/features/kanban/models/kanban';
import { measurePhase } from './performance';
import { RecordHistory } from './record-history';
import { createHash, randomUUID } from 'node:crypto';
import type {
  ApiInvocation,
  BackendOperation,
  ApiResult,
} from '../../../src/app/domain/contracts/backend-api';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import { LabelPrintEngine } from '../../../src/app/domain/label-print';
import { referralBranch } from '../../../src/app/domain/referral-tree';
import type { MentionNotification } from '../../../src/app/core/models/collaboration';
import { workspaceTeam } from './workspace-team';
import {
  labelFormatError,
  labelTemplateError,
} from '../../../src/app/features/labels/models/label-layout';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import { WorkspaceRepository } from './workspace-repository';
import { ApplicationError, RevisionConflict } from './error';
import { SearchCache } from './search-cache';
import { operationScope } from './workspace-scope';
import { attachmentType } from '../../../src/app/features/requests/models/attachment-files';
import type { FilesService } from './files';
import { requirePermission, requireOperationPermission } from './security';
import { UserManagement } from './user-management';
import { validateBusinessInput } from './business-input';
import { LocalBackups } from './local-backups';
import type { FileStorage } from '../ports/file-storage';
import { PagedQueries } from './paged-queries';
import { Notifications } from './notifications';
import { canAccessRoute } from '../../../src/app/domain/module-access';
import { canManageUsers, grantedPermissions } from './security';

export const isQuery = (operation: BackendOperation): boolean =>
  /^(load|list|prepare|search|sync)/u.test(operation);
export class Dispatcher {
  private readonly messaging: Messaging;
  private readonly workspaces: WorkspaceRepository;
  private readonly search: SearchCache;
  private readonly userManagement: UserManagement;
  private readonly backups: LocalBackups | null;
  private readonly pages: PagedQueries;
  private readonly history: RecordHistory;
  private readonly notifications: Notifications;
  constructor(
    private readonly database: DocumentDatabase,
    private readonly files: FilesService,
    private readonly validateAdditionalAccess?: (
      reader: DatabaseReader,
      context: RequestContext,
    ) => Promise<void>,
    backupStorage?: FileStorage,
    messagingProvider?: MessagingProvider | null,
  ) {
    this.messaging = new Messaging(database, messagingProvider ?? null);
    this.workspaces = new WorkspaceRepository(database);
    this.history = new RecordHistory(database, this.workspaces, files);
    this.pages = new PagedQueries(database);
    this.notifications = new Notifications(database);
    this.search = new SearchCache(database);
    this.userManagement = new UserManagement(database);
    this.backups = backupStorage ? new LocalBackups(database, backupStorage) : null;
  }

  async execute(context: RequestContext, invocation: ApiInvocation): Promise<ApiResult<unknown>> {
    const { operation, args, requestId } = invocation;
    requireOperationPermission(context.member, operation);
    if (operation === 'resolveTextReferences' && args[0].length > 50)
      throw new ApplicationError(400, 'BATCH_TOO_LARGE', 'Resolva até 50 links por lote.');
    if (operation === 'loadActivityDetail')
      requirePermission(
        context.member,
        args[0] === 'request'
          ? 'requests.access'
          : args[0] === 'conversation'
            ? 'conversations.access'
            : 'citizens.access',
      );
    if (operation === 'prepareLabelRecipients' && args[0].length > 200)
      throw new ApplicationError(
        413,
        'BATCH_TOO_LARGE',
        'Prepare no máximo 200 etiquetas por lote.',
      );
    if (!/^[a-zA-Z0-9_-]{8,160}$/u.test(requestId))
      throw new ApplicationError(400, 'INVALID_REQUEST_ID', 'Identificação de operação inválida.');
    if (operation !== 'saveRegistrationDraft')
      validateBusinessInput(args, '', 0, operation === 'saveCommunicationTemplate');
    const channel = new BrowserChannel(this.database);
    const communications = new Communications(this.database);
    const templates = new CommunicationTemplates(this.database, this.files);
    if (operation === 'loadCommunicationAudienceMembers')
      return { result: await templates.members(context, ...args), revision: 0 };
    if (operation === 'loadCommunicationTemplateCatalog')
      return { result: await templates.catalog(context), revision: 0 };
    if (operation === 'loadCommunicationTemplates')
      return { result: await this.files.hydrate(await templates.list(context)), revision: 0 };
    if (operation === 'saveCommunicationTemplate')
      return {
        result: await this.files.hydrate(await templates.save(context, ...args, requestId)),
        revision: 0,
      };
    if (operation === 'deleteCommunicationTemplate')
      return { result: (await templates.delete(context, ...args)) ?? null, revision: 0 };
    if (operation === 'updateCommunicationCampaign')
      return {
        result: await this.files.hydrate(await communications.update(context, ...args, requestId)),
        revision: 0,
      };
    if (operation === 'deleteCommunicationCampaign')
      return { result: (await communications.delete(context, ...args)) ?? null, revision: 0 };
    if (operation === 'registerMessagingBrowser')
      return { result: await channel.register(context, ...args), revision: 0 };
    if (operation === 'revokeMessagingBrowser')
      return { result: (await channel.revoke(context)) ?? null, revision: 0 };
    if (operation === 'createCommunicationCampaign')
      return { result: await communications.create(context, args[0], requestId), revision: 0 };
    if (operation === 'loadCommunicationCampaigns')
      return { result: await this.files.hydrate(await communications.list(context)), revision: 0 };
    if (operation === 'loadCommunicationDeliveries')
      return {
        result: await this.files.hydrate(await communications.deliveries(context, ...args)),
        revision: 0,
      };
    if (operation === 'controlCommunicationCampaign')
      return { result: (await communications.control(context, ...args)) ?? null, revision: 0 };
    if (operation === 'loadBrowserConversations')
      return { result: await communications.conversations(context, args[0]), revision: 0 };
    if (operation === 'loadBrowserConversationMessages')
      return { result: await communications.messages(context, ...args), revision: 0 };
    if (operation === 'resolveCommunicationDelivery')
      return { result: (await communications.resolve(context, ...args)) ?? null, revision: 0 };
    if (operation === 'addBrowserConversationNote')
      return {
        result: (await communications.note(context, ...args, requestId)) ?? null,
        revision: 0,
      };
    if (operation === 'replyBrowserConversation')
      return {
        result: (await communications.reply(context, ...args, requestId)) ?? null,
        revision: 0,
      };
    if (operation === 'loadMessagingStatus')
      return { result: await this.messaging.status(context), revision: 0 };
    if (operation === 'connectMessaging')
      return { result: await this.messaging.connect(context), revision: 0 };
    if (operation === 'disconnectMessaging')
      return { result: (await this.messaging.disconnect(context)) ?? null, revision: 0 };
    if (operation === 'saveMessagingLimits')
      return { result: (await this.messaging.limits(context, args[0])) ?? null, revision: 0 };
    if (operation === 'synchronizeMessagingContacts')
      return { result: await this.messaging.synchronize(context, args[0]), revision: 0 };
    if (operation === 'loadMessagingContacts')
      return { result: await this.messaging.list(context, ...args), revision: 0 };
    if (operation === 'reviewMessagingContact')
      return { result: (await this.messaging.review(context, args[0])) ?? null, revision: 0 };
    if (operation === 'startMessagingImport')
      return { result: await this.messaging.start(context, requestId), revision: 0 };
    if (operation === 'loadMessagingImport')
      return { result: await this.messaging.current(context), revision: 0 };
    if (operation === 'advanceMessagingImport')
      return { result: await this.messaging.advance(context, args[0]), revision: 0 };
    if (operation === 'cancelMessagingImport')
      return { result: (await this.messaging.cancel(context, args[0])) ?? null, revision: 0 };
    const drafts = new RegistrationDrafts(this.database, this.files);
    if (operation === 'loadRegistrationDraft')
      return { result: await this.files.hydrate(await drafts.load(context, args[0])), revision: 0 };
    if (operation === 'saveRegistrationDraft')
      return { result: await drafts.save(context, ...args, requestId), revision: 0 };
    if (operation === 'removeRegistrationDraft')
      return { result: (await drafts.remove(context, ...args)) ?? null, revision: 0 };
    if (operation === 'loadRecordHistory') {
      const result = await this.history.list(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadRecordHistoryChanges') {
      const result = await this.history.changes(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'revertRecordHistory') {
      await this.history.revert(context, ...args, requestId);
      return { result: null, revision: 0 };
    }
    if (operation === 'searchTaskRequestChoices') {
      const [text, page] = args;
      const result = await this.pages.requests(
        context,
        {
          text,
          status: '',
          includedDepartmentIds: [],
          excludedDepartmentIds: [],
          order: 'recent',
        },
        page,
      );
      return {
        result: {
          ...result,
          items: result.items.map(({ id, title, protocol, departmentId, department, citizen }) => ({
            id,
            title,
            protocol,
            departmentId,
            department,
            citizen,
          })),
        },
        revision: result.revision,
      };
    }
    if (operation === 'loadCitizenActivityPage') {
      const result = await this.pages.citizenActivities(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadCitizenListPage') {
      const result = await this.pages.citizens(context, ...args);
      return { result: await this.files.hydrate(result), revision: result.revision };
    }
    if (operation === 'loadCitizenAddressReview') {
      const result = await this.pages.citizenAddressReview(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadCitizenListIds') {
      const result = await this.pages.citizenIds(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadRequestListPage') {
      const result = await this.pages.requests(context, ...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadTaskLabelRequestCount') {
      const [id] = args;
      if (!/^[\w-]{1,160}$/u.test(id))
        throw new ApplicationError(400, 'INVALID_LABEL_ID', 'Categoria inválida.');
      const filters = [
        { field: 'group', operator: 'equals', value: 'crm.requests' },
        { field: 'value.record.labelIds', operator: 'array-contains', value: id },
      ] as const;
      const result = this.database.count
        ? await this.database.count('crmRecords', { filters })
        : (await this.database.find('crmRecords', { filters, select: [] })).length;
      return { result, revision: 0 };
    }
    if (operation === 'searchCitizenPage') {
      const result = await this.pages.searchCitizens(context, ...args);
      return { result: await this.files.hydrate(result), revision: result.revision };
    }
    if (
      operation === 'loadBackupManagement' ||
      operation === 'registerBackupDevice' ||
      operation === 'revokeBackupDevice' ||
      operation === 'prepareLocalBackup' ||
      operation === 'loadLocalBackupFiles' ||
      operation === 'loadLocalBackupChunk' ||
      operation === 'completeLocalBackup'
    ) {
      if (!this.backups)
        throw new ApplicationError(
          503,
          'BACKUP_UNAVAILABLE',
          'O armazenamento do backup não está disponível.',
        );
      let result: unknown;
      switch (operation) {
        case 'loadBackupManagement':
          result = await this.backups.loadBackupManagement(context);
          break;
        case 'registerBackupDevice':
          result = await this.backups.registerBackupDevice(context, args[0]);
          break;
        case 'revokeBackupDevice':
          result = await this.backups.revokeBackupDevice(context, args[0]);
          break;
        case 'prepareLocalBackup':
          result = await this.backups.prepareLocalBackup(context, args[0], requestId);
          break;
        case 'loadLocalBackupFiles':
          result = await this.backups.loadLocalBackupFiles(context, args[0]);
          break;
        case 'loadLocalBackupChunk':
          result = await this.backups.loadLocalBackupChunk(context, args[0]);
          break;
        case 'completeLocalBackup':
          result = await this.backups.completeLocalBackup(context, args[0]);
          break;
      }
      return { result: result ?? null, revision: 0 };
    }
    if (operation === 'loadUserAccessTargets')
      return { result: await this.userManagement.targets(context, args[0]), revision: 0 };
    if (operation === 'loadUserAccessHistory')
      return { result: await this.userManagement.history(context, args[0]), revision: 0 };
    if (operation === 'loadUserManagement')
      return { result: await this.userManagement.load(context, ...args), revision: 0 };
    if (operation === 'saveUserAccess')
      return { result: await this.userManagement.save(context, ...args, requestId), revision: 0 };
    if (operation === 'saveUserAccessBatch')
      return {
        result: await this.userManagement.saveBatch(context, ...args, requestId),
        revision: 0,
      };
    if (operation === 'loadWorkspaceVersion')
      return {
        result: (await this.database.get('crmMeta', 'head')) ?? {
          epoch: 'uninitialized',
          revision: 0,
        },
        revision: 0,
      };
    if (operation === 'loadTeam')
      return {
        result: { actor: context.actor, users: context.users, access: context.access },
        revision: 0,
      };
    if (operation === 'loadHomeMessage') return { result: '', revision: 0 };
    if (operation === 'searchCitizens') return this.search.search(...args);
    if (operation === 'syncCitizenSearch') {
      const result = await this.search.sync(...args);
      return { result, revision: result.revision };
    }
    if (operation === 'loadNotificationSummary')
      return { result: await this.notifications.summary(context), revision: 0 };
    if (operation === 'loadNotificationPage')
      return { result: await this.notifications.page(context, args[0]), revision: 0 };
    if (operation === 'loadNotificationCenter' || operation === 'loadNotifications')
      return { result: await this.notifications.load(context, operation), revision: 0 };
    if (
      operation === 'markNotificationCenterRead' ||
      operation === 'markNotificationRead' ||
      operation === 'markAllNotificationsRead'
    ) {
      await this.notifications.markRead(
        context,
        operation,
        operation === 'markAllNotificationsRead' ? null : args[0],
      );
      return { result: null, revision: 0 };
    }

    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ operation, args }))
      .digest('hex');
    const validateAdditionalAccess = this.validateAdditionalAccess;
    const validateTransaction = validateAdditionalAccess
      ? (reader: DatabaseReader) => validateAdditionalAccess(reader, context)
      : undefined;
    if (!isQuery(operation)) {
      const previous = await this.workspaces.receipt(
        context,
        requestId,
        fingerprint,
        validateTransaction,
      );
      if (previous) return { ...previous, result: await this.files.hydrate(previous.result) };
    }
    const fileLinks = isQuery(operation) ? [] : await this.files.authorizeReferences(context, args);
    const scope = operationScope(invocation);
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = await measurePhase('workspace', () =>
        this.workspaces.load(scope, isQuery(operation)),
      );
      const state = structuredClone(snapshot.state);
      const notifications: MentionNotification[] = [];
      const team = workspaceTeam(context, notifications);
      const engine = createCrmEngine(state.crm, team);
      if (
        operation === 'addCategory' &&
        !(await engine.loadCitizenCategories()).includes(args[1])
      ) {
        requirePermission(context.member, 'catalogs.manage');
        context = { ...context, additionalPermissions: ['catalogs.manage'] };
      }
      const labels = new LabelPrintEngine(state.labels);
      let result: unknown;
      try {
        if (operation === 'loadLabelConfiguration') result = labels.loadConfiguration();
        else if (operation === 'saveLabelTemplate') {
          const error = labelTemplateError(args[0]);
          if (error) throw new Error(error);
          result = labels.saveTemplate(...args);
        } else if (operation === 'saveLabelFormat') {
          const error = labelFormatError(args[0]);
          if (error) throw new Error(error);
          result = labels.saveFormat(...args);
        } else if (operation === 'listTextReferences' || operation === 'resolveTextReferences') {
          const granted = grantedPermissions(context.member);
          result = (
            operation === 'listTextReferences'
              ? engine.listTextReferences()
              : engine.resolveTextReferences(args[0])
          ).filter((reference) =>
            canAccessRoute(
              reference.href.split(/[?#]/u)[0],
              granted,
              canManageUsers(context.member),
            ),
          );
        } else if (operation === 'loadReferralBranch')
          result = referralBranch(state.crm.citizens, state.crm.profileEdits, args[0], args[1]);
        else {
          // A união ApiInvocation validada por JSON Schema é a lista fechada das operações públicas.
          const handler = (
            engine as unknown as Record<string, (...parameters: readonly unknown[]) => unknown>
          )[operation];
          if (typeof handler !== 'function')
            throw new ApplicationError(404, 'UNKNOWN_OPERATION', 'Operação não disponível.');
          const parameters: unknown[] = [...args];
          if (operation === 'addTaskAttachments' || operation === 'addRequestAttachments') {
            parameters[1] = args[1].map((attachment) => {
              if (!/^crm-file:\/\/[a-f0-9-]{36}$/u.test(attachment.url))
                throw new Error('Envie o arquivo antes de anexar.');
              const file = fileLinks.find(({ id }) => id === attachment.url.slice(11))?.metadata;
              if (!file) throw new Error('Arquivo não encontrado.');
              return {
                ...attachment,
                id: `attachment-${randomUUID()}`,
                name: file.name,
                mimeType: file.mimeType,
                size: file.size,
                kind: attachmentType(file.name, file.mimeType)!.kind,
                author: context.actor.name,
                createdAt: new Date().toISOString(),
              };
            });
          }
          result = await handler.apply(engine, parameters);
        }
      } catch (error) {
        if (error instanceof ApplicationError) throw error;
        throw new ApplicationError(
          422,
          'INVALID_OPERATION',
          error instanceof Error ? error.message : 'Não foi possível concluir a operação.',
        );
      }
      if (operation === 'positionKanbanTask') {
        const known = args[3];
        result = {
          ...(result as KanbanMoveResult),
          requiresReload:
            !known || known.epoch !== snapshot.epoch || known.revision !== snapshot.revision,
        };
      }
      if (operation === 'loadKanbanBoard' && scope?.cardStats) {
        const board = result as KanbanBoard;
        result = {
          ...board,
          tasks: board.tasks.map((task) => ({ ...task, ...scope.cardStats!.get(task.id) })),
        };
      }
      if (isQuery(operation)) {
        if (operation === 'loadKanbanBoard')
          result = {
            ...(result as KanbanBoard),
            version: { epoch: snapshot.epoch, revision: snapshot.revision },
          };
        return {
          result: await measurePhase('files', () => this.files.hydrate(result ?? null)),
          revision: snapshot.revision,
        };
      }
      try {
        const commitContext =
          operation === 'updateCitizen' &&
          args[1].changes.whatsappCommunicationsOptOut !== undefined &&
          (result as { kind?: string })?.kind === 'updated'
            ? {
                ...context,
                communicationOptOutChange: {
                  citizenId: args[0],
                  value: args[1].changes.whatsappCommunicationsOptOut,
                },
              }
            : context;
        const nextState = { crm: engine.snapshot(), labels: labels.snapshot() };
        const linkedIds = fileLinks.length ? this.files.references(nextState) : new Set<string>();
        const committed = await this.workspaces.commit(
          commitContext,
          snapshot,
          nextState,
          requestId,
          fingerprint,
          result,
          notifications,
          fileLinks.filter(({ id }) => linkedIds.has(id)),
          validateTransaction,
          operation === 'positionKanbanTask'
            ? (value, version) => ({
                ...(value as KanbanMoveResult),
                version,
                requiresReload:
                  (value as KanbanMoveResult).requiresReload ||
                  version.revision !== snapshot.revision + 1,
              })
            : undefined,
          async (transaction) => {
            if (
              operation === 'createCitizen' &&
              (result as { kind?: string })?.kind === 'created' &&
              args[0].registrationDraft
            )
              await drafts.consume(transaction, context, args[0].registrationDraft, 'citizen');
            if (operation === 'saveRequest' && args[0] === null && args[1].registrationDraft)
              await drafts.consume(transaction, context, args[1].registrationDraft, 'request');
          },
        );
        return { ...committed, result: await this.files.hydrate(committed.result) };
      } catch (error) {
        if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
      }
    }
    throw new RevisionConflict();
  }
}
