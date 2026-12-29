import type { BrowserDeviceStatus } from './browser-messaging';
export interface MessagingLimits {
  readonly daily: number;
  readonly messages: number;
  readonly seconds: number;
}
export type MessagingConnectionState =
  'unconfigured' | 'stopped' | 'connecting' | 'qr' | 'connected' | 'failed';
export interface MessagingStatus {
  readonly browserDevice?: BrowserDeviceStatus | null;
  readonly state: MessagingConnectionState;
  readonly qr: string | null;
  readonly limits: MessagingLimits;
  readonly synchronized: boolean;
  readonly counts: Readonly<Record<ContactImportState, number>>;
}
export type ContactImportState = 'new' | 'existing' | 'unnamed' | 'review' | 'ignored' | 'imported';
export interface ImportedChannelContact {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  readonly state: ContactImportState;
  readonly citizenId: string | null;
  readonly reason: string;
  readonly version: number;
}
export interface ChannelContactPage {
  readonly items: readonly ImportedChannelContact[];
  readonly next: string | null;
}
export interface ContactReviewCommand {
  readonly id: string;
  readonly version: number;
  readonly decision: 'name' | 'link' | 'ignore';
  readonly name: string | null;
  readonly citizenId: string | null;
}
export interface MessagingImportProgress {
  readonly id: string;
  readonly state: 'running' | 'completed' | 'cancelled' | 'blocked';
  readonly processed: number;
  readonly created: number;
  readonly review: number;
  readonly error: string | null;
}
export interface MessagingOperations {
  loadMessagingStatus(): Promise<MessagingStatus>;
  connectMessaging(): Promise<MessagingStatus>;
  disconnectMessaging(): Promise<void>;
  saveMessagingLimits(limits: MessagingLimits): Promise<void>;
  synchronizeMessagingContacts(restart: boolean): Promise<MessagingStatus>;
  loadMessagingContacts(
    state: ContactImportState | null,
    after: string | null,
  ): Promise<ChannelContactPage>;
  reviewMessagingContact(command: ContactReviewCommand): Promise<void>;
  startMessagingImport(): Promise<MessagingImportProgress>;
  loadMessagingImport(): Promise<MessagingImportProgress | null>;
  advanceMessagingImport(id: string): Promise<MessagingImportProgress>;
  cancelMessagingImport(id: string): Promise<void>;
}
