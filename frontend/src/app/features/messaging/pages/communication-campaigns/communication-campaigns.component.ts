import { DatePipe } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { form, FormField, maxLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { CommunicationsService } from '../../communications.service';
import type {
  CommunicationDelivery,
  CommunicationCampaign,
} from '../../../../domain/contracts/browser-messaging';
import type { CommunicationAudience } from '../../../../domain/contracts/communication-templates';
import { communicationAudienceError } from '../../../../domain/communication-content';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { CommunicationAudienceEditorComponent } from '../../components/communication-audience-editor/communication-audience-editor.component';
import { CommunicationContentPreviewComponent } from '../../components/communication-content-preview/communication-content-preview.component';

@Component({
  selector: 'app-communication-campaigns',
  imports: [
    DatePipe,
    RouterLink,
    FormField,
    ManagementDialogComponent,
    IconComponent,
    PageLoaderComponent,
    CommunicationAudienceEditorComponent,
    CommunicationContentPreviewComponent,
  ],
  providers: [CommunicationsService],
  templateUrl: './communication-campaigns.component.html',
  styleUrl: './communication-campaigns.component.scss',
})
export class CommunicationCampaignsComponent {
  protected readonly service = inject(CommunicationsService);
  protected readonly state = this.service.state;
  protected readonly filter = signal({ text: '', status: '' });
  protected readonly filters = form(this.filter);
  protected readonly visible = computed(() => {
    const { text, status } = this.filter();
    const term = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toLocaleLowerCase('pt-BR')
      .trim();
    return this.state.campaigns().filter(
      (item) =>
        (!status || item.state === status) &&
        `${item.title} ${item.templateName ?? ''} ${item.audience?.label ?? ''}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/gu, '')
          .toLocaleLowerCase('pt-BR')
          .includes(term),
    );
  });
  protected readonly editing = signal<CommunicationCampaign | null>(null);
  protected readonly removing = signal<CommunicationCampaign | null>(null);
  protected readonly model = signal({ title: '', templateId: '' });
  protected readonly editor = form(this.model, (schema) => {
    required(schema.title);
    maxLength(schema.title, 120);
    required(schema.templateId);
  });
  protected readonly audience = signal<CommunicationAudience>({
    kind: 'all',
    label: 'Todos os munícipes',
  });
  protected readonly selectedModel = computed(
    () => this.state.templates().find((item) => item.id === this.model().templateId) ?? null,
  );
  protected readonly draftError = signal('');
  protected readonly resolving = signal<CommunicationDelivery | null>(null);
  protected readonly resolutionModel = signal({ reason: '' });
  protected readonly resolutionForm = form(this.resolutionModel, (schema) =>
    maxLength(schema.reason, 1000),
  );
  private readonly editDialog = viewChild.required<ManagementDialogComponent>('editDialog');
  private readonly removeDialog = viewChild.required<ManagementDialogComponent>('removeDialog');
  private readonly resolutionDialog =
    viewChild.required<ManagementDialogComponent>('resolutionDialog');
  private readonly opened = signal(false);
  protected readonly campaignLabels: Record<CommunicationCampaign['state'], string> = {
    creating: 'Preparando',
    paused: 'Pausado / aguardando início',
    running: 'Em andamento',
    cancelled: 'Cancelado',
    completed: 'Concluído',
  };
  protected readonly statuses = Object.entries(this.campaignLabels).map(([value, label]) => ({
    value,
    label,
  }));
  protected readonly deliveryLabels: Record<CommunicationDelivery['state'], string> = {
    queued: 'Na fila',
    leased: 'Reservado pelo computador',
    dispatching: 'Transmissão iniciada',
    sent: 'Aceito pelo WhatsApp Web',
    uncertain: 'Conferência necessária',
    suppressed: 'Excluído do envio',
    cancelled: 'Cancelado',
  };
  protected readonly selectedCampaign = computed(
    () => this.state.campaigns().find((item) => item.id === this.state.selectedCampaign()) ?? null,
  );
  constructor() {
    void this.service.loadCampaigns();
    const timer = setInterval(() => {
      if (!this.opened()) void this.service.loadCampaigns();
    }, 15000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected async open(
    campaign: CommunicationCampaign | null,
    trigger: HTMLElement,
  ): Promise<void> {
    if (this.state.busy()) return;
    this.opened.set(true);
    this.editing.set(campaign);
    this.draftError.set('');
    await this.service.loadModels();
    if (this.state.error()) {
      this.opened.set(false);
      return;
    }
    this.model.set({ title: campaign?.title ?? '', templateId: campaign?.templateId ?? '' });
    this.audience.set(
      structuredClone(campaign?.audience ?? { kind: 'all', label: 'Todos os munícipes' }),
    );
    this.editDialog().open(trigger);
  }
  protected chooseTemplate(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    const template = this.state.templates().find((item) => item.id === id);
    this.model.update((draft) => ({ title: draft.title || template?.name || '', templateId: id }));
    if (template) this.audience.set(structuredClone(template.audience));
  }
  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const audienceError = communicationAudienceError(this.audience());
    if (this.editor().invalid() || !this.selectedModel() || audienceError) {
      this.draftError.set(audienceError || 'Informe o título e escolha um modelo de comunicado.');
      return;
    }
    this.draftError.set('');
    const current = this.editing();
    if (
      await this.service.saveCampaign(
        current?.id ?? null,
        {
          title: this.model().title.trim(),
          templateId: this.model().templateId,
          text: '',
          citizenIds: null,
          audience: this.audience(),
        },
        current?.version ?? 1,
      )
    )
      this.editDialog().closeAfterSuccess();
  }
  protected closedEditor(): void {
    this.opened.set(false);
    this.draftError.set('');
  }
  protected askRemove(campaign: CommunicationCampaign, trigger: HTMLElement): void {
    this.removing.set(campaign);
    this.state.error.set('');
    this.removeDialog().open(trigger);
  }
  protected async remove(): Promise<void> {
    const campaign = this.removing();
    if (campaign && (await this.service.deleteCampaign(campaign)))
      this.removeDialog().closeAfterSuccess();
  }
  protected openResolution(delivery: CommunicationDelivery, trigger: HTMLElement): void {
    this.resolving.set(delivery);
    this.resolutionModel.set({ reason: '' });
    this.resolutionDialog().open(trigger);
  }
  protected async resolve(decision: 'confirmed' | 'cancelled'): Promise<void> {
    const item = this.resolving();
    if (!item) return;
    await this.service.resolve(item.id, decision, this.resolutionModel().reason);
    if (!this.state.error()) this.resolutionDialog().closeAfterSuccess();
  }
}
