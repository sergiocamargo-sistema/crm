import { signal } from '@angular/core';
import type {
  CommunicationCampaign,
  CommunicationDelivery,
  CommunicationPreference,
  BrowserConversation,
  BrowserMessage,
} from '../../domain/contracts/browser-messaging';
export class CommunicationsStore {
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly preferences = signal<readonly CommunicationPreference[]>([]);
  readonly preferenceNext = signal<string | null>(null);
  readonly campaigns = signal<readonly CommunicationCampaign[]>([]);
  readonly deliveryVisible = signal(false);
  readonly selectedCampaign = signal<string | null>(null);
  readonly deliveries = signal<readonly CommunicationDelivery[]>([]);
  readonly deliveryNext = signal<string | null>(null);
  readonly conversations = signal<readonly BrowserConversation[]>([]);
  readonly conversationNext = signal<string | null>(null);
  readonly selectedConversation = signal<BrowserConversation | null>(null);
  readonly messages = signal<readonly BrowserMessage[]>([]);
  readonly messageNext = signal<string | null>(null);
}
