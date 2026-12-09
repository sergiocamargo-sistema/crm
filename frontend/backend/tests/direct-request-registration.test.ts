import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createCitizenDirect } from '../src/application/direct-citizen-registration';
import { createRequestDirect } from '../src/application/direct-request-registration';
import { AccessService, type MemberAccess } from '../src/application/access';
import { Dispatcher } from '../src/application/dispatcher';
import { ApplicationError } from '../src/application/error';
import { FilesService, type StoredFile } from '../src/application/files';
import type { AuditEntry } from '../src/application/security';
import { WorkspaceRepository } from '../src/application/workspace-repository';
import { MemoryDatabase } from '../src/infrastructure/memory-database';
import { MemoryFiles } from '../src/infrastructure/memory-files';
import type { IdentityProvider, VerifiedIdentity } from '../src/ports/identity-provider';
import type { ApiInvocation } from '../../src/app/domain/contracts/backend-api';
import type { NewCitizenRequest } from '../../src/app/features/citizens/models/citizen-detail';
import type { TaskSet, TaskTemplate } from '../../src/app/features/automations/models/automation';
import type { TaskMentionNotification } from '../../src/app/core/models/collaboration';

const executor: VerifiedIdentity = {
  id: 'direct-request-admin-test',
  name: 'Importador de solicitações de teste',
  email: 'request-admin@tests.invalid',
  emailVerified: true,
  provider: 'google.com',
};
const member: MemberAccess = {
  email: executor.email,
  name: executor.name,
  handle: 'importador_teste',
  active: true,
  role: 'admin',
};
const token = 'synthetic-request-admin-token';
const identity: IdentityProvider = {
  verify: async (value) => {
    if (value !== token) throw new Error('Token sintético inválido.');
    return executor;
  },
};
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

interface Input {
  readonly requestId: string;
  readonly citizenId: string;
  readonly request: NewCitizenRequest;
  readonly attachments?: readonly { readonly name: string; readonly data: Uint8Array }[];
  readonly skipAutomations?: true;
}

class CountingMemoryFiles extends MemoryFiles {
  writes = 0;
  failAtWrite: number | undefined;

  constructor() {
    super('http://127.0.0.1:4400', 'request-attachment-test-key');
  }

  override async write(path: string, content: Uint8Array, contentType: string): Promise<void> {
    this.writes++;
    if (this.writes === this.failAtWrite) throw new Error('Falha sintética de armazenamento.');
    await super.write(path, content, contentType);
  }
}

const command = (citizenId: string, extra: Partial<Input> = {}): Input => ({
  requestId: randomUUID(),
  citizenId,
  request: {
    title: 'Pedido de atendimento de teste',
    description: 'Demanda informada pelo munícipe de teste.',
    department: '',
    occurredAt: '2026-10-01T18:49:13.807Z',
    direction: 'passive',
    priority: 'Normal',
    status: 'pending',
  },
  ...extra,
});

const hasCode =
  (code: string) =>
  (error: unknown): boolean =>
    error instanceof ApplicationError && error.code === code;
const rejectedInput = (error: unknown): boolean =>
  error instanceof ApplicationError && [400, 422].includes(error.status);

async function setup() {
  const database = new MemoryDatabase();
  const storage = new CountingMemoryFiles();
  const files = new FilesService(database, storage);
  await database.atomic(async (transaction) => transaction.put('teamAccess', executor.id, member));
  const citizen = await createCitizenDirect({ database, identity }, token, {
    requestId: randomUUID(),
    responsibleUserId: executor.id,
    draft: { name: 'Munícipe fictício da solicitação' },
  });
  if (citizen.result.kind !== 'created') assert.fail('O munícipe de teste deve ser criado.');
  const citizenId = citizen.result.id;
  const state = async () => (await new WorkspaceRepository(database).load()).state.crm;
  const create = (input: unknown) =>
    createRequestDirect({ database, identity, files }, token, input);
  const action = async (invocation: ApiInvocation) => {
    const context = await new AccessService(identity, database).authorize(token);
    return new Dispatcher(database, files).execute(context, invocation);
  };
  return { database, storage, files, citizenId, state, create, action };
}

