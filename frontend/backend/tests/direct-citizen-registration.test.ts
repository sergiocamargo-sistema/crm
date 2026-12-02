import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createCitizenDirect,
  type CreateCitizenDirectInput,
} from '../src/application/direct-citizen-registration';
import { ApplicationError } from '../src/application/error';
import type { MemberAccess } from '../src/application/access';
import type { AuditEntry } from '../src/application/security';
import { WorkspaceRepository } from '../src/application/workspace-repository';
import { MemoryDatabase } from '../src/infrastructure/memory-database';
import type { DatabaseTransaction } from '../src/ports/document-database';
import type { IdentityProvider, VerifiedIdentity } from '../src/ports/identity-provider';

const executor: VerifiedIdentity = {
  id: 'direct-admin-test',
  name: 'Administrador importador de teste',
  email: 'direct-admin@tests.invalid',
  provider: 'google.com',
  emailVerified: true,
};
const responsibleId = 'direct-responsible-test';
const responsible: MemberAccess = {
  name: 'Responsável de teste',
  email: 'responsible@tests.invalid',
  active: true,
  role: 'member',
};
const identity: IdentityProvider = {
  verify: async (token) => {
    if (token !== 'synthetic-admin-token') throw new Error('Token sintético inválido.');
    return executor;
  },
};

const command = (
  name: string,
  extra: Partial<CreateCitizenDirectInput> = {},
): CreateCitizenDirectInput => ({
  requestId: randomUUID(),
  responsibleUserId: responsibleId,
  draft: { name },
  ...extra,
});
const hasCode =
  (code: string) =>
  (error: unknown): boolean =>
    error instanceof ApplicationError && error.code === code;
const conflict = (error: unknown): boolean =>
  error instanceof ApplicationError && error.status === 409;

async function setup(database = new MemoryDatabase()) {
  await database.atomic(async (transaction) => {
    transaction.put<MemberAccess>('teamAccess', executor.id, {
      email: executor.email,
      name: executor.name,
      active: true,
      role: 'admin',
    });
    transaction.put('teamAccess', responsibleId, responsible);
  });
  const create = (input: unknown) =>
    createCitizenDirect({ database, identity }, 'synthetic-admin-token', input);
  const people = async () => (await new WorkspaceRepository(database).load()).state.crm.citizens;
  return { database, create, people };
}

test('resolve o responsável pelo UID, normaliza o cadastro e audita o executor real', async () => {
  const api = await setup();
  const created = await api.create(
    command('  Munícipe   de teste  ', {
      draft: {
        name: '  Munícipe   de teste  ',
        emails: [{ key: 'email-one', address: ' Pessoa@Tests.invalid ', label: ' Pessoal ' }],
      },
    }),
  );
  assert.equal(created.result.kind, 'created');
  if (created.result.kind !== 'created') assert.fail('O cadastro deveria ter sido criado.');
  const [person] = await api.people();
  assert.equal(person.id, created.result.id);
  assert.equal(person.name, 'Munícipe de teste');
  assert.equal(person.emails[0]?.address, 'pessoa@tests.invalid');
  assert.equal(person.responsibleUserId, responsibleId);
  assert.equal(person.createdByUserId, responsibleId);
  assert.equal(person.responsible, responsible.name);
  const audit = await api.database.find<AuditEntry>('crmSecurityAudit');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].value.actorId, executor.id);
  assert.notEqual(audit[0].value.actorId, responsibleId);
  assert.equal(audit[0].value.outcome, 'committed');
  assert.equal((await api.database.find('crmJournal')).length, 1);
});

