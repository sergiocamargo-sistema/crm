import { randomUUID } from 'node:crypto';
import type { MessagingProvider } from '../ports/messaging-provider';
import type { DocumentDatabase } from '../ports/document-database';
import { BrowserChannel } from '../application/browser-channel';
import {
  browserCollections as c,
  deviceIsOnline,
  type BrowserTask,
} from '../application/browser-messaging-records';
import type { BrowserCommandResult } from '../../../src/app/domain/contracts/browser-messaging';
import { ApplicationError } from '../application/error';

export class BrowserProvider implements MessagingProvider {
  constructor(private readonly database: DocumentDatabase) {}
  async connection() {
    const status = await new BrowserChannel(this.database).status();
    const enabled = await this.database.get<{ value: boolean }>(c.meta, 'browserEnabled');
    return { state: enabled?.value === false ? ('stopped' as const) : status.state, qr: null };
  }
  async connect(): Promise<void> {
    await this.database.atomic(async (transaction) =>
      transaction.put(c.meta, 'browserEnabled', { value: true }),
    );
  }
  async disconnect(): Promise<void> {
    await this.database.atomic(async (transaction) =>
      transaction.put(c.meta, 'browserEnabled', { value: false }),
    );
  }
  async contacts(cursor: string | null) {
    const device = await new BrowserChannel(this.database).active();
    if (!deviceIsOnline(device) || device!.state !== 'connected')
      throw new ApplicationError(
        409,
        'COMPUTER_OFFLINE',
        'Abra o WhatsApp Web no computador vinculado e aguarde a conexão.',
      );
    const id = randomUUID();
    const task: BrowserTask = {
      id,
      kind: 'contacts',
      state: 'queued',
      cursor,
      deviceId: device!.id,
      account: device!.account!,
      context: device!.context,
      citizenId: null,
      phone: '',
      name: '',
      text: '',
      campaignId: null,
      token: null,
      leaseUntil: null,
      externalId: null,
      reason: '',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 65_000).toISOString(),
    };
    await this.database.atomic(async (transaction) => transaction.put(c.commands, id, task));
    const until = Date.now() + 45_000;
    while (Date.now() < until) {
      const response = await this.database.get<{
        result?: Extract<BrowserCommandResult, { kind: 'contacts' }>;
        error?: string;
      }>(c.results, id);
      if (response?.error) throw new ApplicationError(409, 'BROWSER_SYNC_FAILED', response.error);
      if (response?.result) return { items: response.result.items, next: response.result.next };
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    throw new ApplicationError(
      409,
      'COMPUTER_NOT_RESPONDING',
      'O computador não respondeu. Confira se o WhatsApp Web está aberto e retome a sincronização.',
    );
  }
}