test('cria a demanda vinculada ao munícipe e vincula imagens somente aos anexos da solicitação', async () => {
  const api = await setup();
  const input = command(api.citizenId, {
    attachments: [
      { name: 'documento-de-teste.png', data: png },
      { name: 'comprovante-de-teste.jpeg', data: jpeg },
    ],
  });
  const created = await api.create(input);
  assert.equal(created.result.kind, 'created');
  assert.equal(created.result.attachmentCount, 2);
  const state = await api.state();
  assert.equal(state.requests.length, 1);
  const [entry] = state.requests;
  assert.equal(entry.citizenId, api.citizenId);
  assert.equal(entry.record.id, created.result.id);
  assert.equal(entry.record.title, input.request.title);
  assert.equal(entry.record.description, input.request.description);
  assert.equal(entry.record.createdAt, input.request.occurredAt);
  assert.equal(entry.record.createdBy, executor.name);
  assert.equal(state.citizens.length, 1);
  assert.deepEqual(state.citizens[0].photos, []);
  assert.deepEqual(state.independentTasks, []);
  assert.deepEqual(state.requestExtras[created.result.id].tasks, []);
  const attachments = state.requestExtras[created.result.id].attachments;
  assert.equal(attachments.length, 2);
  assert.deepEqual(
    created.result.attachments,
    attachments.map(({ id, name, url }) => ({ id, name, reference: url })),
  );
  assert.deepEqual(
    attachments.map(({ name }) => name),
    input.attachments?.map(({ name }) => name),
  );
  assert.deepEqual(
    attachments.map(({ mimeType }) => mimeType),
    ['image/png', 'image/jpeg'],
  );
  assert.deepEqual(
    attachments.map(({ size }) => size),
    [png.length, jpeg.length],
  );
  assert(
    attachments.every(
      ({ kind, taskId, author }) => kind === 'photo' && taskId == null && author === executor.name,
    ),
  );
  assert.equal(new Set(attachments.map(({ id }) => id)).size, 2);
  for (const [index, attachment] of attachments.entries()) {
    assert.match(attachment.url, /^crm-file:\/\/[a-f0-9-]{36}$/u);
    const metadata = await api.database.get<StoredFile>('crmFiles', attachment.url.slice(11));
    assert(metadata);
    assert.equal(metadata.attached, true);
    assert.equal(metadata.ownerId, executor.id);
    const url = await api.storage.signedReadUrl(metadata.path, new Date(Date.now() + 60_000));
    const stored = api.storage.read(new URL(url));
    assert(stored);
    assert.deepEqual(stored.content, Buffer.from(input.attachments![index].data));
  }
  const audit = await api.database.find<AuditEntry>('crmSecurityAudit');
  const creation = audit.filter(({ value }) => value.operation === 'createRequest');
  assert.equal(creation.length, 1);
  assert.equal(creation[0].value.actorId, executor.id);
  assert.equal(creation[0].value.outcome, 'committed');
});

test('repetição confirma o mesmo resultado sem criar solicitação ou reenviar arquivos', async () => {
  const api = await setup();
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  const first = await api.create(input);
  const receipt = await api.database.get<{ fingerprint: string }>(
    'crmReceipts',
    createHash('sha256').update(`${executor.id}:${input.requestId}`).digest('hex'),
  );
  assert.equal(
    receipt?.fingerprint,
    createHash('sha256')
      .update(
        JSON.stringify({
          operation: 'admin.createRequestDirect',
          citizenId: input.citizenId,
          request: input.request,
          attachments: input.attachments!.map((file) => ({
            name: file.name,
            sha256: createHash('sha256').update(file.data).digest('hex'),
          })),
        }),
      )
      .digest('hex'),
    'O comando sem flag deve continuar compatível com os recibos anteriores.',
  );
  const auditCount = (await api.database.find('crmSecurityAudit')).length;
  const journalCount = (await api.database.find('crmJournal')).length;
  const receiptCount = (await api.database.find('crmReceipts')).length;
  assert.deepEqual(await api.create(input), first);
  assert.equal(api.storage.writes, 1);
  assert.equal((await api.state()).requests.length, 1);
  assert.equal((await api.database.find('crmFiles')).length, 1);
  assert.equal((await api.database.find('crmSecurityAudit')).length, auditCount);
  assert.equal((await api.database.find('crmJournal')).length, journalCount);
  assert.equal((await api.database.find('crmReceipts')).length, receiptCount);
});

