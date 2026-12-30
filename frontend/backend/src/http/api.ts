import { BrowserChannel } from '../application/browser-channel';
import { readBrowserInvocation } from './browser-messaging';
import { Communications } from '../application/communications';
import {
  describePerformance,
  instrumentDatabase,
  measurePhase,
  measureRequest,
  type RequestPerformance,
} from '../application/performance';
import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import schema from '../generated/api.schema.json';
import type { ApiInvocation } from '../../../src/app/domain/contracts/backend-api';
import type { DocumentDatabase } from '../ports/document-database';
import type { IdentityProvider } from '../ports/identity-provider';
import type { FileStorage } from '../ports/file-storage';
import { AccessService } from '../application/access';
import { Dispatcher, isQuery } from '../application/dispatcher';
import { FilesService } from '../application/files';
import { ApplicationError } from '../application/error';
import { readVersion } from '../application/workspace-repository';
import type { AppAttestation } from '../ports/app-attestation';
import type { MessagingProvider } from '../ports/messaging-provider';
import {
  AdmissionLimiter,
  RequestQuota,
  auditEntry,
  recordAudit,
  requirePermission,
  requireOperationPermission,
} from '../application/security';
import type { AuditEntry } from '../application/security';

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Uint8Array;
  readonly remoteAddress?: string;
}
export interface ApiReply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}
export interface ApiDependencies {
  readonly messaging?: MessagingProvider | null;
  readonly database: DocumentDatabase;
  readonly identity: IdentityProvider;
  readonly storage: FileStorage;
  readonly allowedOrigins: readonly (string | RegExp)[];
  readonly logPerformance?: (entry: RequestPerformance) => void;
  readonly logError?: (traceId: string) => void;
  readonly attestation?: AppAttestation;
  readonly requireAppCheck?: boolean;
  readonly logAudit?: (entry: AuditEntry) => void;
}
const validate = new Ajv({ allErrors: false, strict: false }).compile<ApiInvocation>(schema);
const METHODS: Readonly<Record<string, string>> = {
  '/v1/messaging/bridge': 'POST',
  '/v1/session': 'GET',
  '/v1/actions': 'POST',
  '/v1/files': 'POST',
};

