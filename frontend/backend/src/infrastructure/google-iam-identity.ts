import { GoogleAuth } from 'google-auth-library';
import { getAuth } from 'firebase-admin/auth';
import { ApplicationError } from '../application/error';
import type { IdentityProvider, VerifiedIdentity } from '../ports/identity-provider';

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Somente CLI: resolve a conta Google real das ADC e seu vínculo Auth existente.
 * Não faz login Firebase, não cria contas e não aceita UID/e-mail informado pelo chamador.
 * A aplicação HTTP continua usando exclusivamente FirebaseIdentity.
 */
export class GoogleIamIdentity implements IdentityProvider {
  private readonly google = new GoogleAuth({
    scopes: [
      'https://www.googleapis.com/auth/cloud-platform',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ],
  });

  async verify(_token: string): Promise<VerifiedIdentity> {
    if (process.env['K_SERVICE'] || process.env['FUNCTION_TARGET'])
      throw new ApplicationError(
        403,
        'IAM_CLI_ONLY',
        'A identidade IAM é exclusiva dos comandos administrativos locais.',
      );
    try {
      const token = await this.google.getAccessToken();
      if (!token) throw new Error('ADC sem access token.');
      const response = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Identidade Google não confirmada.');
      }
      const principal: unknown = await response.json();
      if (
        !object(principal) ||
        typeof principal['id'] !== 'string' ||
        !principal['id'] ||
        typeof principal['email'] !== 'string' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(principal['email'].trim()) ||
        principal['verified_email'] !== true
      )
        throw new Error('Principal Google inválido.');
      const email = principal['email'].trim().toLowerCase();
      const account = await getAuth().getUserByEmail(email);
      if (
        account.disabled ||
        !account.emailVerified ||
        account.email?.trim().toLowerCase() !== email ||
        !account.providerData.some(
          (provider) => provider.providerId === 'google.com' && provider.uid === principal['id'],
        )
      )
        throw new Error('Vínculo Google existente não confirmado.');
      return {
        id: account.uid,
        email,
        name:
          account.displayName ||
          (typeof principal['name'] === 'string' ? principal['name'] : email),
        provider: 'google.com',
        emailVerified: true,
        authenticationMethod: 'google-iam',
      };
    } catch {
      throw new ApplicationError(
        401,
        'IAM_IDENTITY_UNAVAILABLE',
        'Use credenciais ADC de uma conta Google administrativa já vinculada ao CRM.',
      );
    }
  }
}
