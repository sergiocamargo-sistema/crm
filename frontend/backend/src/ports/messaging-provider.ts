import type { MessagingConnectionState } from '../../../src/app/domain/contracts/messaging';

export interface ProviderContact {
  readonly address: string;
  readonly name: string;
  readonly phone: string;
}
/** Identidades e cursores externos ficam restritos ao backend. */
export interface MessagingProvider {
  connection(): Promise<{ state: MessagingConnectionState; qr: string | null }>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  contacts(cursor: string | null): Promise<{
    items: readonly ProviderContact[];
    next: string | null;
  }>;
}
