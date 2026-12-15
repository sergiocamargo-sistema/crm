import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';

/** Credencial apenas do processo administrativo local; não é ligada à API. */
export function firebaseCliAuth(): GoogleAuth | undefined {
  const directory = process.env['FIREBASE_TOOLS_DIR'];
  const email = process.env['FIREBASE_ACCOUNT'];
  if (!directory || !email) return undefined;
  const require = createRequire(resolve(directory, 'package.json'));
  const auth = require(resolve(directory, 'lib/auth.js')) as {
    findAccountByEmail(email: string): { tokens: { refresh_token?: string } } | undefined;
  };
  const api = require(resolve(directory, 'lib/api.js')) as {
    clientId(): string;
    clientSecret(): string;
  };
  const refresh = auth.findAccountByEmail(email)?.tokens.refresh_token;
  if (!refresh) throw new Error('A conta escolhida não está autenticada no Firebase CLI.');
  const client = new OAuth2Client({ clientId: api.clientId(), clientSecret: api.clientSecret() });
  client.setCredentials({ refresh_token: refresh });
  return new GoogleAuth({
    authClient: client,
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  });
}
