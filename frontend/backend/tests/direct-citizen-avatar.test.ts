import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createCitizenDirect } from '../src/application/direct-citizen-registration';
import { setCitizenAvatarDirect } from '../src/application/direct-citizen-avatar';
import { AccessService, type MemberAccess } from '../src/application/access';
import { Dispatcher } from '../src/application/dispatcher';
import { ApplicationError } from '../src/application/error';
import { FilesService, type StoredFile } from '../src/application/files';
import { WorkspaceRepository } from '../src/application/workspace-repository';
import { MemoryDatabase } from '../src/infrastructure/memory-database';
import { MemoryFiles } from '../src/infrastructure/memory-files';
import type { IdentityProvider, VerifiedIdentity } from '../src/ports/identity-provider';
import type { ApiInvocation } from '../../src/app/domain/contracts/backend-api';
import type { CitizenPhoto } from '../../src/app/features/citizens/models/citizen-detail';
import type {
  CitizenListQuery,
  CitizenListResult,
} from '../../src/app/features/citizens/models/citizen-list';

const executor: VerifiedIdentity = {
  id: 'avatar-admin-test',
  name: 'Importador de avatar de teste',
  email: 'avatar-admin@tests.invalid',
  emailVerified: true,
  provider: 'google.com',
};
const member: MemberAccess = {
  email: executor.email,
  name: executor.name,
  active: true,
  role: 'admin',
};
const responsibleId = 'avatar-origin-responsible-test';
const responsible: MemberAccess = {
  email: 'avatar-origin@tests.invalid',
  name: 'Criador de origem de teste',
  active: true,
  role: 'member',
};
const token = 'synthetic-avatar-admin-token';
const identity: IdentityProvider = {
  verify: async (value) => {
    if (value !== token) throw new Error('Token sintético inválido.');
    return executor;
  },
};
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);

interface AvatarInput {
  readonly requestId: string;
  readonly citizenId: string;
  readonly photo: {
    readonly name: string;
    readonly data: Uint8Array;
    readonly label?: string;
  };
}

class CountingMemoryFiles extends MemoryFiles {
  writes = 0;
  failNextWrite = false;
  afterWrite: (() => Promise<void>) | undefined;

  constructor() {
    super('http://127.0.0.1:4400', 'avatar-memory-signing-key');
  }

  override async write(path: string, content: Uint8Array, contentType: string): Promise<void> {
    this.writes++;
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('Falha sintética de armazenamento.');
    }
    await super.write(path, content, contentType);
    const next = this.afterWrite;
    this.afterWrite = undefined;
    await next?.();
  }
}

const command = (citizenId: string, extra: Partial<AvatarInput> = {}): AvatarInput => ({
  requestId: randomUUID(),
  citizenId,
  photo: { name: 'capa-do-cartao.png', data: png, label: 'Foto de capa de origem' },
  ...extra,
});

const hasCode =
  (code: string) =>
  (error: unknown): boolean =>
    error instanceof ApplicationError && error.code === code;
const invalidInput = (error: unknown): boolean =>
  error instanceof ApplicationError && [400, 404, 422].includes(error.status);

async function setup() {
  const database = new MemoryDatabase();
  const storage = new CountingMemoryFiles();
  const files = new FilesService(database, storage);
  await database.atomic(async (transaction) => {
    transaction.put('teamAccess', executor.id, member);
    transaction.put('teamAccess', responsibleId, responsible);
  });
  const registered = await createCitizenDirect({ database, identity }, token, {
    requestId: randomUUID(),
    responsibleUserId: responsibleId,
    draft: { name: 'Munícipe fictício do avatar', observations: 'Observação preservada.' },
  });
  if (registered.result.kind !== 'created') assert.fail('O cadastro de teste deve ser criado.');
  const citizenId = registered.result.id;
  const state = async () => (await new WorkspaceRepository(database).load()).state.crm;
  const person = async () => {
    const current = (await state()).citizens.find(({ id }) => id === citizenId);
    assert(current);
    return current;
  };
  const avatar = (input: unknown) =>
    setCitizenAvatarDirect({ database, identity, files }, token, input);
  const action = async (invocation: ApiInvocation) => {
    const context = await new AccessService(identity, database).authorize(token);
    return new Dispatcher(database, files).execute(context, invocation);
  };
  const seedPhoto = async (): Promise<CitizenPhoto> => {
    const context = await new AccessService(identity, database).authorize(token);
    const uploaded = await files.upload(context, 'foto-anterior.jpeg', '', jpeg);
    const photo = { src: uploaded.reference, label: 'Foto anterior da galeria' };
    await action({
      operation: 'updateCitizen',
      requestId: randomUUID(),
      args: [citizenId, { requestId: randomUUID(), changes: {}, photos: [photo] }],
    });
    return photo;
  };
  return { database, storage, files, citizenId, state, person, avatar, action, seedPhoto };
}

