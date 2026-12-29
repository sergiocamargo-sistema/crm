import type { DocumentDatabase } from '../ports/document-database';
import { BrowserProvider } from '../infrastructure/browser-provider';
import { GoogleAuth } from 'google-auth-library';
import type { MessagingProvider } from '../ports/messaging-provider';
import { WahaProvider } from '../infrastructure/waha-provider';

/** A configuração de provedor é exclusivamente do servidor. */
export function createMessagingProvider(database: DocumentDatabase): MessagingProvider | null {
  const url = process.env['CRM_MESSAGING_URL'];
  const secret = process.env['CRM_MESSAGING_KEY_SECRET'];
  if (!url || !secret) return new BrowserProvider(database);
  if (
    new URL(url).protocol !== 'https:' ||
    !/^projects\/[\w-]+\/secrets\/[\w-]+\/versions\/(latest|\d+)$/u.test(secret)
  )
    throw new Error('Configuração do canal inválida.');
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  let cached: { key: string; until: number } | null = null;
  const key = async (): Promise<string> => {
    if (cached && cached.until > Date.now()) return cached.key;
    const client = await auth.getClient();
    const result = await client.request<{ payload: { data: string } }>({
      url: `https://secretmanager.googleapis.com/v1/${secret}:access`,
    });
    const value = Buffer.from(result.data.payload.data, 'base64').toString('utf8').trim();
    if (!value) throw new Error('Credencial do canal indisponível.');
    cached = { key: value, until: Date.now() + 300_000 };
    return value;
  };
  return new WahaProvider(url, key, process.env['CRM_MESSAGING_SESSION'] ?? 'gabinete');
}
