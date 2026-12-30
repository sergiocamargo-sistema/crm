import type { MessagingConnectionState } from './messaging';
import type {
  CommunicationAudience,
  CommunicationPart,
  CommunicationTemplate,
  CommunicationTemplateOperations,
} from './communication-templates';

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
  readonly extensionVersion?: string;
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
      readonly content?: CommunicationPart;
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
export interface CommunicationCampaignDraft {
  readonly templateId?: string;
  readonly audience?: CommunicationAudience;
  readonly title: string;
  readonly text: string;
  /** null seleciona todos os munícipes elegíveis para comunicados. */
  readonly citizenIds: readonly string[] | null;
}
export interface CommunicationCampaign {
  readonly templateId?: string;
  readonly templateName?: string;
  readonly templateVersion?: number;
  readonly templateSnapshot?: CommunicationTemplate;
  readonly audience?: CommunicationAudience;
  readonly totalMessages?: number;
  readonly version?: number;
  readonly deletedAt?: string | null;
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
  readonly recipientKey?: string;
  readonly partIndex?: number;
  readonly partCount?: number;
  readonly content?: CommunicationPart;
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
export interface BrowserMessagingOperations extends CommunicationTemplateOperations {
  registerMessagingBrowser(
    name: string,
    credentials: BrowserDeviceCredentials,
  ): Promise<BrowserDeviceRegistration>;
  revokeMessagingBrowser(): Promise<void>;
  createCommunicationCampaign(draft: CommunicationCampaignDraft): Promise<CommunicationCampaign>;
  updateCommunicationCampaign(
    id: string,
    draft: CommunicationCampaignDraft,
    expectedVersion: number,
  ): Promise<CommunicationCampaign>;
  deleteCommunicationCampaign(id: string, expectedVersion: number): Promise<void>;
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