test('capa ocupa a primeira foto e a projeção de avatar sem apagar galeria ou autoria', async () => {
  const api = await setup();
  const oldPhoto = await api.seedPhoto();
  const previous = await api.person();
  const input = command(api.citizenId);
  const saved = await api.avatar(input);
  assert.equal(saved.result.kind, 'updated');
  assert.equal(saved.result.id, api.citizenId);
  assert.equal(saved.result.photo.label, input.photo.label);
  assert.match(saved.result.photo.reference, /^crm-file:\/\/[a-f0-9-]{36}$/u);
  const current = await api.person();
  assert.deepEqual(current.photos, [
    { src: saved.result.photo.reference, label: saved.result.photo.label },
    oldPhoto,
  ]);
  assert.deepEqual({ ...current, photos: previous.photos }, previous);
  assert.equal(current.responsibleUserId, responsibleId);
  assert.equal(current.createdByUserId, responsibleId);
  assert.equal(current.responsible, responsible.name);
  const query: CitizenListQuery = {
    query: '',
    neighborhoods: [],
    cabinetRatings: [],
    ageRanges: [],
    birthdayDays: [],
    birthdayMonths: [],
    requestStatuses: [],
    includedCategories: [],
    excludedCategories: [],
    categoryMatch: 'all',
    includedDepartmentIds: [],
    excludedDepartmentIds: [],
    order: 'name-asc',
  };
  const list = (
    await api.action({
      operation: 'loadCitizenList',
      requestId: randomUUID(),
      args: [query],
    })
  ).result as CitizenListResult;
  assert.equal(list.items[0].photo?.fileReference, saved.result.photo.reference);
  const displayed = list.items[0].photo;
  assert(displayed);
  assert.deepEqual(api.storage.read(new URL(displayed.src))?.content, Buffer.from(png));
  const metadata = await api.database.get<StoredFile>(
    'crmFiles',
    saved.result.photo.reference.slice(11),
  );
  assert(metadata);
  assert.equal(metadata.attached, true);
  assert.equal(metadata.ownerId, executor.id);
  assert.equal(metadata.mimeType, 'image/png');
  assert.equal((await api.state()).requests.length, 0);
});

test('repetição retorna o mesmo avatar sem upload, foto extra ou novo recibo', async () => {
  const api = await setup();
  const input = command(api.citizenId);
  const saved = await api.avatar(input);
  const receipts = (await api.database.find('crmReceipts')).length;
  const journal = (await api.database.find('crmJournal')).length;
  const audit = (await api.database.find('crmSecurityAudit')).length;
  assert.deepEqual(await api.avatar(input), saved);
  assert.equal(api.storage.writes, 1);
  assert.equal((await api.person()).photos.length, 1);
  assert.equal((await api.database.find('crmReceipts')).length, receipts);
  assert.equal((await api.database.find('crmJournal')).length, journal);
  assert.equal((await api.database.find('crmSecurityAudit')).length, audit);
});

test('mesma chave com outros bytes é conflito antes de novo upload', async () => {
  const api = await setup();
  const input = command(api.citizenId);
  const saved = await api.avatar(input);
  await assert.rejects(
    api.avatar({
      ...input,
      photo: { ...input.photo, data: Uint8Array.from([...png.slice(0, -1), 99]) },
    }),
    hasCode('IDEMPOTENCY_CONFLICT'),
  );
  assert.equal(api.storage.writes, 1);
  assert.equal((await api.person()).photos[0].src, saved.result.photo.reference);
});