test('rejeita campos desconhecidos e entradas inválidas sem gravar cadastro ou recibo', async () => {
  const api = await setup();
  const invalid: readonly unknown[] = [
    null,
    [],
    { ...command('Teste'), requestId: 'short' },
    { ...command('Teste'), responsibleUserId: 'teamAccess/other' },
    { ...command('Teste'), draft: { name: 'Teste', responsible: 'Nome escolhido pelo cliente' } },
    { ...command('Teste'), draft: { name: 'Teste', cabinetRating: 6 } },
    { ...command('Teste'), draft: { name: 'Teste', observations: 'x'.repeat(5001) } },
    { ...command('Teste'), createdByUserId: 'impersonated-user' },
  ];
  for (const input of invalid) await assert.rejects(api.create(input), hasCode('INVALID_INPUT'));
  await assert.rejects(
    api.create(
      command('Teste', {
        draft: { name: 'Teste', birthDate: 'data inválida' },
      }),
    ),
    hasCode('INVALID_CITIZEN'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await api.database.find('crmReceipts'), []);
  assert.equal(await api.database.get('crmMeta', 'head'), null);
});

test('não aceita responsável inexistente, convite pendente ou usuário desativado', async () => {
  const api = await setup();
  await api.database.atomic(async (transaction) => {
    transaction.put('crmAccessInvitations', 'pending-invitation-test', {
      ...responsible,
      name: 'Convite de teste',
    });
    transaction.put('teamAccess', 'disabled-responsible-test', { ...responsible, active: false });
  });
  for (const id of [
    'missing-responsible-test',
    'pending-invitation-test',
    'disabled-responsible-test',
  ])
    await assert.rejects(
      api.create(command('Cadastro não permitido', { responsibleUserId: id })),
      hasCode('INVALID_RESPONSIBLE'),
    );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await api.database.find('crmReceipts'), []);
});

test('recusa executor membro, sem escrita ou sem identidade verificada', async () => {
  const api = await setup();
  await api.database.atomic(async (transaction) =>
    transaction.put<MemberAccess>('teamAccess', executor.id, {
      name: executor.name,
      email: executor.email,
      active: true,
      role: 'member',
    }),
  );
  await assert.rejects(api.create(command('Teste de membro')), hasCode('ADMIN_REQUIRED'));
  await api.database.atomic(async (transaction) =>
    transaction.put<MemberAccess>('teamAccess', executor.id, {
      name: executor.name,
      email: executor.email,
      active: true,
      role: 'admin',
      permissions: ['records.read'],
    }),
  );
  await assert.rejects(api.create(command('Teste de escrita')), hasCode('PERMISSION_DENIED'));
  await assert.rejects(
    createCitizenDirect(
      { database: api.database, identity },
      'invalid-token',
      command('Teste de identidade'),
    ),
    hasCode('INVALID_SESSION'),
  );
  assert.deepEqual(await api.people(), []);
});

test('repetição com a mesma chave não duplica cadastro, revisão nem auditoria', async () => {
  const api = await setup();
  const input = command('Pessoa da repetição');
  const first = await api.create(input);
  const repeated = await api.create(input);
  assert.deepEqual(repeated, first);
  assert.equal((await api.people()).length, 1);
  assert.equal((await api.database.find('crmReceipts')).length, 1);
  assert.equal((await api.database.find('crmSecurityAudit')).length, 1);
  assert.equal((await api.database.find('crmJournal')).length, 1);
});

test('replay de cadastro confirmado conserva o recibo mesmo se o responsável foi desativado', async () => {
  const api = await setup();
  const input = command('Pessoa já confirmada');
  const first = await api.create(input);
  await api.database.atomic(async (transaction) =>
    transaction.put('teamAccess', responsibleId, { ...responsible, active: false }),
  );
  assert.deepEqual(await api.create(input), first);
  assert.equal((await api.people()).length, 1);
  assert.equal((await api.database.find('crmReceipts')).length, 1);
  assert.equal((await api.database.find('crmJournal')).length, 1);
  assert.equal((await api.database.find('crmSecurityAudit')).length, 1);
});

test('replay não devolve recibo ao executor cujo acesso foi desativado', async () => {
  const api = await setup();
  const input = command('Pessoa do executor revogado');
  await api.create(input);
  await api.database.atomic(async (transaction) =>
    transaction.put<MemberAccess>('teamAccess', executor.id, {
      email: executor.email,
      name: executor.name,
      active: false,
      role: 'admin',
    }),
  );
  await assert.rejects(api.create(input), hasCode('ACCESS_DENIED'));
  assert.equal((await api.people()).length, 1);
  assert.equal((await api.database.find('crmJournal')).length, 1);
});

