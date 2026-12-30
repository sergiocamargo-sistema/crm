import type { Conversation, InboxCounts } from '../../core/models/inbox';
import { DestroyRef, Injectable, computed, inject } from '@angular/core';
import { MESSAGING_REPOSITORY } from './messaging.repository';
import { CommunicationsStore } from './communications.store';
import type {
  CommunicationCampaignDraft,
  BrowserConversation,
} from '../../domain/contracts/browser-messaging';
@Injectable()
export class CommunicationsService {
  private readonly repository = inject(MESSAGING_REPOSITORY);
  readonly state = new CommunicationsStore();
  readonly conversationViews = computed<readonly Conversation[]>(() =>
    this.state.conversations().map((item) => ({
      id: item.id,
      status: 'active',
      owner: null,
      preview: item.preview,
      time: new Date(item.updatedAt).toLocaleString('pt-BR'),
      unread: 0,
      waitingSince: '',
      request: null,
      activities: [],
      suggestedReply: '',
      citizen: {
        id: item.citizenId || '',
        name: item.name || item.phone,
        initials: (item.name || item.phone).slice(0, 2).toUpperCase(),
        color: 'blue',
        neighborhood: '',
        phone: item.phone,
        address: '',
        age: 0,
        classifications: [],
        observations: '',
        lastContact: item.updatedAt,
        totalRequests: 0,
      },
      messages:
        this.state.selectedConversation()?.id === item.id
          ? this.state.messages().map((message) => ({
              id: message.id,
              kind: message.internalNote ? 'note' : message.outgoing ? 'outgoing' : 'incoming',
              text: message.text,
              author: message.author || (message.outgoing ? 'Gabinete' : item.name || item.phone),
              sentAt: message.occurredAt,
              time: new Date(message.occurredAt).toLocaleString('pt-BR'),
              attachments: [],
            }))
          : [],
    })),
  );
  readonly selectedView = computed(
    () =>
      this.conversationViews().find((item) => item.id === this.state.selectedConversation()?.id) ??
      null,
  );
  readonly counts = computed<InboxCounts>(() => ({
    all: this.state.conversations().length,
    mine: 0,
    waiting: 0,
    active: this.state.conversations().length,
    closed: 0,
    unread: 0,
  }));

