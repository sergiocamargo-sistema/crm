import { createHash } from 'node:crypto';
import { createCrmEngine } from '../../../src/app/domain/crm-engine';
import type { MentionNotification } from '../../../src/app/core/models/collaboration';
import type { DocumentDatabase } from '../ports/document-database';
import type { RequestContext } from './access';
import { requireAdministrator, validateAdministrator } from './administrative-access';
import { ApplicationError, RevisionConflict } from './error';
import { WorkspaceRepository } from './workspace-repository';
import { loadTaskEdit } from './workspace-scope';
import { workspaceTeam } from './workspace-team';

/** Acrescenta categorias a uma tarefa existente usando seu estado atual em cada tentativa. */
export async function addTaskLabelsDirect(
  database: DocumentDatabase,
  executor: RequestContext,
  input: unknown,
) {
  requireAdministrator(executor, executor.member);
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !['requestId', 'taskId', 'labelIds'].includes(key))
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe tarefa e categorias válidas.');
  const values = input as Record<string, unknown>;
  const { requestId, taskId, labelIds } = values;
  if (
    typeof requestId !== 'string' ||
    !/^[A-Za-z0-9_-]{8,160}$/u.test(requestId) ||
    typeof taskId !== 'string' ||
    !taskId.trim() ||
    taskId.length > 160 ||
    !Array.isArray(labelIds) ||
    !labelIds.length ||
    labelIds.length > 100 ||
    labelIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 160)
  )
    throw new ApplicationError(400, 'INVALID_INPUT', 'Informe tarefa e categorias válidas.');
  const additions = [...new Set(labelIds as string[])].sort();
  const context: RequestContext = { ...executor, operation: 'saveKanbanTask' };
  const validate = (reader: Parameters<typeof validateAdministrator>[0]) =>
    validateAdministrator(reader, context);
  const workspaces = new WorkspaceRepository(database);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ operation: 'admin.addTaskLabels', taskId, labelIds: additions }))
    .digest('hex');
  const previous = await workspaces.receipt(context, requestId, fingerprint, validate);
  if (previous) return { result: previous.result, revision: previous.revision };
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await workspaces.load((records) => loadTaskEdit(records, taskId));
    const notifications: MentionNotification[] = [];
    const engine = createCrmEngine(
      structuredClone(snapshot.state.crm),
      workspaceTeam(context, notifications),
    );
    const task = engine.loadKanbanWorkspace().tasks.find((item) => item.id === taskId);
    if (!task) throw new ApplicationError(404, 'TASK_NOT_FOUND', 'Tarefa não encontrada.');
    const merged = [...new Set([...task.labelIds, ...additions])];
    try {
      engine.saveKanbanTask(taskId, {
        title: task.title,
        description: task.description,
        assigneeIds: task.assigneeIds,
        labelIds: merged,
        dueAt: task.dueAt,
        priority: task.priority,
        status: task.status,
        requestId: task.request?.id ?? '',
        customColumnId: task.customColumnId ?? '',
      });
    } catch (error) {
      throw new ApplicationError(
        422,
        'INVALID_TASK_LABELS',
        error instanceof Error ? error.message : 'Confira as categorias.',
      );
    }
    const result = {
      taskId,
      labelIds: merged,
      addedLabelIds: additions.filter((id) => !task.labelIds.includes(id)),
    };
    try {
      return await workspaces.commit(
        context,
        snapshot,
        { ...snapshot.state, crm: engine.snapshot() },
        requestId,
        fingerprint,
        result,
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
