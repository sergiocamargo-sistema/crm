import { createHash, randomUUID } from 'node:crypto';
import type { ApiResult } from '../../../src/app/domain/contracts/backend-api';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import { attachmentType } from '../../../src/app/features/requests/models/attachment-files';
import type { DatabaseReader, DocumentDatabase } from '../ports/document-database';
import type { IdentityProvider } from '../ports/identity-provider';
import { AccessService, type RequestContext } from './access';
import { requireAdministrator, validateAdministrator } from './administrative-access';
import { validateBusinessInput } from './business-input';
import { ApplicationError, RevisionConflict } from './error';
import { FilesService, validateFileUpload } from './files';
import { WorkspaceRepository } from './workspace-repository';
import { citizenAvatarScope } from './workspace-import-scope';
import { workspaceTeam } from './workspace-team';

export interface SetCitizenAvatarDirectInput {
  readonly requestId: string;
  readonly citizenId: string;
  readonly photo: {
    readonly name: string;
    readonly data: Uint8Array;
    readonly label?: string;
  };
}

export interface SetCitizenAvatarDirectResult {
  readonly kind: 'updated';
  readonly id: string;
  readonly photo: { readonly reference: string; readonly label: string };
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function validateInput(input: unknown) {
  if (
    !object(input) ||
    Object.keys(input).some((key) => !['requestId', 'citizenId', 'photo'].includes(key)) ||
    typeof input['requestId'] !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,160}$/u.test(input['requestId']) ||
    typeof input['citizenId'] !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,160}$/u.test(input['citizenId']) ||
    !object(input['photo'])
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Confira o munícipe e a foto de capa.');
  const photo = input['photo'];
  if (
    Object.keys(photo).some((key) => !['name', 'data', 'label'].includes(key)) ||
    typeof photo['name'] !== 'string' ||
    !(photo['data'] instanceof Uint8Array) ||
    (photo['label'] !== undefined && (typeof photo['label'] !== 'string' || !photo['label'].trim()))
  )
    throw new ApplicationError(400, 'INVALID_FILE', 'Informe o nome e os bytes da foto.');
  if (attachmentType(photo['name'])?.kind !== 'photo')
    throw new ApplicationError(400, 'INVALID_PHOTO', 'O avatar deve ser um arquivo de imagem.');
  validateFileUpload(photo['name'], '', photo['data']);
  const label = typeof photo['label'] === 'string' ? photo['label'].trim() : photo['name'];
  validateBusinessInput({ label });
  return {
    requestId: input['requestId'],
    citizenId: input['citizenId'],
    name: photo['name'],
    label,
    data: new Uint8Array(photo['data']),
  };
}

/** A capa vira a primeira foto, sem alterar dados/autoria nem remover a galeria existente. */
export async function setCitizenAvatarDirect(
  dependencies: {
    readonly database: DocumentDatabase;
    readonly identity: IdentityProvider;
    readonly files: FilesService;
  },
  executorToken: string,
  input: unknown,
): Promise<ApiResult<SetCitizenAvatarDirectResult>> {
  const { database, identity, files } = dependencies;
  const executor = await new AccessService(identity, database).authorize(
    executorToken,
    randomUUID(),
  );
  requireAdministrator(executor, executor.member, ['files.upload']);
  const command = validateInput(input);
  const context: RequestContext = {
    ...executor,
    operation: 'updateCitizen',
    additionalPermissions: ['records.read', 'files.upload'],
    resourceIds: [command.citizenId],
  };
  const validateExecutor = (reader: DatabaseReader): Promise<void> =>
    validateAdministrator(reader, context, ['files.upload']);
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        operation: 'admin.setCitizenAvatarDirect',
        citizenId: command.citizenId,
        name: command.name,
        label: command.label,
        sha256: createHash('sha256').update(command.data).digest('hex'),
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
    return { result: previous.result as SetCitizenAvatarDirectResult, revision: previous.revision };
  let uploaded: Awaited<ReturnType<FilesService['upload']>> | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await workspaces.load(citizenAvatarScope(command.citizenId));
    const engine = createCrmEngine(structuredClone(snapshot.state.crm), workspaceTeam(context, []));
    const current = await engine.loadCitizenForEdit(command.citizenId);
    if (!current) throw new ApplicationError(422, 'CITIZEN_NOT_FOUND', 'Munícipe não encontrado.');
    if (!uploaded) {
      await validateExecutor(database);
      uploaded = await files.upload(context, command.name, '', command.data);
    }
    const photo = { src: uploaded.reference, label: command.label };
    // A operação externa deduplica pelo conteúdo; a intenção de domínio usa o upload desta chamada.
    const internalId = `avatar-${createHash('sha256')
      .update(JSON.stringify([context.identity.id, command.requestId, uploaded.reference]))
      .digest('hex')}`;
    try {
      const updated = await engine.updateCitizen(command.citizenId, {
        requestId: internalId,
        changes: {},
        photos: [photo, ...current.photos.filter(({ src }) => src !== photo.src)],
      });
      if (updated.kind !== 'updated')
        throw new Error('A atualização da foto não deve alterar a identificação do munícipe.');
    } catch (error) {
      throw new ApplicationError(
        422,
        'INVALID_AVATAR',
        error instanceof Error ? error.message : 'Não foi possível aplicar a foto.',
      );
    }
    const fileLinks = await files.authorizeReferences(context, [photo]);
    const result: SetCitizenAvatarDirectResult = {
      kind: 'updated',
      id: command.citizenId,
      photo: { reference: uploaded.reference, label: command.label },
    };
    try {
      const committed = await workspaces.commit(
        context,
        snapshot,
        { crm: engine.snapshot(), labels: snapshot.state.labels },
        command.requestId,
        fingerprint,
        result,
        [],
        fileLinks,
        validateExecutor,
      );
      return {
        result: committed.result as SetCitizenAvatarDirectResult,
        revision: committed.revision,
      };
    } catch (error) {
      if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
    }
  }
  throw new RevisionConflict();
}
