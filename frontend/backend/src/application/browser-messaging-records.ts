import type { RequestContext } from './access';
import type {
  BrowserDeviceStatus,
  BrowserConversation,
  BrowserMessage,
  CommunicationDelivery,
  CommunicationCampaign,
  CommunicationCampaignDraft,
  CommunicationPreference,
} from '../../../src/app/domain/contracts/browser-messaging';
import type { MessagingConnectionState } from '../../../src/app/domain/contracts/messaging';

export const browserCollections = {
  devices: 'crmMessagingDevices',
  commands: 'crmMessagingCommands',
  campaigns: 'crmMessagingCampaigns',
  preferences: 'crmMessagingPreferences',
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
}
export interface StoredCampaign extends Omit<CommunicationCampaign, 'counts'> {
  readonly draft: CommunicationCampaignDraft;
  readonly context: RequestContext;
  readonly cursor: string | null;
}
export interface BrowserTask extends CommunicationDelivery {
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
export interface StoredPreference extends CommunicationPreference {
  readonly actorId: string;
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
