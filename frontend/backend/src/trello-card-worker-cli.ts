import { randomUUID } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import Ajv from 'ajv';
import schema from './generated/api.schema.json';
import type {
  ApiInvocation,
  BackendOperation,
} from '../../src/app/domain/contracts/backend-api';
import { GoogleIamIdentity } from './infrastructure/google-iam-identity';
import { createDatabase } from './config/persistence';
import { FirebaseFiles } from './infrastructure/firebase-files';
import { FilesService } from './application/files';
import { AccessService, type RequestContext } from './application/access';
import {
  requireAdministrator,
  validateAdministrator,
} from './application/administrative-access';
import { Dispatcher } from './application/dispatcher';
import { ApplicationError } from './application/error';
import { readPrivateFile } from './administrative-cli';
import { createCitizenDirect } from './application/direct-citizen-registration';
import { setCitizenAvatarDirect } from './application/direct-citizen-avatar';
import { createRequestDirect } from './application/direct-request-registration';
import { addTaskLabelsDirect } from './application/direct-task-labels';
import { addRequestLabelsDirect } from './application/direct-request-labels';
import { MAX_ATTACHMENT_SIZE } from '../../src/app/features/requests/models/attachment-files';

const PROJECT = 'sergio-6ceff';
const BUCKET = 'sergio-6ceff.firebasestorage.app';
const allowedActions = new Set<BackendOperation>([
  'loadTeam',
  'loadUserManagement',
  'loadWorkspaceVersion',
  'searchCitizens',
  'loadCitizenForEdit',
  'loadDetail',
  'loadRequestWorkspace',
  'loadAutomationWorkspace',
  'listRequestAutomationPlans',
  'listDepartments',
  'listRequestPatterns',
  'loadKanbanWorkspace',
  'listTaskLabels',
  'saveTaskLabel',
  'addRequestComment',
  'addRequestTask',
  'addRequestAttachments',
]);
const validateInvocation = new Ajv({ strict: false }).compile<ApiInvocation>(schema);
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const output = (value: unknown): void => {
  process.stdout.write(JSON.stringify(value) + '\n');
};

/** Somente este executor privado devolve referências duráveis sem assinar URLs. */
class ReferenceOnlyFiles extends FilesService {
  override async hydrate(value: unknown): Promise<unknown> {
    return value;
  }
}

async function localFile(input: unknown): Promise<{ name: string; data: Uint8Array }> {
  if (
    !object(input) ||
    Object.keys(input).some((key) => !['path', 'name', 'label'].includes(key)) ||
    typeof input['path'] !== 'string' ||
    !input['path'].trim() ||
    (input['name'] !== undefined &&
      (typeof input['name'] !== 'string' || !input['name'].trim()))
  )
    throw new ApplicationError(
      400,
      'INVALID_LOCAL_FILE',
      'Informe caminho local e nome válidos.',
    );
  const path = resolve(input['path']);
  return {
    name: typeof input['name'] === 'string' ? input['name'] : basename(path),
    data: await readPrivateFile(path, MAX_ATTACHMENT_SIZE),
  };
}

