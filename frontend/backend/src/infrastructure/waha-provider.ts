import type { MessagingProvider, ProviderContact } from '../ports/messaging-provider';
import type { MessagingConnectionState } from '../../../src/app/domain/contracts/messaging';
import { ApplicationError } from '../application/error';

interface WahaContact {
  id?: string;
  number?: string;
  name?: string;
  pushname?: string;
  isMe?: boolean;
  isGroup?: boolean;
}

/** A versão do WAHA e seu motor são fixados na infraestrutura, fora dos casos de uso. */
export class WahaProvider implements MessagingProvider {
  constructor(
    private readonly url: string,
    private readonly apiKey: () => Promise<string>,
    private readonly session: string,
  ) {}

  private async request(path: string, method = 'GET', body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.url.replace(/\/$/u, '')}${path}`, {
        method,
        headers: {
          'X-Api-Key': await this.apiKey(),
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(25_000),
        redirect: 'error',
      });
    } catch {
      throw new ApplicationError(
        503,
        'CHANNEL_UNAVAILABLE',
        'Não foi possível acessar o serviço de mensagens.',
      );
    }
    if (!response.ok)
      throw new ApplicationError(
        response.status === 404 ? 404 : 503,
        'CHANNEL_UNAVAILABLE',
        'O serviço de mensagens não concluiu a operação.',
      );
    if (response.status === 204) return null;
    const text = await response.text();
    if (Buffer.byteLength(text) > 2_000_000)
      throw new ApplicationError(
        502,
        'CHANNEL_RESPONSE_TOO_LARGE',
        'A resposta do canal excedeu o limite.',
      );
    return text ? (JSON.parse(text) as unknown) : null;
  }

  async connection(): Promise<{ state: MessagingConnectionState; qr: string | null }> {
    let data: { status?: string };
    try {
      data = (await this.request(
        `/api/sessions/${encodeURIComponent(this.session)}`,
      )) as typeof data;
    } catch (error) {
      if (error instanceof ApplicationError && error.status === 404)
        return { state: 'stopped', qr: null };
      throw error;
    }
    const states: Record<string, MessagingConnectionState> = {
      WORKING: 'connected',
      SCAN_QR_CODE: 'qr',
      STARTING: 'connecting',
      STOPPED: 'stopped',
      FAILED: 'failed',
    };
    const state = states[data.status ?? ''] ?? 'connecting';
    if (state !== 'qr') return { state, qr: null };
    const qr = (await this.request(`/api/${encodeURIComponent(this.session)}/auth/qr`)) as {
      mimetype?: string;
      data?: string;
    };
    return {
      state,
      qr:
        qr.mimetype === 'image/png' &&
        typeof qr.data === 'string' &&
        /^[A-Za-z0-9+/=]+$/u.test(qr.data)
          ? `data:image/png;base64,${qr.data}`
          : null,
    };
  }

  async connect(): Promise<void> {
    const current = await this.connection();
    if (current.state === 'connected' || current.state === 'qr' || current.state === 'connecting')
      return;
    try {
      await this.request(`/api/sessions/${encodeURIComponent(this.session)}/start`, 'POST');
    } catch (error) {
      if (!(error instanceof ApplicationError) || error.status !== 404) throw error;
      await this.request('/api/sessions', 'POST', {
        name: this.session,
        start: true,
        config: { noweb: { store: { enabled: true, fullSync: false } } },
      });
    }
  }

  async disconnect(): Promise<void> {
    await this.request(`/api/sessions/${encodeURIComponent(this.session)}/stop`, 'POST');
  }

  async contacts(
    cursor: string | null,
  ): Promise<{ items: readonly ProviderContact[]; next: string | null }> {
    const offset = Number(cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new ApplicationError(400, 'INVALID_CURSOR', 'Reinicie a sincronização.');
    const data = await this.request(
      `/api/contacts/all?session=${encodeURIComponent(this.session)}&limit=100&offset=${offset}&sortBy=id&sortOrder=asc`,
    );
    if (!Array.isArray(data) || data.length > 100)
      throw new ApplicationError(
        502,
        'INVALID_CHANNEL_RESPONSE',
        'O canal não respeitou a paginação de contatos.',
      );
    const items = (data as WahaContact[])
      .filter(
        (item) =>
          typeof item.id === 'string' &&
          !item.isMe &&
          !item.isGroup &&
          /@(c\.us|s\.whatsapp\.net|lid)$/u.test(item.id),
      )
      .map((item) => ({
        address: item.id!,
        name: (typeof item.name === 'string' ? item.name : (item.pushname ?? ''))
          .trim()
          .slice(0, 120),
        phone: /@lid$/u.test(item.id!)
          ? ''
          : (item.id!.split('@')[0].match(/^\d{10,15}$/u)?.[0] ?? ''),
      }));
    return { items, next: data.length === 100 ? String(offset + 100) : null };
  }
}
