import test, { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { GoogleAuth } from 'google-auth-library';
import { GoogleIamIdentity } from '../src/infrastructure/google-iam-identity';
import { AccessService } from '../src/application/access';
import { auditEntry } from '../src/application/security';
import { MemoryDatabase } from '../src/infrastructure/memory-database';

const app = initializeApp({ projectId: 'iam-identity-unit-tests' });
after(() => deleteApp(app));

const principal = {
  id: 'google-subject-test',
  email: 'ADMIN@TESTS.INVALID',
  name: 'Conta Google de teste',
  verified_email: true,
};
const account = {
  uid: 'existing-firebase-uid-test',
  email: 'admin@tests.invalid',
  emailVerified: true,
  disabled: false,
  displayName: 'Administrador existente de teste',
  providerData: [{ providerId: 'google.com', uid: principal.id }],
} as UserRecord;

const withAccount = (changes: Partial<UserRecord>): UserRecord =>
  ({ ...account, ...changes }) as UserRecord;

function setup(
  context: TestContext,
  googlePrincipal: unknown = principal,
  firebaseAccount: UserRecord = account,
) {
  const accessToken = context.mock.method(
    GoogleAuth.prototype,
    'getAccessToken',
    async () => 'synthetic-google-access-token',
  );
  const requests = context.mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify(googlePrincipal), { status: 200 }),
  );
  const lookup = context.mock.method(getAuth(app), 'getUserByEmail', async (email: string) => {
    assert.equal(email, 'admin@tests.invalid');
    return firebaseAccount;
  });
  return { identity: new GoogleIamIdentity(), accessToken, requests, lookup };
}

test('ADC comprova o principal Google e resolve seu UID existente sem sessão Firebase', async (t) => {
  const api = setup(t);
  const verified = await api.identity.verify('');
  assert.equal(verified.id, account.uid);
  assert.equal(verified.email, account.email);
  assert.equal(verified.name, account.displayName);
  assert.equal(verified.provider, 'google.com');
  assert.equal(verified.emailVerified, true);
  assert.equal(verified.authenticationMethod, 'google-iam');
  assert.equal(Object.hasOwn(verified, 'authenticatedAt'), false);
  assert.equal(api.accessToken.mock.calls.length, 1);
  assert.equal(api.requests.mock.calls.length, 1);
  assert.equal(api.lookup.mock.calls.length, 1);
});

test('texto do chamador não escolhe UID ou e-mail do executor', async (t) => {
  const api = setup(t);
  const verified = await api.identity.verify('outro-uid:outra-conta@tests.invalid');
  assert.equal(verified.id, account.uid);
  assert.equal(verified.email, account.email);
  assert.equal(api.lookup.mock.calls[0].arguments[0], account.email);
});

test('principal não verificado é recusado antes de consultar usuário do CRM', async (t) => {
  const api = setup(t, { ...principal, verified_email: false });
  await assert.rejects(api.identity.verify(''), { code: 'IAM_IDENTITY_UNAVAILABLE' });
  assert.equal(api.lookup.mock.calls.length, 0);
});

test('mesmo e-mail com outro subject Google não corresponde ao vínculo existente', async (t) => {
  const api = setup(
    t,
    principal,
    withAccount({
      providerData: [
        {
          ...account.providerData[0],
          uid: 'outro-google-subject-test',
          toJSON: () => ({ providerId: 'google.com', uid: 'outro-google-subject-test' }),
        },
      ],
    }),
  );
  await assert.rejects(api.identity.verify(''), { code: 'IAM_IDENTITY_UNAVAILABLE' });
});

test('conta desativada ou sem Google verificado não vira identidade IAM do CRM', async (t) => {
  const api = setup(t, principal, withAccount({ disabled: true }));
  await assert.rejects(api.identity.verify(''), { code: 'IAM_IDENTITY_UNAVAILABLE' });
  api.lookup.mock.mockImplementation(async () => withAccount({ emailVerified: false }));
  await assert.rejects(api.identity.verify(''), { code: 'IAM_IDENTITY_UNAVAILABLE' });
  api.lookup.mock.mockImplementation(async () => withAccount({ providerData: [] }));
  await assert.rejects(api.identity.verify(''), { code: 'IAM_IDENTITY_UNAVAILABLE' });
});

test('falta de credencial ADC não é substituída por token informado ao método', async (t) => {
  const api = setup(t);
  api.accessToken.mock.mockImplementation(async () => null);
  await assert.rejects(api.identity.verify('synthetic-google-access-token'), {
    code: 'IAM_IDENTITY_UNAVAILABLE',
  });
  assert.equal(api.requests.mock.calls.length, 0);
  assert.equal(api.lookup.mock.calls.length, 0);
});

test('ambiente Functions não pode usar o adaptador IAM administrativo', async (t) => {
  const api = setup(t);
  const previous = process.env['FUNCTION_TARGET'];
  process.env['FUNCTION_TARGET'] = 'test-function';
  try {
    await assert.rejects(api.identity.verify(''), { code: 'IAM_CLI_ONLY' });
    assert.equal(api.accessToken.mock.calls.length, 0);
    assert.equal(api.requests.mock.calls.length, 0);
  } finally {
    if (previous === undefined) delete process.env['FUNCTION_TARGET'];
    else process.env['FUNCTION_TARGET'] = previous;
  }
});

test('identidade IAM não concede vínculo de equipe e sua origem fica na auditoria', async (t) => {
  const api = setup(t);
  const database = new MemoryDatabase();
  const service = new AccessService(api.identity, database);
  await assert.rejects(service.authorize(''), { code: 'ACCESS_DENIED' });
  assert.deepEqual(await database.find('teamAccess'), []);
  await database.atomic(async (transaction) =>
    transaction.put('teamAccess', account.uid, {
      active: true,
      role: 'admin',
      name: account.displayName,
      email: account.email,
    }),
  );
  const context = await service.authorize('');
  const audit = auditEntry(context, 'createCitizen', 'committed');
  assert.equal(audit.actorId, account.uid);
  assert.equal(audit.authenticationMethod, 'google-iam');
  assert.equal(Object.hasOwn(audit, 'email'), false);
});