/** Transporte compartilhado pelo Functions, servidor local e testes, sem inicializar Firebase. */
export function createApi(
  dependencies: ApiDependencies,
): (request: ApiRequest) => Promise<ApiReply> {
  const database = instrumentDatabase(dependencies.database);
  const access = new AccessService(dependencies.identity, database);
  const files = new FilesService(database, dependencies.storage);
  const dispatcher = new Dispatcher(
    database,
    files,
    undefined,
    dependencies.storage,
    dependencies.messaging,
  );
  if (dependencies.requireAppCheck && !dependencies.attestation)
    throw new Error('App Check obrigatório sem adaptador de verificação.');
  const admission = new AdmissionLimiter();
  const quotas = new RequestQuota(database);
  return async (request) =>
    measureRequest(async () => {
      const traceId = randomUUID();
      describePerformance(
        traceId,
        request.path === '/v1/session'
          ? 'session'
          : request.path === '/v1/files'
            ? 'upload'
            : 'http',
      );
      const headers: Record<string, string> = {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': 'application/json; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        Vary: 'Origin',
      };
      try {
        const origin = request.headers['origin'];
        if (origin) {
          if (
            !(
              request.path === '/v1/messaging/bridge' &&
              origin === 'chrome-extension://lcpcjopolmiiccbpaljhmhadhnfdnmim'
            ) &&
            !dependencies.allowedOrigins.some((allowed) =>
              typeof allowed === 'string' ? allowed === origin : allowed.test(origin),
            )
          )
            throw new ApplicationError(403, 'ORIGIN_DENIED', 'Este endereço não está autorizado.');
          headers['Access-Control-Allow-Origin'] = origin;
          headers['Access-Control-Allow-Headers'] =
            'Authorization, Content-Type, X-File-Name, X-Firebase-AppCheck';
          headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
          headers['Access-Control-Max-Age'] = '600';
        }
        const path = request.path.replace(/\/$/u, '');
        const method = METHODS[path];
        if (!method) throw new ApplicationError(404, 'NOT_FOUND', 'Endereço não encontrado.');
        if (request.method === 'OPTIONS') return { status: 204, headers, body: null };
        if (request.method !== method) {
          headers['Allow'] = method;
          throw new ApplicationError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
        }
        admission.accept(request.remoteAddress);
        if (request.body.byteLength > (path === '/v1/files' ? 20 * 1024 * 1024 : 2 * 1024 * 1024))
          throw new ApplicationError(
            413,
            'BODY_TOO_LARGE',
            'O conteúdo enviado excede o tamanho permitido.',
          );
        if (path === '/v1/messaging/bridge') {
          const entry = readBrowserInvocation(request.body);
          const channel = new BrowserChannel(database, files);
          return {
            status: 200,
            headers,
            body:
              (await channel.handle(request.headers['authorization'], entry, () =>
                new Communications(database).advance(),
              )) ?? null,
          };
        }
        const bearer = request.headers['authorization']?.match(/^Bearer (\S+)$/u)?.[1];
        if (!bearer) throw new ApplicationError(401, 'SESSION_REQUIRED', 'Entre para continuar.');
        const appToken = request.headers['x-firebase-appcheck'];
        if (dependencies.requireAppCheck || appToken) {
          try {
            if (!appToken || !dependencies.attestation) throw new Error();
            await dependencies.attestation.verify(appToken);
          } catch {
            throw new ApplicationError(
              403,
              'APP_CHECK_REQUIRED',
              'Não foi possível verificar a aplicação. Recarregue a página.',
            );
          }
        }
        const context = {
          ...(await measurePhase('access', () =>
            access.authorize(bearer, traceId, needsTeam(request)),
          )),
          traceId,
        };
        await quotas.consume(context.identity.id, 'requests', 240);
        if (path === '/v1/session')
          return {
            status: 200,
            headers,
            body: {
              role: context.role,
              profile: { actor: context.actor, users: context.users, access: context.access },
              workspaceVersion: await readVersion(database).catch(() => undefined),
            },
          };
        if (path === '/v1/files') {
          requirePermission(context.member, 'files.upload');
          await quotas.consume(context.identity.id, 'uploads', 20);
          let name: string;
          try {
            name = decodeURIComponent(request.headers['x-file-name'] ?? '');
          } catch {
            throw new ApplicationError(400, 'INVALID_FILE', 'Nome de arquivo inválido.');
          }
          return {
            status: 201,
            headers,
            body: await files.upload(
              context,
              name,
              request.headers['content-type'] ?? '',
              request.body,
            ),
          };
        }
        let invocation: unknown;
        try {
          invocation = JSON.parse(Buffer.from(request.body).toString('utf8')) as unknown;
        } catch {
          throw new ApplicationError(400, 'INVALID_JSON', 'Envie um JSON válido.');
        }
        if (
          request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
            'application/json' ||
          !validate(invocation)
        )
          throw new ApplicationError(400, 'INVALID_INPUT', 'Confira os dados enviados.');
        const entry = invocation as ApiInvocation;
        describePerformance(traceId, entry.operation);
        if (entry.operation === 'saveUserAccess' || entry.operation === 'saveUserAccessBatch')
          await quotas.consume(context.identity.id, 'access-changes', 20);
        if (entry.operation === 'prepareLocalBackup')
          await quotas.consume(context.identity.id, 'backup-exports', 2);
        try {
          requireOperationPermission(context.member, entry.operation);
        } catch (error) {
          await recordAudit(database, auditEntry(context, entry.operation, 'denied'));
          throw error;
        }
        if (entry.operation === 'prepareLabelRecipients' && entry.args[0].length > 200)
          throw new ApplicationError(
            413,
            'BATCH_TOO_LARGE',
            'Prepare no máximo 200 etiquetas por lote.',
          );
        if (entry.operation === 'prepareLabelRecipients')
          await quotas.consume(context.identity.id, 'print-records', 20_000, entry.args[0].length);
        const actionContext = {
          ...context,
          operation: entry.operation,
          resourceIds: auditResourceIds(entry),
        };
        await recordAudit(database, auditEntry(actionContext, entry.operation, 'attempt'));
        const body = await measurePhase('operation', () =>
          dispatcher.execute(actionContext, entry),
        );
        if (entry.operation === 'saveUserAccess' || entry.operation === 'saveUserAccessBatch')
          access.invalidateTeamCache();
        if (isQuery(entry.operation))
          await recordAudit(
            database,
            auditEntry(actionContext, entry.operation, 'returned', {
              count: Array.isArray(body.result) ? body.result.length : 1,
              revision: body.revision,
            }),
          );
        dependencies.logAudit?.(
          auditEntry(actionContext, entry.operation, 'returned', { revision: body.revision }),
        );
        return { status: 200, headers, body };
      } catch (error: unknown) {
        const known = error instanceof ApplicationError;
        const status = known ? error.status : 500;
        if (status === 429) headers['Retry-After'] = '60';
        if (status >= 500) dependencies.logError?.(traceId);
        headers['Content-Type'] = 'application/problem+json; charset=utf-8';
        return {
          status,
          headers,
          body: {
            type: 'about:blank',
            status,
            code: known ? error.code : 'OPERATION_FAILED',
            title: known ? error.message : 'Não foi possível concluir esta operação.',
            traceId,
          },
        };
      }
    }, dependencies.logPerformance);
}