test('mesma intenção com outro responsável é conflito e preserva a atribuição original', async () => {
  const api = await setup();
  const otherId = 'another-responsible-test';
  await api.database.atomic(async (transaction) =>
    transaction.put('teamAccess', otherId, {
      ...responsible,
      name: 'Outro responsável',
      email: 'other@tests.invalid',
    }),
  );
  const input = command('Pessoa com autoria fixa', { registrationId: 'fixed-intention-test' });
  const first = await api.create(input);
  assert.equal(first.result.kind, 'created');
  await assert.rejects(api.create({ ...input, responsibleUserId: otherId }), conflict);
  await assert.rejects(
    api.create({ ...input, requestId: randomUUID(), responsibleUserId: otherId }),
    conflict,
  );
  const [person] = await api.people();
  assert.equal(person.responsibleUserId, responsibleId);
  assert.equal(person.createdByUserId, responsibleId);
  assert.equal((await api.people()).length, 1);
});

test('alterar dados com a mesma chave não reaproveita o recibo de outra intenção', async () => {
  const api = await setup();
  const input = command('Pessoa original');
  await api.create(input);
  await assert.rejects(
    api.create({ ...input, draft: { name: 'Pessoa alterada' } }),
    ApplicationError,
  );
  assert.deepEqual(
    (await api.people()).map((person) => person.name),
    ['Pessoa original'],
  );
  assert.equal((await api.database.find('crmReceipts')).length, 1);
});

test('duplicidade retorna revisão persistida; confirmação conserva ator real e intenção interna', async () => {
  const api = await setup();
  const original = await api.create(command('Nome compartilhado'));
  assert.equal(original.result.kind, 'created');
  const input = command('Nome compartilhado', { registrationId: 'duplicate-review-intention' });
  const review = await api.create(input);
  assert.equal(review.result.kind, 'review');
  if (review.result.kind !== 'review') assert.fail('Deveria solicitar revisão.');
  assert.equal((await api.people()).length, 1);
  assert.equal(review.result.candidates.length, 1);
  assert.deepEqual(await api.create(input), review);
  const confirmed = await api.create({
    ...input,
    requestId: randomUUID(),
    review: { token: review.result.token, reason: 'Pessoas distintas confirmadas pela equipe.' },
  });
  assert.equal(confirmed.result.kind, 'created');
  if (confirmed.result.kind !== 'created')
    assert.fail('A confirmação deveria cadastrar a pessoa distinta.');
  const confirmedId = confirmed.result.id;
  const people = await api.people();
  assert.equal(people.length, 2);
  const person = people.find((candidate) => candidate.id === confirmedId);
  assert.equal(person?.createdByUserId, responsibleId);
  assert.equal(person?.creationReview?.author, executor.name);
  assert.deepEqual(
    person?.creationReview?.candidateIds,
    review.result.candidates.map((candidate) => candidate.id),
  );
  const audit = await api.database.find<AuditEntry>('crmSecurityAudit');
  assert(audit.every(({ value }) => value.actorId === executor.id));
});

/** Simula uma mudança externa concluída depois da consulta e antes do commit de negócio. */
class BeforeCommitDatabase extends MemoryDatabase {
  beforeNextCommit: (() => Promise<void>) | undefined;
  waitForResponsibleRead = true;
  responsibleCollection = 'teamAccess';
  responsibleReadId = responsibleId;
  private responsibleWasRead = false;

  override async get<T>(collection: string, id: string): Promise<T | null> {
    const value = await super.get<T>(collection, id);
    if (collection === this.responsibleCollection && id === this.responsibleReadId)
      this.responsibleWasRead = true;
    return value;
  }

