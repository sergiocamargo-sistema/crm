import type { MessagingConnectionState } from './messaging';

export interface BrowserDeviceStatus {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
  readonly lastSeen: string | null;
  readonly account: string | null;
}
export interface BrowserDeviceCredentials {
  readonly id: string;
  readonly secret: string;
}
export interface BrowserDeviceRegistration extends BrowserDeviceCredentials {
  readonly expiresAt: string;
}
export interface BrowserContact {
  readonly address: string;
  readonly phone: string;
  readonly name: string;
}
export interface BrowserMessage {
  readonly internalNote?: boolean;
  readonly author?: string;
  readonly id: string;
  readonly phone: string;
  readonly name: string;
  readonly text: string;
  readonly outgoing: boolean;
  readonly occurredAt: string;
}
export interface BrowserHeartbeat {
  readonly pendingMessages: boolean;
  readonly state: MessagingConnectionState;
  readonly account: string | null;
  readonly messages: readonly BrowserMessage[];
}
export type BrowserCommand =
  | {
      readonly id: string;
      readonly token: string;
      readonly kind: 'contacts';
      readonly cursor: string | null;
    }
  | {
      readonly id: string;
      readonly token: string;
      readonly kind: 'send';
      readonly phone: string;
      readonly text: string;
    };
export type BrowserCommandResult =
  | {
      readonly kind: 'contacts';
      readonly items: readonly BrowserContact[];
      readonly next: string | null;
    }
  | { readonly kind: 'sent'; readonly externalId: string; readonly occurredAt: string }
  | { readonly kind: 'failed'; readonly message: string };
export type BrowserInvocation =
  | { readonly operation: 'poll'; readonly heartbeat: BrowserHeartbeat }
  | { readonly operation: 'prepare'; readonly id: string; readonly token: string }
  | {
      readonly operation: 'complete';
      readonly id: string;
      readonly token: string;
      readonly result: BrowserCommandResult;
    };
export interface CommunicationChoice {
  readonly citizenId: string;
  readonly phone: string;
  readonly allowed: boolean;
  readonly evidence: string;
}
export interface CommunicationPreference {
  readonly citizenId: string;
  readonly phone: string;
  readonly name: string;
  readonly allowed: boolean;
  readonly evidence: string;
  readonly updatedAt: string;
}
export interface CommunicationCampaignDraft {
  readonly title: string;
  readonly text: string;
  /** null seleciona todos os destinos com autorização registrada. */
  readonly citizenIds: readonly string[] | null;
}
export interface CommunicationCampaign {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly state: 'creating' | 'running' | 'paused' | 'cancelled' | 'completed';
  readonly total: number;
  readonly excluded: number;
  readonly error: string | null;
  readonly counts: Readonly<Record<CommunicationDelivery['state'], number>>;
  readonly createdAt: string;
}
export interface CommunicationDelivery {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  readonly text: string;
  readonly state:
    'queued' | 'leased' | 'dispatching' | 'sent' | 'uncertain' | 'suppressed' | 'cancelled';
  readonly reason: string;
  readonly campaignId: string | null;
}
export interface BrowserConversation {
  readonly id: string;
  readonly phone: string;
  readonly name: string;
  readonly preview: string;
  readonly updatedAt: string;
  readonly citizenId: string | null;
}
export interface BrowserMessagePage {
  readonly items: readonly BrowserMessage[];
  readonly next: string | null;
}
export interface BrowserMessagingOperations {
  registerMessagingBrowser(
    name: string,
    credentials: BrowserDeviceCredentials,
  ): Promise<BrowserDeviceRegistration>;
  revokeMessagingBrowser(): Promise<void>;
  loadCommunicationPreferences(
    after: string | null,
  ): Promise<{ readonly items: readonly CommunicationPreference[]; readonly next: string | null }>;
  saveCommunicationChoice(choice: CommunicationChoice): Promise<void>;
  createCommunicationCampaign(draft: CommunicationCampaignDraft): Promise<CommunicationCampaign>;
  loadCommunicationCampaigns(): Promise<readonly CommunicationCampaign[]>;
  loadCommunicationDeliveries(
    campaignId: string | null,
    after: string | null,
  ): Promise<{ readonly items: readonly CommunicationDelivery[]; readonly next: string | null }>;
  controlCommunicationCampaign(id: string, action: 'pause' | 'resume' | 'cancel'): Promise<void>;
  loadBrowserConversations(
    after: string | null,
  ): Promise<{ readonly items: readonly BrowserConversation[]; readonly next: string | null }>;
  loadBrowserConversationMessages(id: string, after: string | null): Promise<BrowserMessagePage>;
  addBrowserConversationNote(id: string, text: string): Promise<void>;
  replyBrowserConversation(id: string, text: string): Promise<void>;
  resolveCommunicationDelivery(
    id: string,
    decision: 'confirmed' | 'cancelled',
    reason: string,
  ): Promise<void>;
}