function auditResourceIds(invocation: ApiInvocation): readonly string[] {
  if (invocation.operation === 'prepareLabelRecipients')
    return invocation.args[0].slice(0, 200).filter((id) => /^[\w-]{1,160}$/u.test(id));
  // Somente argumentos que representam IDs. Nunca registrar nomes, busca, telefone ou texto livre.
  const identified = new Set([
    'loadDetail',
    'loadCitizenProfile',
    'loadCitizenActivityCounts',
    'loadCitizenActivityPage',
    'loadCitizenForEdit',
    'updateCitizen',
    'correctCitizenAddress',
    'loadCitizenTimeline',
    'saveObservations',
    'saveCabinetRating',
    'addCategory',
    'removeCategory',
    'registerContact',
    'loadRequestWorkspace',
    'loadRequestOverview',
    'loadRequestSection',
    'saveRequest',
    'loadTaskCollaboration',
    'saveKanbanTask',
    'addTaskComment',
    'addTaskAttachments',
    'registerRequestContact',
    'addRequestComment',
    'addRequestTask',
    'addRequestAttachments',
    'setRequestTaskCompleted',
    'startRequestAutomation',
    'loadTaskLabelRequestCount',
    'assignRequestDepartment',
    'assignRequestPattern',
  ]);
  const id = invocation.args[0];
  return identified.has(invocation.operation) &&
    typeof id === 'string' &&
    /^[\w-]{1,160}$/u.test(id)
    ? [id]
    : [];
}

const queriesWithoutTeam = new Set([
  'loadWorkspaceVersion',
  'loadHomeMessage',
  'loadDetail',
  'loadCitizenProfile',
  'loadCitizenActivityCounts',
  'loadCitizenActivityPage',
  'loadCitizenTimeline',
  'loadCitizenRegistration',
  'loadCitizenForEdit',
  'loadRequestForEdit',
  'loadRequestOverview',
  'loadRequestSection',
  'loadRequestWorkspace',
  'loadKanbanBoard',
  'loadKanbanWorkspace',
  'loadWorkHoursData',
  'listTaskRequestChoices',
  'searchTaskRequestChoices',
  'loadTaskCollaboration',
  'loadCitizenListPage',
  'loadCitizenListIds',
  'loadRequestListPage',
  'searchCitizenPage',
  'loadCitizenAddressReview',
  'prepareLabelRecipients',
  'loadReferralBranch',
  'loadCitizenCategories',
  'listTaskLabels',
  'listDepartments',
  'listRequestPatterns',
  'loadNotificationCenter',
  'loadNotificationSummary',
  'loadNotificationPage',
  'loadNotifications',
  'loadLabelConfiguration',
]);

function needsTeam(request: ApiRequest): boolean {
  if (request.path === '/v1/files') return false;
  if (request.path !== '/v1/actions') return true;
  try {
    const value: unknown = JSON.parse(Buffer.from(request.body).toString('utf8'));
    const operation =
      typeof value === 'object' && value !== null ? Reflect.get(value, 'operation') : undefined;
    return typeof operation !== 'string' || !queriesWithoutTeam.has(operation);
  } catch {
    return true;
  }
}