  override async atomic<T>(action: (transaction: DatabaseTransaction) => Promise<T>): Promise<T> {
    // A consulta transacional do recibo ocorre antes de resolver o responsável.
    if (this.beforeNextCommit && (this.responsibleWasRead || !this.waitForResponsibleRead)) {
      const before = this.beforeNextCommit;
      this.beforeNextCommit = undefined;
      this.responsibleWasRead = false;
      await before();
    }
    return super.atomic(action);
  }
}

test('replay revalida o executor dentro da transação do recibo', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setup(database);
  const input = command('Pessoa do recibo protegido');
  await api.create(input);
  database.waitForResponsibleRead = false;
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) =>
      transaction.put<MemberAccess>('teamAccess', executor.id, {
        email: executor.email,
        name: executor.name,
        active: false,
        role: 'admin',
      }),
    );
  await assert.rejects(api.create(input), hasCode('ACCESS_DENIED'));
  assert.equal((await api.people()).length, 1);
  assert.equal((await database.find('crmReceipts')).length, 1);
  assert.equal((await database.find('crmJournal')).length, 1);
});

test('revogar o responsável entre consulta e commit impede qualquer cadastro parcial', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setup(database);
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) =>
      transaction.put('teamAccess', responsibleId, { ...responsible, active: false }),
    );
  await assert.rejects(
    api.create(command('Pessoa que não pode ser criada')),
    hasCode('INVALID_RESPONSIBLE'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await database.find('crmReceipts'), []);
  assert.deepEqual(await database.find('crmSecurityAudit'), []);
  assert.equal(await database.get('crmMeta', 'head'), null);
});

test('retirar administração do executor antes do commit impede o cadastro', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setup(database);
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) =>
      transaction.put<MemberAccess>('teamAccess', executor.id, {
        email: executor.email,
        name: executor.name,
        active: true,
        role: 'member',
      }),
    );
  await assert.rejects(
    api.create(command('Pessoa sem autorização de administração')),
    hasCode('ADMIN_REQUIRED'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await database.find('crmReceipts'), []);
});

test('renomear o responsável durante o commit resolve o nome atual sem alterar o UID', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setup(database);
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) =>
      transaction.put('teamAccess', responsibleId, {
        ...responsible,
        name: 'Nome atualizado no banco',
      }),
    );
  const created = await api.create(command('Pessoa com nome responsável atualizado'));
  assert.equal(created.result.kind, 'created');
  const [person] = await api.people();
  assert.equal(person.responsible, 'Nome atualizado no banco');
  assert.equal(person.responsibleUserId, responsibleId);
  assert.equal((await database.find('crmReceipts')).length, 1);
});

test('duas instâncias criando pessoas diferentes conservam ambas as gravações', async () => {
  const api = await setup();
  const results = await Promise.all([
    api.create(command('Primeira pessoa concorrente')),
    api.create(command('Segunda pessoa concorrente')),
  ]);
  assert(results.every(({ result }) => result.kind === 'created'));
  assert.deepEqual((await api.people()).map((person) => person.name).sort(), [
    'Primeira pessoa concorrente',
    'Segunda pessoa concorrente',
  ]);
  assert.equal((await api.database.find('crmReceipts')).length, 2);
  assert.equal((await api.database.find('crmJournal')).length, 2);
});

test('criações simultâneas com o mesmo nome criam uma pessoa e pedem revisão da outra', async () => {
  const api = await setup();
  const results = await Promise.all([
    api.create(command('Pessoa coincidente na concorrência')),
    api.create(command('Pessoa coincidente na concorrência')),
  ]);
  assert.deepEqual(results.map(({ result }) => result.kind).sort(), ['created', 'review']);
  assert.equal((await api.people()).length, 1);
  assert.equal((await api.database.find('crmReceipts')).length, 2);
  assert.equal((await api.database.find('crmJournal')).length, 2);
});

const pendingAccessId = 'pending-origin-access-test';
const pendingAccess: MemberAccess = {
  ...responsible,
  name: 'Criadora sem primeiro login',
  email: 'pending-origin@tests.invalid',
};
const pendingCommand = (name: string): CreateCitizenDirectInput => ({
  requestId: randomUUID(),
  responsibleAccessId: pendingAccessId,
  draft: { name },
});

