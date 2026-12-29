import { Component, DestroyRef, computed, inject, signal, viewChild } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { CommunicationsService } from '../../communications.service';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';
import type {
  CommunicationDelivery,
  CommunicationCampaign,
} from '../../../../domain/contracts/browser-messaging';
import { renderCommunication } from '../../../../domain/messaging-text';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';

@Component({
  selector: 'app-communication-campaigns',
  imports: [
    RouterLink,
    FormField,
    CitizenSearchComponent,
    CheckboxOptionComponent,
    ManagementDialogComponent,
    IconComponent,
    PageLoaderComponent,
  ],
  providers: [CommunicationsService],
  templateUrl: './communication-campaigns.component.html',
  styleUrl: './communication-campaigns.component.scss',
})
export class CommunicationCampaignsComponent {
  protected readonly service = inject(CommunicationsService);
  protected readonly state = this.service.state;
  protected readonly recipients = signal<readonly CitizenSummary[]>([]);
  protected readonly everyone = signal(true);
  protected readonly selectedChoice = signal<CitizenSummary | null>(null);
  protected readonly model = signal({ title: '', text: '' });
  protected readonly editor = form(this.model);
  protected readonly choiceModel = signal({ phone: '', evidence: '' });
  protected readonly choiceForm = form(this.choiceModel);
  protected readonly resolving = signal<CommunicationDelivery | null>(null);
  protected readonly resolutionModel = signal({ reason: '' });
  protected readonly resolutionForm = form(this.resolutionModel);
  private readonly resolutionDialog =
    viewChild.required<ManagementDialogComponent>('resolutionDialog');
  private readonly choiceDialog = viewChild.required<ManagementDialogComponent>('choiceDialog');
  protected readonly campaignLabels: Record<CommunicationCampaign['state'], string> = {
    creating: 'Preparando destinatários',
    paused: 'Aguardando início ou pausado',
    running: 'Em andamento',
    cancelled: 'Cancelado',
    completed: 'Processamento concluído',
  };
  protected readonly deliveryLabels: Record<CommunicationDelivery['state'], string> = {
    queued: 'Na fila',
    leased: 'Reservado pelo computador',
    dispatching: 'Transmissão iniciada',
    sent: 'Aceito pelo WhatsApp Web',
    uncertain: 'Confira a conversa',
    suppressed: 'Excluído do envio',
    cancelled: 'Cancelado',
  };
  protected readonly preview = computed(() => {
    const name =
      this.recipients()[0]?.name || this.state.preferences().find((item) => item.allowed)?.name;
    return name ? renderCommunication(this.model().text, name) : this.model().text;
  });
  protected readonly excluded = computed(
    () => new Set(this.recipients().map((person) => person.id)),
  );
  constructor() {
    void this.service.initializeCampaigns();
    const timer = setInterval(() => {
      void this.service.loadCampaigns();
    }, 15000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected add(person: CitizenSummary): void {
    if (!this.excluded().has(person.id)) this.recipients.update((people) => [...people, person]);
  }
  protected remove(id: string): void {
    this.recipients.update((people) => people.filter((person) => person.id !== id));
  }
  protected choose(person: CitizenSummary): void {
    this.selectedChoice.set(person);
    this.choiceModel.set({ phone: person.phone, evidence: '' });
  }
  protected insert(field: 'nome' | 'primeiroNome'): void {
    this.model.update((value) => ({ ...value, text: value.text + '{{' + field + '}}' }));
  }
  protected prepare(): void {
    void this.service.create({
      ...this.model(),
      citizenIds: this.everyone() ? null : this.recipients().map((person) => person.id),
    });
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
  protected openChoice(trigger: HTMLElement): void {
    this.choiceDialog().open(trigger);
  }
  protected async saveChoice(allowed: boolean): Promise<void> {
    const person = this.selectedChoice();
    if (!person) return;
    await this.service.choice({ citizenId: person.id, ...this.choiceModel(), allowed });
    if (!this.state.error()) this.choiceDialog().closeAfterSuccess();
  }
}
