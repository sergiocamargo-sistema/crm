import type { RequestContext } from './access';
import type {
  BrowserDeviceStatus,
  BrowserConversation,
  BrowserMessage,
  CommunicationDelivery,
  CommunicationCampaign,
  CommunicationCampaignDraft,
} from '../../../src/app/domain/contracts/browser-messaging';
import type { MessagingConnectionState } from '../../../src/app/domain/contracts/messaging';

export const browserCollections = {
  devices: 'crmMessagingDevices',
  commands: 'crmMessagingCommands',
  campaigns: 'crmMessagingCampaigns',
  recipients: 'crmMessagingRecipients',
  conversations: 'crmMessagingConversations',
  messages: 'crmMessagingMessages',
  meta: 'crmMessagingMeta',
  results: 'crmMessagingResults',
} as const;
export interface BrowserDevice extends BrowserDeviceStatus {
  readonly digest: string;
  readonly context: RequestContext;
  readonly revoked: boolean;
  readonly expiresAt: string;
  readonly state: MessagingConnectionState;
  readonly extensionVersion?: string;
}
export interface StoredCampaign extends Omit<CommunicationCampaign, 'counts'> {
  readonly draft: CommunicationCampaignDraft;
  readonly context: RequestContext;
  readonly cursor: string | null;
  readonly generation?: number;
  readonly cleanup?: { readonly after: string | null } | null;
}
export interface StoredRecipient {
  readonly id: string;
  readonly campaignId: string;
  readonly citizenId: string;
  readonly phone: string;
  readonly generation: number;
  readonly contentGeneration: number;
  readonly partCount: number;
  readonly startedAt: string | null;
  readonly countedGeneration: number;
}
export interface BrowserTask extends CommunicationDelivery {
  readonly generation?: number;
  readonly contentGeneration?: number;
  readonly predecessorId?: string | null;
  readonly attemptStartedAt?: string | null;
  readonly kind: 'contacts' | 'send';
  readonly citizenId: string | null;
  readonly deviceId: string;
  readonly account: string;
  readonly context: RequestContext;
  readonly cursor: string | null;
  readonly token: string | null;
  readonly leaseUntil: string | null;
  readonly externalId: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface StoredMessage extends BrowserMessage {
  readonly conversationId: string;
}
export type StoredConversation = BrowserConversation;
export function deviceIsOnline(device: BrowserDevice | null): boolean {
  return (
    !!device &&
    !device.revoked &&
    device.expiresAt > new Date().toISOString() &&
    !!device.lastSeen &&
    Date.now() - Date.parse(device.lastSeen) < 90_000
  );
}
export function deviceStatus(device: BrowserDevice | null): BrowserDeviceStatus | null {
  return device && !device.revoked
    ? {
        id: device.id,
        name: device.name,
        lastSeen: device.lastSeen,
        account: device.account,
        online: deviceIsOnline(device),
      }
    : null;
}