test('a mesma chave com conteúdo diferente do anexo é conflito sem novo upload', async () => {
  const api = await setup();
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  await api.create(input);
  const changed = Uint8Array.from([...png.slice(0, -1), 99]);
  await assert.rejects(
    api.create({ ...input, attachments: [{ name: 'anexo.png', data: changed }] }),
    hasCode('IDEMPOTENCY_CONFLICT'),
  );
  assert.equal(api.storage.writes, 1);
  assert.equal((await api.state()).requests.length, 1);
});

test('recusa executor sem administração ou leitura/escrita antes de enviar arquivos', async () => {
  const api = await setup();
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  const invalid: readonly MemberAccess[] = [
    { ...member, role: 'member' },
    { ...member, permissions: ['records.read', 'files.upload'] },
    { ...member, permissions: ['records.write', 'files.upload'] },
    { ...member, active: false },
  ];
  for (const access of invalid) {
    await api.database.atomic(async (transaction) =>
      transaction.put('teamAccess', executor.id, access),
    );
    await assert.rejects(
      api.create(input),
      (error: unknown) => error instanceof ApplicationError && error.status === 403,
    );
  }
  assert.equal(api.storage.writes, 0);
  assert.deepEqual((await api.state()).requests, []);
});

test('exige files.upload somente quando a solicitação tem anexos', async () => {
  const api = await setup();
  await api.database.atomic(async (transaction) =>
    transaction.put<MemberAccess>('teamAccess', executor.id, {
      ...member,
      permissions: ['records.read', 'records.write'],
    }),
  );
  await assert.rejects(
    api.create(
      command(api.citizenId, {
        attachments: [{ name: 'anexo.png', data: png }],
      }),
    ),
    hasCode('PERMISSION_DENIED'),
  );
  assert.equal(api.storage.writes, 0);
  const created = await api.create(command(api.citizenId));
  assert.equal(created.result.kind, 'created');
  assert.equal(created.result.attachmentCount, 0);
  assert.deepEqual((await api.state()).requestExtras[created.result.id].attachments, []);
});

test('munícipe inexistente ou campos inválidos não gravam solicitação nem fazem upload', async () => {
  const api = await setup();
  const baselineReceipts = (await api.database.find('crmReceipts')).length;
  const baselineRevision = (await new WorkspaceRepository(api.database).load()).revision;
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  const invalid: readonly unknown[] = [
    { ...input, citizenId: 'citizen-inexistente-test' },
    { ...input, requestId: 'short' },
    { ...input, request: { ...input.request, description: '' } },
    { ...input, request: { ...input.request, title: 'x'.repeat(121) } },
    { ...input, request: { ...input.request, departmentId: 'setor-inexistente' } },
    { ...input, request: { ...input.request, occurredAt: 'data-inválida' } },
    { ...input, attachments: [{ name: 'anexo.png', url: 'https://trello.com/anexo.png' }] },
    ...[false, null, 'true', 1].map((skipAutomations) => ({ ...input, skipAutomations })),
  ];
  for (const value of invalid) await assert.rejects(api.create(value), rejectedInput);
  assert.equal(api.storage.writes, 0);
  assert.deepEqual((await api.state()).requests, []);
  assert.equal((await api.database.find('crmReceipts')).length, baselineReceipts);
  assert.equal((await new WorkspaceRepository(api.database).load()).revision, baselineRevision);
});

test('assinatura inválida em um dos arquivos impede cadastro e envio dos demais anexos', async () => {
  const api = await setup();
  await assert.rejects(
    api.create(
      command(api.citizenId, {
        attachments: [
          { name: 'valido.png', data: png },
          { name: 'imagem-falsa.jpeg', data: new TextEncoder().encode('conteúdo de texto') },
        ],
      }),
    ),
    hasCode('INVALID_FILE_CONTENT'),
  );
  assert.equal(api.storage.writes, 0);
  assert.deepEqual((await api.state()).requests, []);
  assert.deepEqual(await api.database.find('crmFiles'), []);
});