async function main(): Promise<void> {
  if (process.env['FUNCTION_TARGET'] || process.env['K_SERVICE'])
    throw new ApplicationError(
      403,
      'ADMIN_CLI_ONLY',
      'Executor exclusivo da administração local.',
    );
  if (!process.env['GOOGLE_APPLICATION_CREDENTIALS'])
    throw new ApplicationError(
      401,
      'ADC_REQUIRED',
      'Informe a credencial administrativa ADC autorizada.',
    );
  const app = initializeApp({ projectId: PROJECT, storageBucket: BUCKET });
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  try {
    const database = createDatabase();
    const identity = new GoogleIamIdentity();
    const context = await new AccessService(identity, database).authorize('', randomUUID());
    requireAdministrator(context, context.member);
    const files = new ReferenceOnlyFiles(database, new FirebaseFiles());
    const dispatcher = new Dispatcher(database, files, validateAdministrator);
    output({
      ready: true,
      actor: { id: context.actor.id, name: context.actor.name },
      project: PROJECT,
      bucket: BUCKET,
    });

    for await (const line of lines) {
      if (!line.trim()) continue;
      let id: string | null = null;
      try {
        if (Buffer.byteLength(line) > 1024 * 1024)
          throw new ApplicationError(
            413,
            'INPUT_TOO_LARGE',
            'Comando administrativo excede o limite.',
          );
        const command: unknown = JSON.parse(line);
        if (
          !object(command) ||
          Object.keys(command).some((key) => !['id', 'operation', 'input'].includes(key)) ||
          typeof command['id'] !== 'string' ||
          !/^[A-Za-z0-9_-]{1,160}$/u.test(command['id']) ||
          typeof command['operation'] !== 'string'
        )
          throw new ApplicationError(
            400,
            'INVALID_COMMAND',
            'Confira o identificador e a operação.',
          );
        id = command['id'];
        const input = command['input'];
        let result: unknown;
        switch (command['operation']) {
          case 'request-labels':
            result = await addRequestLabelsDirect(database, context, input);
            break;
          case 'task-labels':
            result = await addTaskLabelsDirect(database, context, input);
            break;
          case 'citizen':
            result = await createCitizenDirect({ database, identity }, '', input);
            break;
          case 'avatar': {
            if (!object(input) || !object(input['photo']))
              throw new ApplicationError(
                400,
                'INVALID_INPUT',
                'Confira o avatar e o munícipe.',
              );
            const photo = input['photo'];
            const loaded = await localFile(photo);
            result = await setCitizenAvatarDirect({ database, identity, files }, '', {
              ...input,
              photo: {
                ...loaded,
                ...(photo['label'] === undefined ? {} : { label: photo['label'] }),
              },
            });
            break;
          }
          case 'request': {
            if (
              !object(input) ||
              (input['attachments'] !== undefined && !Array.isArray(input['attachments']))
            )
              throw new ApplicationError(
                400,
                'INVALID_INPUT',
                'Confira a solicitação e os anexos.',
              );
            const attachments = input['attachments'] ?? [];
            if (!Array.isArray(attachments) || attachments.length > 20)
              throw new ApplicationError(400, 'INVALID_INPUT', 'Informe até vinte anexos.');
            const loaded = [];
            for (const attachment of attachments) loaded.push(await localFile(attachment));
            result = await createRequestDirect({ database, identity, files }, '', {
              ...input,
              attachments: loaded,
            });
            break;
          }
          case 'upload': {
            const loaded = await localFile(input);
            await validateAdministrator(database, context, ['files.upload']);
            result = await files.upload(context, loaded.name, '', loaded.data);
            break;
          }
          case 'action': {
            if (!validateInvocation(input) || !allowedActions.has(input.operation))
              throw new ApplicationError(
                400,
                'INVALID_ADMIN_ACTION',
                'Ação não permitida ou argumentos inválidos.',
              );
            await validateAdministrator(database, context);
            const actionContext: RequestContext = {
              ...context,
              operation: input.operation,
              additionalPermissions: ['records.read'],
            };
            result = await dispatcher.execute(actionContext, input);
            break;
          }
          default:
            throw new ApplicationError(
              400,
              'INVALID_OPERATION',
              'Operação administrativa não permitida.',
            );
        }
        output({ id, ok: true, result });
      } catch (error: unknown) {
        if (error instanceof ApplicationError)
          output({ id, ok: false, error: { code: error.code, message: error.message } });
        else {
          const code =
            object(error) &&
            (typeof error['code'] === 'string' || typeof error['code'] === 'number')
              ? String(error['code'])
              : undefined;
          output({
            id,
            ok: false,
            error: {
              code: 'ADMIN_COMMAND_FAILED',
              message: 'Não foi possível concluir o comando administrativo.',
              ...(code && /^[A-Za-z0-9_-]{1,64}$/u.test(code) ? { debugCode: code } : {}),
            },
          });
        }
      }
    }
  } finally {
    lines.close();
    await deleteApp(app);
  }
}

void main().catch((error: unknown) => {
  output({
    ready: false,
    error:
      error instanceof ApplicationError
        ? { code: error.code, message: error.message }
        : {
            code: 'ADMIN_WORKER_START_FAILED',
            message: 'Não foi possível iniciar o executor administrativo.',
          },
  });
  process.exitCode = 1;
});