async function setupPending(database = new MemoryDatabase()) {
  const api = await setup(database);
  await database.atomic(async (transaction) =>
    transaction.put('crmAccessInvitations', pendingAccessId, pendingAccess),
  );
  return api;
}

test('atribui o pré-cadastro por ID real sem login, UID fictício ou reivindicação do convite', async () => {
  const api = await setupPending();
  const beforeInvitation = await api.database.get('crmAccessInvitations', pendingAccessId);
  const beforeTeam = await api.database.find('teamAccess');
  const result = await api.create(pendingCommand('Pessoa de origem pré-cadastrada'));
  assert.equal(result.result.kind, 'created');
  const [person] = await api.people();
  assert.equal(person.responsible, pendingAccess.name);
  assert.equal(person.responsibleAccessId, pendingAccessId);
  assert.equal(person.createdByAccessId, pendingAccessId);
  assert.equal(Object.hasOwn(person, 'responsibleUserId'), false);
  assert.equal(Object.hasOwn(person, 'createdByUserId'), false);
  assert.deepEqual(
    await api.database.get('crmAccessInvitations', pendingAccessId),
    beforeInvitation,
  );
  assert.deepEqual(await api.database.find('teamAccess'), beforeTeam);
  assert.equal(await api.database.get('crmAccessMeta', 'head'), null);
  const audit = await api.database.find<AuditEntry>('crmSecurityAudit');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].value.actorId, executor.id);
  assert.notEqual(audit[0].value.actorId, pendingAccessId);
});

test('ID de acesso vinculado preserva os UIDs reais e o pré-cadastro continua inválido como UID', async () => {
  const api = await setupPending();
  await assert.rejects(
    api.create(command('Não aceitar convite como UID', { responsibleUserId: pendingAccessId })),
    hasCode('INVALID_RESPONSIBLE'),
  );
  await api.create({
    requestId: randomUUID(),
    responsibleAccessId: responsibleId,
    draft: { name: 'Pessoa de origem vinculada' },
  });
  const [person] = await api.people();
  assert.equal(person.responsibleAccessId, responsibleId);
  assert.equal(person.createdByAccessId, responsibleId);
  assert.equal(person.responsibleUserId, responsibleId);
  assert.equal(person.createdByUserId, responsibleId);
});

test('exige somente um identificador de origem e valida IDs de acesso antes de gravar', async () => {
  const api = await setupPending();
  const invalid: readonly unknown[] = [
    { ...command('Origem dupla'), responsibleAccessId: pendingAccessId },
    { requestId: randomUUID(), draft: { name: 'Sem origem' } },
    { ...pendingCommand('ID inválido'), responsibleAccessId: 'crmAccessInvitations/other' },
    { ...pendingCommand('Campo indefinido'), responsibleUserId: undefined },
  ];
  for (const input of invalid)
    await assert.rejects(api.create(input), hasCode('INVALID_INPUT'));
  await assert.rejects(
    api.create({ ...pendingCommand('Origem inexistente'), responsibleAccessId: 'missing-access' }),
    hasCode('INVALID_RESPONSIBLE'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await api.database.find('crmReceipts'), []);
});

test('acesso de origem ambíguo ou pendente inválido não cadastra nem provisiona permissões', async () => {
  const api = await setupPending();
  const invalidRecords = [
    { ...pendingAccess, active: false },
    { ...pendingAccess, role: 'invalid-role' },
    { ...pendingAccess, email: 'invalid-email' },
    { ...pendingAccess, permissions: ['unknown.permission'] },
  ];
  for (const record of invalidRecords) {
    await api.database.atomic(async (transaction) =>
      transaction.put('crmAccessInvitations', pendingAccessId, record),
    );
    await assert.rejects(
      api.create(pendingCommand('Pessoa que exige origem válida')),
      hasCode('INVALID_RESPONSIBLE'),
    );
  }
  await api.database.atomic(async (transaction) => {
    transaction.put('crmAccessInvitations', pendingAccessId, pendingAccess);
    transaction.put('teamAccess', pendingAccessId, pendingAccess);
  });
  await assert.rejects(
    api.create(pendingCommand('Pessoa de origem ambígua')),
    hasCode('INVALID_RESPONSIBLE'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await api.database.find('crmReceipts'), []);
  assert.deepEqual(await api.database.find('crmSecurityAudit'), []);
});

test('revogar pré-cadastro entre leitura e commit impede qualquer gravação parcial', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setupPending(database);
  database.responsibleCollection = 'crmAccessInvitations';
  database.responsibleReadId = pendingAccessId;
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) =>
      transaction.put('crmAccessInvitations', pendingAccessId, { ...pendingAccess, active: false }),
    );
  await assert.rejects(
    api.create(pendingCommand('Pessoa cuja criadora foi desativada')),
    hasCode('INVALID_RESPONSIBLE'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await database.find('crmReceipts'), []);
  assert.deepEqual(await database.find('crmJournal'), []);
  assert.deepEqual(await database.find('crmSecurityAudit'), []);
  assert.equal(await database.get('teamAccess', pendingAccessId), null);
});

