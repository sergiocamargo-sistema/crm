import test from 'node:test';
import assert from 'node:assert/strict';
import { actor, harness, result } from './fixtures';
import type { KanbanWorkspace, TaskDraft } from '../../src/app/features/kanban/models/kanban';
import type { RequestWorkspace } from '../../src/app/features/requests/models/request-detail';

const draft = (assigneeIds: readonly string[] = [], requestId = ''): TaskDraft => ({
  title: 'Tarefa de teste sem responsável',
  description: 'Ação a distribuir pela equipe.',
  assigneeIds,
  labelIds: [],
  dueAt: '',
  status: 'todo',
  priority: 'normal',
  requestId,
  customColumnId: '',
});

async function createRequest(api: Awaited<ReturnType<typeof harness>>): Promise<string> {
  return result<string>(
    await api.action('saveRequest', [
      null,
      {
        citizenId: null,
        title: 'Demanda fictícia com tarefa a distribuir',
        description: 'Descrição da demanda de teste.',
        departmentId: '',
        patternId: null,
        dueAt: '',
        priority: 'Normal',
        status: 'pending',
      },
    ]),
  );
}

test('tarefa da solicitação pode nascer sem responsável, receber vínculo e voltar a ficar sem ninguém', async () => {
  const api = await harness();
  const requestId = await createRequest(api);
  const { requestId: _requestId, customColumnId: _columnId, ...requestTask } = draft();
  const taskId = result<string>(await api.action('addRequestTask', [requestId, requestTask]));
  let workspace = result<RequestWorkspace>(await api.action('loadRequestWorkspace', [requestId]));
  assert.equal(workspace.extras.tasks.length, 1);
  assert.equal(workspace.extras.tasks[0].id, taskId);
  assert.deepEqual(workspace.extras.tasks[0].assigneeIds, []);

  assert.equal(
    result<string>(
      await api.action('saveKanbanTask', [taskId, draft([actor.id, actor.id], requestId)]),
    ),
    taskId,
  );
  workspace = result<RequestWorkspace>(await api.action('loadRequestWorkspace', [requestId]));
  assert.deepEqual(workspace.extras.tasks[0].assigneeIds, [actor.id]);
  const createdAt = workspace.extras.tasks[0].createdAt;

  assert.equal(
    result<string>(await api.action('saveKanbanTask', [taskId, draft([], requestId)])),
    taskId,
  );
  workspace = result<RequestWorkspace>(await api.action('loadRequestWorkspace', [requestId]));
  assert.equal(workspace.extras.tasks.length, 1);
  assert.deepEqual(workspace.extras.tasks[0].assigneeIds, []);
  assert.equal(workspace.extras.tasks[0].createdAt, createdAt);
  const board = result<KanbanWorkspace>(await api.action('loadKanbanWorkspace'));
  assert.equal(board.tasks.find(({ id }) => id === taskId)?.request?.id, requestId);
  assert.deepEqual(board.tasks.find(({ id }) => id === taskId)?.assigneeIds, []);
  const removal = board.history.find(
    (event) =>
      event.taskId === taskId &&
      event.changes.some(
        ({ field, after }) => field === 'assigneeIds' && after === 'Sem responsáveis',
      ),
  );
  assert(removal);
  assert.deepEqual(removal.assigneeIds, []);
});

test('tarefa independente do Kanban permite criar e editar com responsáveis vazios', async () => {
  const api = await harness();
  const taskId = result<string>(await api.action('saveKanbanTask', [null, draft()]));
  let board = result<KanbanWorkspace>(await api.action('loadKanbanWorkspace'));
  assert.equal(board.tasks.length, 1);
  assert.deepEqual(board.tasks[0].assigneeIds, []);
  assert.equal(board.tasks[0].request, null);

  result<string>(await api.action('saveKanbanTask', [taskId, draft([actor.id])]));
  result<string>(
    await api.action('saveKanbanTask', [
      taskId,
      { ...draft(), title: 'Tarefa editada e ainda sem responsável' },
    ]),
  );
  board = result<KanbanWorkspace>(await api.action('loadKanbanWorkspace'));
  assert.equal(board.tasks.length, 1);
  assert.equal(board.tasks[0].id, taskId);
  assert.equal(board.tasks[0].title, 'Tarefa editada e ainda sem responsável');
  assert.deepEqual(board.tasks[0].assigneeIds, []);
  assert.equal(board.tasks[0].request, null);
});

test('IDs desconhecidos continuam rejeitados sem alterar tarefas, revisão ou recibos de negócio', async () => {
  const api = await harness();
  const requestId = await createRequest(api);
  const taskId = result<string>(await api.action('saveKanbanTask', [null, draft()]));
  const before = result<KanbanWorkspace>(await api.action('loadKanbanWorkspace'));
  const version = await api.database.get('crmMeta', 'head');
  const receipts = await api.database.find('crmReceipts');
  const journal = await api.database.find('crmJournal');
  const {
    requestId: _requestId,
    customColumnId: _columnId,
    ...invalidRequestTask
  } = draft(['unknown-user-test']);

  const replies = [
    await api.action('addRequestTask', [requestId, invalidRequestTask]),
    await api.action('saveKanbanTask', [null, draft(['unknown-user-test'])]),
    await api.action('saveKanbanTask', [taskId, draft([actor.id, 'unknown-user-test'])]),
  ];
  assert(replies.every(({ status }) => status === 422));
  assert.deepEqual(result<KanbanWorkspace>(await api.action('loadKanbanWorkspace')), before);
  assert.deepEqual(await api.database.get('crmMeta', 'head'), version);
  assert.deepEqual(await api.database.find('crmReceipts'), receipts);
  assert.deepEqual(await api.database.find('crmJournal'), journal);
  const request = result<RequestWorkspace>(await api.action('loadRequestWorkspace', [requestId]));
  assert.deepEqual(request.extras.tasks, []);
});

test('modelos de automação mantêm sua regra de responsáveis obrigatórios', async () => {
  const api = await harness();
  const reply = await api.action('saveAutomationTemplate', [
    null,
    null,
    {
      title: 'Modelo de teste sem responsáveis',
      description: '',
      assigneeIds: [],
      labelIds: [],
      priority: 'normal',
      dueInDays: null,
    },
  ]);
  assert.equal(reply.status, 422);
  assert.deepEqual(await api.database.find('crmReceipts'), []);
});
