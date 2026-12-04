import { createHash, randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import schema from '../generated/api.schema.json';
import type { ApiInvocation, ApiResult } from '../../../src/app/domain/contracts/backend-api';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { TeamContext } from '../../../src/app/domain/team-context';
import {
  emptyCitizenDraft,
  type CitizenRegistrationCommand,
  type CitizenRegistrationDraft,
  type CitizenRegistrationResult,
} from '../../../src/app/features/citizens/models/citizen-registration';
import type { DocumentDatabase, DatabaseReader } from '../ports/document-database';
import type { IdentityProvider } from '../ports/identity-provider';
import { AccessService, accessUser, type MemberAccess, type RequestContext } from './access';
import { ApplicationError, RevisionConflict } from './error';
import { WorkspaceRepository } from './workspace-repository';
import { citizenRegistrationScope } from './workspace-import-scope';
import { validateBusinessInput } from './business-input';
import { permissions } from './security';
import { requireAdministrator, validateAdministrator } from './administrative-access';

export interface CreateCitizenDirectInput {
  readonly requestId: string;
  /** Mantém a intenção de cadastro ao confirmar duplicidade com outro requestId externo. */
  readonly registrationId?: string;
  /** Informar exatamente um identificador; este exige UID vinculado ao Google. */
  readonly responsibleUserId?: string;
  /** ID real do acesso no CRM, inclusive pré-cadastro ainda sem login Google. */
  readonly responsibleAccessId?: string;
  /** Sem responsável de origem; não aceita UID/nome inventado como substituto. */
  readonly unassigned?: true;
  readonly draft: Partial<CitizenRegistrationDraft> & Pick<CitizenRegistrationDraft, 'name'>;
  readonly review?: CitizenRegistrationCommand['review'];
}

interface ValidatedInput {
  readonly requestId: string;
  readonly registrationId: string;
  readonly responsible:
    { readonly kind: 'user' | 'access'; readonly id: string } | { readonly kind: 'unassigned' };
  readonly command: CitizenRegistrationCommand;
}

const validateInvocation = new Ajv({ strict: false }).compile<ApiInvocation>(schema);
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{8,160}$/u.test(value);

function validateInput(input: unknown, executorId: string): ValidatedInput {
  if (
    !object(input) ||
    Object.keys(input).some(
      (key) =>
        ![
          'requestId',
          'registrationId',
          'responsibleUserId',
          'responsibleAccessId',
          'unassigned',
          'draft',
          'review',
        ].includes(key),
    ) ||
    !validId(input['requestId']) ||
    !validId(input['registrationId'] ?? input['requestId']) ||
    !object(input['draft'])
  )
    throw new ApplicationError(
      400,
      'INVALID_INPUT',
      'Confira o cadastro, os IDs e a identificação da operação.',
    );
  const hasUserId = Object.hasOwn(input, 'responsibleUserId');
  const hasAccessId = Object.hasOwn(input, 'responsibleAccessId');
  const hasUnassigned = Object.hasOwn(input, 'unassigned');
  const responsibleId = hasUserId ? input['responsibleUserId'] : input['responsibleAccessId'];
  if (
    Number(hasUserId) + Number(hasAccessId) + Number(hasUnassigned) !== 1 ||
    (hasUnassigned
      ? input['unassigned'] !== true
      : typeof responsibleId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(responsibleId))
  )
    throw new ApplicationError(
      400,
      'INVALID_INPUT',
      'Informe exatamente um UID vinculado, um ID de acesso ou unassigned:true.',
    );
  const registrationId = (input['registrationId'] ?? input['requestId']) as string;
  // Separa a intenção administrativa das chaves dos formulários, sem trocar o ator.
  const internalId = `direct-${createHash('sha256')
    .update(JSON.stringify([executorId, registrationId]))
    .digest('hex')}`;
  const candidate: unknown = {
    operation: 'createCitizen',
    requestId: input['requestId'],
    args: [
      {
        requestId: internalId,
        draft: { ...emptyCitizenDraft(), ...input['draft'] },
        photos: [],
        ...(input['review'] === undefined ? {} : { review: input['review'] }),
      },
    ],
  };
  validateBusinessInput(candidate);
  if (!validateInvocation(candidate) || candidate.operation !== 'createCitizen')
    throw new ApplicationError(400, 'INVALID_INPUT', 'Confira os campos do cadastro.');
  return {
    requestId: input['requestId'],
    registrationId,
    responsible: hasUnassigned
      ? { kind: 'unassigned' }
      : { kind: hasUserId ? 'user' : 'access', id: responsibleId as string },
    command: candidate.args[0],
  };
}

async function responsibleUser(reader: DatabaseReader, selection: ValidatedInput['responsible']) {
  if (selection.kind === 'unassigned')
    return {
      accessId: undefined,
      kind: 'unassigned' as const,
      userId: undefined,
      name: '',
    };
  const { id } = selection;
  const [linked, invitation] = await Promise.all([
    reader.get<MemberAccess>('teamAccess', id),
    reader.get<MemberAccess>('crmAccessInvitations', id),
  ]);
  const member = linked ?? (selection.kind === 'access' ? invitation : null);
  if (
    (linked !== null && invitation !== null) ||
    !member ||
    member.active !== true ||
    !['admin', 'member'].includes(member.role) ||
    typeof member.email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(member.email.trim()) ||
    (member.permissions !== undefined &&
      (!Array.isArray(member.permissions) ||
        member.permissions.some((permission) => !permissions.includes(permission))))
  )
    throw new ApplicationError(
      422,
      'INVALID_RESPONSIBLE',
      'O responsável deve ter um acesso único, ativo e válido no CRM; UID exige vínculo Google.',
    );
  return {
    accessId: id,
    kind: linked ? ('linked' as const) : ('pending' as const),
    userId: linked ? id : undefined,
    name: accessUser(id, member).name,
  };
}

/** Entrada administrativa: escreve pelo repositório real, sem passar pela API pública. */
export async function createCitizenDirect(
  dependencies: { readonly database: DocumentDatabase; readonly identity: IdentityProvider },
  executorToken: string,
  input: unknown,
): Promise<ApiResult<CitizenRegistrationResult>> {
  const { database, identity } = dependencies;
  const executor = await new AccessService(identity, database).authorize(
    executorToken,
    randomUUID(),
  );
  requireAdministrator(executor, executor.member);
  const {
    command,
    responsible: selection,
    requestId,
    registrationId,
  } = validateInput(input, executor.identity.id);
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        operation: 'admin.createCitizenDirect',
        ...(selection.kind === 'user'
          ? { responsibleUserId: selection.id }
          : selection.kind === 'access'
            ? { responsibleAccessId: selection.id }
            : { unassigned: true }),
        registrationId,
        command,
      }),
    )
    .digest('hex');
  const context: RequestContext = {
    ...executor,
    operation: 'createCitizen',
    additionalPermissions: ['records.read'],
  };
  const workspaces = new WorkspaceRepository(database);
  const validateExecutor = (reader: DatabaseReader): Promise<void> =>
    validateAdministrator(reader, context);
  const previous = await workspaces.receipt(context, requestId, fingerprint, validateExecutor);
  if (previous)
    return { result: previous.result as CitizenRegistrationResult, revision: previous.revision };
  for (let attempt = 0; attempt < 4; attempt++) {
    const responsible = await responsibleUser(database, selection);
    const snapshot = await workspaces.load(citizenRegistrationScope(command));
    const team: TeamContext = {
      actor: context.actor,
      users: context.users,
      validateAssignees: () => {
        throw new Error('Esta entrada só cadastra munícipes.');
      },
      notifyMentions: () => {
        throw new Error('Esta entrada não envia notificações.');
      },
    };
    const engine = createCrmEngine(structuredClone(snapshot.state.crm), team);
    let result: CitizenRegistrationResult;
    try {
      result = await engine.createCitizen(command);
    } catch (error) {
      throw new ApplicationError(
        422,
        'INVALID_CITIZEN',
        error instanceof Error ? error.message : 'Cadastro inválido.',
      );
    }
    const next = engine.snapshot();
    if (result.kind === 'created') {
      const id = result.id;
      const existing = snapshot.state.crm.citizens.find((person) => person.id === id);
      if (
        existing &&
        ((existing.responsibleAccessId ?? existing.responsibleUserId) !== responsible.accessId ||
          (existing.createdByAccessId ?? existing.createdByUserId) !== responsible.accessId ||
          existing.responsibleUserId !== responsible.userId ||
          existing.createdByUserId !== responsible.userId ||
          (responsible.kind === 'unassigned' && existing.responsible !== ''))
      )
        throw new ApplicationError(
          409,
          'ATTRIBUTION_CONFLICT',
          'Esta intenção já foi cadastrada com outra atribuição.',
        );
      if (!existing) {
        const created = next.citizens.find((person) => person.id === id);
        if (!created) throw new Error('Cadastro não encontrado no estado gerado.');
      }
    }
    const createdId = result.kind === 'created' ? result.id : null;
    const state = {
      labels: snapshot.state.labels,
      crm: {
        ...next,
        citizens: next.citizens.map((person) =>
          person.id === createdId &&
          !snapshot.state.crm.citizens.some((previous) => previous.id === person.id)
            ? {
                ...person,
                responsible: responsible.name,
                ...(responsible.accessId === undefined
                  ? {}
                  : {
                      responsibleAccessId: responsible.accessId,
                      createdByAccessId: responsible.accessId,
                    }),
                ...(responsible.userId === undefined
                  ? {}
                  : {
                      responsibleUserId: responsible.userId,
                      createdByUserId: responsible.userId,
                    }),
              }
            : person,
        ),
      },
    };
    try {
      const committed = await workspaces.commit(
        context,
        snapshot,
        state,
        requestId,
        fingerprint,
        result,
        [],
        [],
        async (transaction) => {
          await validateExecutor(transaction);
          const currentResponsible = await responsibleUser(transaction, selection);
          if (currentResponsible.kind !== responsible.kind)
            throw new ApplicationError(
              409,
              'ATTRIBUTION_CONFLICT',
              'O vínculo de origem do responsável mudou durante o cadastro.',
            );
          if (currentResponsible.name !== responsible.name) throw new RevisionConflict();
        },
      );
      return {
        result: committed.result as CitizenRegistrationResult,
        revision: committed.revision,
      };
    } catch (error) {
      if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
    }
  }
  throw new RevisionConflict();
}
