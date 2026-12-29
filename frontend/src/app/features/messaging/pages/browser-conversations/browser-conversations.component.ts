import { Component, DestroyRef, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { RouterLink } from '@angular/router';
import { CommunicationsService } from '../../communications.service';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { ConversationListComponent } from '../../../inbox/components/conversation-list/conversation-list.component';
import { ConversationPanelComponent } from '../../../inbox/components/conversation-panel/conversation-panel.component';
import {
  EMPTY_DRAFT,
  type ComposeMessage,
  type ComposerDraft,
} from '../../../../core/models/inbox';
@Component({
  selector: 'app-browser-conversations',
  imports: [
    RouterLink,
    IconComponent,
    PageLoaderComponent,
    ConversationListComponent,
    ConversationPanelComponent,
  ],
  providers: [CommunicationsService],
  templateUrl: './browser-conversations.component.html',
  styleUrl: './browser-conversations.component.scss',
})
export class BrowserConversationsComponent {
  protected readonly service = inject(CommunicationsService);
  protected readonly state = this.service.state;
  private readonly router = inject(Router);
  private readonly panel = viewChild(ConversationPanelComponent);
  protected readonly drafts = new Map<string, ComposerDraft>();
  protected readonly initialDraft = signal<ComposerDraft>(EMPTY_DRAFT);
  protected readonly revision = signal(0);
  constructor() {
    void this.service.conversations();
    const timer = setInterval(() => {
      void this.service.conversations();
    }, 15000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected async select(id: string): Promise<void> {
    const previous = this.state.selectedConversation();
    if (previous) this.drafts.set(previous.id, this.panel()?.captureDraft() ?? EMPTY_DRAFT);
    const item = this.state.conversations().find((item) => item.id === id);
    if (!item) return;
    this.initialDraft.set(this.drafts.get(id) ?? EMPTY_DRAFT);
    await this.service.select(item);
  }
  protected showCitizen(): void {
    const id = this.state.selectedConversation()?.citizenId;
    void this.router.navigate(id ? ['/municipes', id] : ['/configuracoes/whatsapp']);
  }
  protected askName(): void {
    const current = this.panel()?.captureDraft() ?? EMPTY_DRAFT;
    this.initialDraft.set({
      ...current,
      mode: 'reply',
      text: 'Olá! Aqui é a equipe do gabinete. Como você gostaria de ser chamado(a) neste atendimento?',
    });
    this.revision.update((value) => value + 1);
  }
  protected async send(message: ComposeMessage): Promise<void> {
    if (this.state.busy() || message.attachments.length) return;
    if (await this.service.reply(message.text, message.mode === 'note')) {
      this.initialDraft.set(EMPTY_DRAFT);
      this.revision.update((value) => value + 1);
    }
  }
}