test('munícipe inexistente é recusado antes de enviar a foto', async () => {
  const api = await setup();
  const before = await api.state();
  const receipts = await api.database.find('crmReceipts');
  await assert.rejects(api.avatar(command('missing-citizen-test')), invalidInput);
  assert.equal(api.storage.writes, 0);
  assert.deepEqual(await api.state(), before);
  assert.deepEqual(await api.database.find('crmReceipts'), receipts);
  assert.deepEqual(await api.database.find('crmFiles'), []);
});

test('documento PDF e imagem de assinatura falsa não viram avatar nem fazem upload', async () => {
  const api = await setup();
  const before = await api.person();
  const photos = [
    { name: 'documento.pdf', data: new TextEncoder().encode('%PDF-1.7 teste') },
    { name: 'imagem-falsa.jpeg', data: new TextEncoder().encode('Texto sem assinatura JPEG') },
  ];
  for (const photo of photos)
    await assert.rejects(api.avatar(command(api.citizenId, { photo })), invalidInput);
  assert.equal(api.storage.writes, 0);
  assert.deepEqual(await api.person(), before);
  assert.deepEqual(await api.database.find('crmFiles'), []);
});

test('avatar exige administrador ativo com leitura, escrita e upload', async () => {
  const api = await setup();
  const input = command(api.citizenId);
  const invalid: readonly MemberAccess[] = [
    { ...member, role: 'member' },
    { ...member, active: false },
    { ...member, permissions: ['records.read', 'records.write'] },
    { ...member, permissions: ['records.read', 'files.upload'] },
    { ...member, permissions: ['records.write', 'files.upload'] },
  ];
  for (const access of invalid) {
    await api.database.atomic(async (transaction) =>
      transaction.put('teamAccess', executor.id, access),
    );
    await assert.rejects(
      api.avatar(input),
      (error: unknown) => error instanceof ApplicationError && error.status === 403,
    );
  }
  assert.equal(api.storage.writes, 0);
  assert.deepEqual((await api.person()).photos, []);
});

test('falha de armazenamento mantém o cadastro e a galeria anteriores', async () => {
  const api = await setup();
  await api.seedPhoto();
  const before = await api.person();
  const receipts = await api.database.find('crmReceipts');
  const version = await api.database.get('crmMeta', 'head');
  api.storage.failNextWrite = true;
  await assert.rejects(api.avatar(command(api.citizenId)));
  assert.deepEqual(await api.person(), before);
  assert.deepEqual(await api.database.find('crmReceipts'), receipts);
  assert.deepEqual(await api.database.get('crmMeta', 'head'), version);
  assert((await api.database.find<StoredFile>('crmFiles')).every(({ value }) => value.attached));
});

test('perder administração durante o upload impede a alteração da pessoa no commit', async () => {
  const api = await setup();
  const before = await api.person();
  const receipts = await api.database.find('crmReceipts');
  api.storage.afterWrite = () =>
    api.database.atomic(async (transaction) =>
      transaction.put('teamAccess', executor.id, { ...member, role: 'member' }),
    );
  await assert.rejects(api.avatar(command(api.citizenId)), hasCode('ADMIN_REQUIRED'));
  assert.deepEqual(await api.person(), before);
  assert.deepEqual(await api.database.find('crmReceipts'), receipts);
  assert((await api.database.find<StoredFile>('crmFiles')).every(({ value }) => !value.attached));
});

test('alterações concorrentes de avatar preservam as duas fotos sem perder a pessoa', async () => {
  const api = await setup();
  const [first, second] = await Promise.all([
    api.avatar(command(api.citizenId)),
    api.avatar(
      command(api.citizenId, {
        photo: { name: 'outra-capa.jpeg', data: jpeg, label: 'Outra capa de teste' },
      }),
    ),
  ]);
  const person = await api.person();
  assert.equal((await api.state()).citizens.length, 1);
  assert.equal(person.photos.length, 2);
  assert.deepEqual(
    new Set(person.photos.map(({ src }) => src)),
    new Set([first.result.photo.reference, second.result.photo.reference]),
  );
  assert.equal(api.storage.writes, 2);
  assert.equal(person.createdByUserId, responsibleId);
  assert((await api.database.find<StoredFile>('crmFiles')).every(({ value }) => value.attached));
});