test('falha de armazenamento não deixa solicitação parcial ou arquivos marcados como vinculados', async () => {
  const api = await setup();
  api.storage.failAtWrite = 2;
  const baselineRevision = (await new WorkspaceRepository(api.database).load()).revision;
  const baselineReceipts = (await api.database.find('crmReceipts')).length;
  await assert.rejects(
    api.create(
      command(api.citizenId, {
        attachments: [
          { name: 'primeiro.png', data: png },
          { name: 'segundo.jpeg', data: jpeg },
        ],
      }),
    ),
  );
  assert.deepEqual((await api.state()).requests, []);
  assert((await api.database.find<StoredFile>('crmFiles')).every(({ value }) => !value.attached));
  assert.equal((await api.database.find('crmReceipts')).length, baselineReceipts);
  assert.equal((await new WorkspaceRepository(api.database).load()).revision, baselineRevision);
});

test('replay não devolve dados após revogação do executor', async () => {
  const api = await setup();
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  await api.create(input);
  await api.database.atomic(async (transaction) =>
    transaction.put('teamAccess', executor.id, {
      ...member,
      active: false,
    }),
  );
  await assert.rejects(api.create(input), hasCode('ACCESS_DENIED'));
  assert.equal(api.storage.writes, 1);
  assert.equal((await api.state()).requests.length, 1);
});

test('criação executa automações por padrão e permite ignorá-las apenas na importação administrativa', async () => {
  const api = await setup();
  const templateResult = await api.action({
    operation: 'saveAutomationTemplate',
    requestId: randomUUID(),
    args: [
      null,
      null,
      {
        title: 'Conferir a demanda',
        description: 'Solicitar conferência a @importador_teste.',
        assigneeIds: [executor.id],
        labelIds: [],
        priority: 'normal',
        dueInDays: null,
      },
    ],
  });
  const template = templateResult.result as TaskTemplate;
  const setResult = await api.action({
    operation: 'saveAutomationSet',
    requestId: randomUUID(),
    args: [
      null,
      null,
      {
        name: 'Fluxo de teste da solicitação',
        steps: [{ id: 'conferencia', templateId: template.id, dependsOn: [] }],
      },
    ],
  });
  const set = setResult.result as TaskSet;
  await api.action({
    operation: 'saveAutomationRule',
    requestId: randomUUID(),
    args: [
      null,
      null,
      {
        name: 'Regra ativa de teste',
        trigger: { kind: 'request-created' },
        setId: set.id,
        enabled: true,
      },
    ],
  });
  const input = command(api.citizenId, { attachments: [{ name: 'anexo.png', data: png }] });
  const created = await api.create(input);
  const state = await api.state();
  const tasks = state.requestExtras[created.result.id].tasks;
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].assigneeIds, [executor.id]);
  assert.equal(tasks[0].title, template.title);
  assert.equal(state.automation.runs.length, 1);
  assert.equal(state.automation.runs[0].requestId, created.result.id);
  assert.equal(state.automation.runs[0].error, '');
  const notifications = await api.database.find<TaskMentionNotification>('crmNotifications');
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].value.taskId, tasks[0].id);
  assert.equal(notifications[0].value.recipientId, executor.id);
  assert.deepEqual(await api.create(input), created);
  const replayed = await api.state();
  assert.equal(replayed.automation.runs.length, 1);
  assert.equal(replayed.requestExtras[created.result.id].tasks.length, 1);
  assert.equal((await api.database.find('crmNotifications')).length, 1);
  assert.equal(api.storage.writes, 1);

  const importedInput = command(api.citizenId, {
    skipAutomations: true,
    attachments: [{ name: 'anexo-importado.png', data: png }],
  });
  const imported = await api.create(importedInput);
  const afterImport = await api.state();
  assert.equal(afterImport.requests.length, 2);
  assert.deepEqual(afterImport.requestExtras[imported.result.id].tasks, []);
  assert.equal(afterImport.requestExtras[imported.result.id].attachments.length, 1);
  assert.deepEqual(afterImport.independentTasks, replayed.independentTasks);
  assert.deepEqual(afterImport.automation, replayed.automation);
  assert.deepEqual(afterImport.taskHistory, replayed.taskHistory);
  assert.equal((await api.database.find('crmNotifications')).length, 1);
  assert.deepEqual(await api.create(importedInput), imported);
  assert.deepEqual(await api.state(), afterImport);
  assert.equal(api.storage.writes, 2);
  await assert.rejects(
    api.create({ ...importedInput, skipAutomations: undefined }),
    hasCode('IDEMPOTENCY_CONFLICT'),
  );
  await assert.rejects(
    api.create({ ...input, skipAutomations: true }),
    hasCode('IDEMPOTENCY_CONFLICT'),
  );
});
