import { signal } from '@angular/core';
import type {
  CommunicationTemplate,
  CommunicationTemplateCatalog,
} from '../../domain/contracts/communication-templates';
import type {
  CommunicationCampaign,
  CommunicationDelivery,
  BrowserConversation,
  BrowserMessage,
} from '../../domain/contracts/browser-messaging';
export class CommunicationsStore {
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly campaigns = signal<readonly CommunicationCampaign[]>([]);
  readonly templates = signal<readonly CommunicationTemplate[]>([]);
  readonly catalog = signal<CommunicationTemplateCatalog | null>(null);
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
