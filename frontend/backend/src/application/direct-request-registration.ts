import { createHash, randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import schema from '../generated/api.schema.json';
import type { ApiInvocation, ApiResult } from '../../../src/app/domain/contracts/backend-api';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { MentionNotification } from '../../../src/app/core/models/collaboration';
import type { NewCitizenRequest } from '../../../src/app/features/citizens/models/citizen-detail';
import {
  REQUEST_PRIORITIES,
  type RequestAttachment,
} from '../../../src/app/features/requests/models/request-detail';
import { attachmentType } from '../../../src/app/features/requests/models/attachment-files';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import type { IdentityProvider } from '../ports/identity-provider';
import { AccessService, type RequestContext } from './access';
import { requireAdministrator, validateAdministrator } from './administrative-access';
import { validateBusinessInput } from './business-input';
import { ApplicationError, RevisionConflict } from './error';
import { FilesService, validateFileUpload } from './files';
import type { Permission } from './security';
import { WorkspaceRepository } from './workspace-repository';
import { requestCreationScope } from './workspace-import-scope';
import { workspaceTeam } from './workspace-team';

export interface DirectRequestFile {
  readonly name: string;
  readonly data: Uint8Array;
}

export interface CreateRequestDirectInput {
  readonly requestId: string;
  readonly citizenId: string;
  readonly request: NewCitizenRequest;
  readonly attachments?: readonly DirectRequestFile[];
  readonly skipAutomations?: true;
}

export interface CreateRequestDirectResult {
  readonly kind: 'created';
  readonly id: string;
  readonly attachmentCount: number;
  readonly attachments: readonly {
    readonly id: string;
    readonly name: string;
    readonly reference: string;
  }[];
}

const validateInvocation = new Ajv({ strict: false }).compile<ApiInvocation>(schema);
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validateInput(
  input: unknown,
): CreateRequestDirectInput & { readonly attachments: readonly DirectRequestFile[] } {
  if (
    !object(input) ||
    Object.keys(input).some(
      (key) => !['requestId', 'citizenId', 'request', 'attachments', 'skipAutomations'].includes(key),
    ) ||
    (input['skipAutomations'] !== undefined && input['skipAutomations'] !== true) ||
    typeof input['requestId'] !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,160}$/u.test(input['requestId']) ||
    typeof input['citizenId'] !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,160}$/u.test(input['citizenId'])
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Confira a solicitação e o munícipe.');
  const candidate: unknown = {
    operation: 'createRequest',
    requestId: input['requestId'],
    args: [input['citizenId'], input['request']],
  };
  validateBusinessInput(candidate);
  if (!validateInvocation(candidate) || candidate.operation !== 'createRequest')
    throw new ApplicationError(400, 'INVALID_INPUT', 'Confira os campos da solicitação.');
  const request = structuredClone(candidate.args[1]);
  if (
    request.priority !== undefined &&
    !REQUEST_PRIORITIES.some((priority) => priority === request.priority)
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe uma prioridade válida.');
  const attachments = input['attachments'] ?? [];
  if (!Array.isArray(attachments) || attachments.length > 20)
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe até 20 anexos por solicitação.');
  const files = attachments.map((file: unknown): DirectRequestFile => {
    if (
      !object(file) ||
      Object.keys(file).some((key) => !['name', 'data'].includes(key)) ||
      typeof file['name'] !== 'string' ||
      !(file['data'] instanceof Uint8Array)
    )
      throw new ApplicationError(400, 'INVALID_FILE', 'Informe o nome e os bytes do anexo.');
    validateFileUpload(file['name'], '', file['data']);
    // O fingerprint e o upload devem usar os mesmos bytes, mesmo se o chamador mudar o buffer.
    return { name: file['name'], data: new Uint8Array(file['data']) };
  });
  return {
    requestId: input['requestId'],
    citizenId: input['citizenId'],
    request,
    attachments: files,
    skipAutomations: input['skipAutomations'] === true ? true : undefined,
  };
}

/** Cadastra demanda e vínculos de anexos juntos; Storage recebe os bytes antes do commit. */
export async function createRequestDirect(
  dependencies: {
    readonly database: DocumentDatabase;
    readonly identity: IdentityProvider;
    readonly files: FilesService;
  },
  executorToken: string,
  input: unknown,
): Promise<ApiResult<CreateRequestDirectResult>> {
  const { database, identity, files } = dependencies;
  const executor = await new AccessService(identity, database).authorize(
    executorToken,
    randomUUID(),
  );
  requireAdministrator(executor, executor.member);
  const command = validateInput(input);
  const filePermissions: readonly Permission[] = command.attachments.length ? ['files.upload'] : [];
  requireAdministrator(executor, executor.member, filePermissions);
  const context: RequestContext = {
    ...executor,
    operation: 'createRequest',
    additionalPermissions: ['records.read', ...filePermissions],
  };
  const validateExecutor = (reader: DatabaseReader): Promise<void> =>
    validateAdministrator(reader, context, filePermissions);
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        operation: 'admin.createRequestDirect',
        citizenId: command.citizenId,
        request: command.request,
        attachments: command.attachments.map((file) => ({
          name: file.name,
          sha256: createHash('sha256').update(file.data).digest('hex'),
        })),
        // undefined é omitido para preservar os fingerprints dos recibos anteriores.
        skipAutomations: command.skipAutomations,
      }),
    )
    .digest('hex');
  const workspaces = new WorkspaceRepository(database);
  const previous = await workspaces.receipt(
    context,
    command.requestId,
    fingerprint,
    validateExecutor,
  );
  if (previous)
    return { result: previous.result as CreateRequestDirectResult, revision: previous.revision };
  let uploaded:
    readonly { reference: string; name: string; mimeType: string; size: number }[] | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await workspaces.load(
      requestCreationScope(command.citizenId, command.request.occurredAt),
    );
    const notifications: MentionNotification[] = [];
    const initial = structuredClone(snapshot.state.crm);
    const engine = createCrmEngine(
      command.skipAutomations
        ? { ...initial, automation: { ...initial.automation, rules: [] } }
        : initial,
      workspaceTeam(context, notifications),
    );
    let id: string;
    try {
      // Valida munícipe/catálogos e executa o domínio antes de enviar qualquer arquivo.
      id = engine.createRequest(command.citizenId, command.request);
    } catch (error) {
      throw new ApplicationError(
        422,
        'INVALID_REQUEST',
        error instanceof Error ? error.message : 'Solicitação inválida.',
      );
    }
    if (!uploaded) {
      const sent = [];
      for (const file of command.attachments) {
        await validateExecutor(database);
        sent.push(await files.upload(context, file.name, '', file.data));
      }
      uploaded = sent;
    }
    const attachments: RequestAttachment[] = uploaded.map((file) => ({
      id: `attachment-${randomUUID()}`,
      name: file.name,
      kind: attachmentType(file.name, file.mimeType)!.kind,
      mimeType: file.mimeType,
      size: file.size,
      url: file.reference,
      author: context.actor.name,
      createdAt: new Date().toISOString(),
      taskId: null,
    }));
    engine.addRequestAttachments(id, attachments);
    const fileLinks = await files.authorizeReferences(context, attachments);
    const result: CreateRequestDirectResult = {
      kind: 'created',
      id,
      attachmentCount: attachments.length,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        reference: attachment.url,
      })),
    };
    const crm = engine.snapshot();
    try {
      const committed = await workspaces.commit(
        context,
        snapshot,
        {
          // A cópia sem regras só vale para esta criação, nunca para a persistência.
          crm: command.skipAutomations ? { ...crm, automation: snapshot.state.crm.automation } : crm,
          labels: snapshot.state.labels,
        },
        command.requestId,
        fingerprint,
        result,
        notifications,
        fileLinks,
        validateExecutor,
      );
      return {
        result: committed.result as CreateRequestDirectResult,
        revision: committed.revision,
      };
    } catch (error) {
      if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
    }
  }
  throw new RevisionConflict();
}
