import { createHash } from 'node:crypto';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { RequestEditorDraft } from '../../../src/app/features/requests/models/request-detail';
import type { MentionNotification } from '../../../src/app/core/models/collaboration';
import type { DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import { requireAdministrator, validateAdministrator } from './administrative-access';
import { ApplicationError, RevisionConflict } from './error';
import { WorkspaceRepository } from './workspace-repository';
import { operationScope } from './workspace-scope';
import { workspaceTeam } from './workspace-team';
import { requireOperationPermission } from './security';

/** Acrescenta categorias sem substituir os vínculos ou campos atuais da solicitação. */
export async function addRequestLabelsDirect(
  database: DocumentDatabase,
  executor: RequestContext,
  input: unknown,
) {
  requireAdministrator(executor, executor.member);
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !['requestId', 'targetRequestId', 'labelIds'].includes(key))
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe solicitação e categorias válidas.');
  const { requestId, targetRequestId, labelIds } = input as Record<string, unknown>;
  if (
    typeof requestId !== 'string' ||
    !/^[A-Za-z0-9_-]{8,160}$/u.test(requestId) ||
    typeof targetRequestId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,160}$/u.test(targetRequestId) ||
    !Array.isArray(labelIds) ||
    !labelIds.length ||
    labelIds.length > 100 ||
    labelIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/u.test(id))
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe solicitação e categorias válidas.');
  const additions = [...new Set(labelIds as string[])].sort();
  const context: RequestContext = { ...executor, operation: 'saveRequest' };
  requireOperationPermission(context.member, 'saveRequest');
  const validate = async (reader: Parameters<typeof validateAdministrator>[0]) => {
    await validateAdministrator(reader, context);
  };
  const workspaces = new WorkspaceRepository(database);
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({ operation: 'admin.addRequestLabels', targetRequestId, labelIds: additions }),
    )
    .digest('hex');
  const previous = await workspaces.receipt(context, requestId, fingerprint, validate);
  if (previous) return { result: previous.result, revision: previous.revision };
  const placeholder: RequestEditorDraft = {
    citizenId: null,
    title: '',
    description: '',
    departmentId: '',
    patternId: '',
    dueAt: '',
    priority: 'Normal',
    status: 'pending',
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await workspaces.load(
      operationScope({ operation: 'saveRequest', args: [targetRequestId, placeholder], requestId }),
    );
    const entry = snapshot.state.crm.requests.find(({ record }) => record.id === targetRequestId);
    const extras = snapshot.state.crm.requestExtras[targetRequestId];
    if (!entry || !extras)
      throw new ApplicationError(404, 'REQUEST_NOT_FOUND', 'Solicitação não encontrada.');
    const labels = entry.record.labelIds ?? [];
    const merged = [...new Set([...labels, ...additions])];
    const notifications: MentionNotification[] = [];
    const engine = createCrmEngine(
      structuredClone(snapshot.state.crm),
      workspaceTeam(context, notifications),
    );
    try {
      engine.saveRequest(targetRequestId, {
        citizenId: entry.citizenId,
        title: entry.record.title,
        description: entry.record.description,
        departmentId: extras.departmentId,
        patternId: extras.patternId,
        dueAt: entry.record.dueAt,
        priority: entry.record.priority,
        status: entry.record.status,
        labelIds: merged,
      });
    } catch (error) {
      throw new ApplicationError(
        422,
        'INVALID_REQUEST_LABELS',
        error instanceof Error ? error.message : 'Confira as categorias.',
      );
    }
    try {
      return await workspaces.commit(
        context,
        snapshot,
        {
          ...snapshot.state,
          crm: {
            ...snapshot.state.crm,
            requests: snapshot.state.crm.requests.map((request) =>
              request.record.id === targetRequestId
                ? { ...request, record: { ...request.record, labelIds: merged } }
                : request,
            ),
          },
        },
        requestId,
        fingerprint,
        {
          requestId: targetRequestId,
          labelIds: merged,
          addedLabelIds: additions.filter((id) => !labels.includes(id)),
        },
        notifications,
        [],
        validate,
      );
    } catch (error) {
      if (!(error instanceof RevisionConflict) || attempt === 3) throw error;
    }
  }
  throw new RevisionConflict();
}