  private disposed = false;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
    });
  }
  private async run(action: () => Promise<void>): Promise<void> {
    if (this.state.busy()) return;
    this.state.busy.set(true);
    this.state.error.set('');
    this.state.notice.set('');
    try {
      await action();
    } catch (error) {
      if (!this.disposed)
        this.state.error.set(error instanceof Error ? error.message : 'Operação indisponível.');
    } finally {
      this.state.busy.set(false);
    }
  }
  async loadCampaigns(): Promise<void> {
    await this.run(async () => {
      this.state.campaigns.set(await this.repository.loadCommunicationCampaigns());
      if (this.state.deliveryVisible()) await this.deliveryPage(false);
    });
  }
  async loadModels(): Promise<void> {
    await this.run(async () => {
      const [templates, catalog] = await Promise.all([
        this.repository.loadCommunicationTemplates(),
        this.repository.loadCommunicationTemplateCatalog(),
      ]);
      this.state.templates.set(templates);
      this.state.catalog.set(catalog);
    });
  }
  async saveCampaign(
    id: string | null,
    draft: CommunicationCampaignDraft,
    version: number,
  ): Promise<boolean> {
    if (this.state.busy()) return false;
    await this.run(async () => {
      const campaign = id
        ? await this.repository.updateCommunicationCampaign(id, draft, version)
        : await this.repository.createCommunicationCampaign(draft);
      this.state.selectedCampaign.set(campaign.id);
      this.state.deliveries.set([]);
      this.state.deliveryVisible.set(false);
      this.state.notice.set(
        id
          ? 'Envio pausado para preparar os pendentes. Destinatários com tentativa iniciada mantêm seu conteúdo.'
          : 'Preparação iniciada. Confira os destinatários antes de iniciar.',
      );
      this.state.campaigns.set(await this.repository.loadCommunicationCampaigns());
    });
    return !this.state.error();
  }
  async deleteCampaign(
    campaign: import('../../domain/contracts/browser-messaging').CommunicationCampaign,
  ): Promise<boolean> {
    if (this.state.busy()) return false;
    await this.run(async () => {
      await this.repository.deleteCommunicationCampaign(campaign.id, campaign.version ?? 1);
      this.state.campaigns.set(await this.repository.loadCommunicationCampaigns());
      if (this.state.selectedCampaign() === campaign.id) {
        this.state.selectedCampaign.set(null);
        this.state.deliveryVisible.set(false);
        this.state.deliveries.set([]);
      }
      this.state.notice.set(
        'Envio excluído da lista e pendentes cancelados. O histórico de tentativas foi preservado.',
      );
    });
    return !this.state.error();
  }
  async create(draft: CommunicationCampaignDraft): Promise<void> {
    await this.run(async () => {
      const campaign = await this.repository.createCommunicationCampaign(draft);
      this.state.selectedCampaign.set(campaign.id);
      this.state.notice.set(
        'Preparação iniciada. Confira os destinatários antes de iniciar os envios.',
      );
      this.state.campaigns.set(await this.repository.loadCommunicationCampaigns());
    });
  }
  private async deliveryPage(append: boolean): Promise<void> {
    const id = this.state.selectedCampaign();
    const page = await this.repository.loadCommunicationDeliveries(
      id,
      append ? this.state.deliveryNext() : null,
    );
    this.state.deliveries.set(append ? [...this.state.deliveries(), ...page.items] : page.items);
    this.state.deliveryNext.set(page.next);
  }
  async deliveries(id: string | null): Promise<void> {
    await this.run(async () => {
      this.state.selectedCampaign.set(id);
      this.state.deliveryVisible.set(true);
      await this.deliveryPage(false);
    });
  }
  async moreDeliveries(): Promise<void> {
    await this.run(() => this.deliveryPage(true));
  }
  async control(id: string, action: 'pause' | 'resume' | 'cancel'): Promise<void> {
    await this.run(async () => {
      await this.repository.controlCommunicationCampaign(id, action);
      this.state.campaigns.set(await this.repository.loadCommunicationCampaigns());
    });
  }
  async resolve(id: string, decision: 'confirmed' | 'cancelled', reason: string): Promise<void> {
    await this.run(async () => {
      await this.repository.resolveCommunicationDelivery(id, decision, reason);
      await this.deliveryPage(false);
    });
  }
  async conversations(append = false): Promise<void> {
    await this.run(async () => {
      const page = await this.repository.loadBrowserConversations(
        append ? this.state.conversationNext() : null,
      );
      this.state.conversations.set(
        append ? [...this.state.conversations(), ...page.items] : page.items,
      );
      this.state.conversationNext.set(page.next);
      if (this.state.selectedConversation()) await this.messagePage(false);
    });
  }
  async select(conversation: BrowserConversation): Promise<void> {
    await this.run(async () => {
      this.state.selectedConversation.set(conversation);
      this.state.messages.set([]);
      await this.messagePage(false);
    });
  }
  private async messagePage(append: boolean): Promise<void> {
    const selected = this.state.selectedConversation();
    if (!selected) return;
    const page = await this.repository.loadBrowserConversationMessages(
      selected.id,
      append ? this.state.messageNext() : null,
    );
    const combined = append ? [...this.state.messages(), ...page.items] : [...page.items];
    this.state.messages.set(
      [...new Map(combined.map((message) => [message.id, message])).values()].sort((a, b) =>
        a.occurredAt.localeCompare(b.occurredAt),
      ),
    );
    this.state.messageNext.set(page.next);
  }
  async moreMessages(): Promise<void> {
    await this.run(() => this.messagePage(true));
  }
  async reply(text: string, note = false): Promise<boolean> {
    await this.run(async () => {
      const selected = this.state.selectedConversation();
      if (!selected) return;
      if (note) {
        await this.repository.addBrowserConversationNote(selected.id, text);
        await this.messagePage(false);
        this.state.notice.set('Nota registrada.');
      } else {
        await this.repository.replyBrowserConversation(selected.id, text);
        this.state.notice.set('Resposta na fila do computador vinculado.');
      }
    });
    return !this.state.error();
  }
}