test('recibo de origem pendente conserva o sucesso sem reivindicar o convite desativado depois', async () => {
  const api = await setupPending();
  const input = pendingCommand('Pessoa com origem pendente já confirmada');
  const first = await api.create(input);
  await api.database.atomic(async (transaction) =>
    transaction.put('crmAccessInvitations', pendingAccessId, { ...pendingAccess, active: false }),
  );
  assert.deepEqual(await api.create(input), first);
  assert.equal((await api.people()).length, 1);
  assert.equal((await api.database.find('crmReceipts')).length, 1);
  assert.equal((await api.database.find('crmJournal')).length, 1);
  assert.equal(await api.database.get('teamAccess', pendingAccessId), null);
});

test('mesma intenção não troca o ID nem o tipo de vínculo da autoria já gravada', async () => {
  const api = await setupPending();
  const input = {
    ...pendingCommand('Pessoa com autoria de origem fixa'),
    registrationId: 'fixed-pending-origin-intention',
  };
  await api.create(input);
  await assert.rejects(
    api.create({ ...input, requestId: randomUUID(), responsibleAccessId: responsibleId }),
    hasCode('ATTRIBUTION_CONFLICT'),
  );
  await api.database.atomic(async (transaction) => {
    transaction.remove('crmAccessInvitations', pendingAccessId);
    transaction.put('teamAccess', pendingAccessId, pendingAccess);
  });
  await assert.rejects(
    api.create({ ...input, requestId: randomUUID() }),
    hasCode('ATTRIBUTION_CONFLICT'),
  );
  const [person] = await api.people();
  assert.equal(person.createdByAccessId, pendingAccessId);
  assert.equal(Object.hasOwn(person, 'createdByUserId'), false);
  assert.equal((await api.database.find('crmJournal')).length, 1);
});

test('mudança do tipo de vínculo entre leitura e commit não atribui um UID durante o cadastro', async () => {
  const database = new BeforeCommitDatabase();
  const api = await setupPending(database);
  database.responsibleCollection = 'crmAccessInvitations';
  database.responsibleReadId = pendingAccessId;
  database.beforeNextCommit = () =>
    database.atomic(async (transaction) => {
      transaction.remove('crmAccessInvitations', pendingAccessId);
      transaction.put('teamAccess', pendingAccessId, pendingAccess);
    });
  await assert.rejects(
    api.create(pendingCommand('Pessoa com origem alterada concorrentemente')),
    hasCode('ATTRIBUTION_CONFLICT'),
  );
  assert.deepEqual(await api.people(), []);
  assert.deepEqual(await database.find('crmReceipts'), []);
  assert.deepEqual(await database.find('crmSecurityAudit'), []);
});
