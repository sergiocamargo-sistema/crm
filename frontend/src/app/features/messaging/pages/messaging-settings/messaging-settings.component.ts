import { Component, DestroyRef, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { form, FormField, min, max, required } from '@angular/forms/signals';
import { MessagingService } from '../../messaging.service';
import type {
  ContactImportState,
  ImportedChannelContact,
} from '../../../../domain/contracts/messaging';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';

@Component({
  selector: 'app-messaging-settings',
  imports: [
    RouterLink,
    FormField,
    IconComponent,
    ManagementDialogComponent,
    CitizenSearchComponent,
    PageLoaderComponent,
    LoadingSpinnerComponent,
  ],
  providers: [MessagingService],
  templateUrl: './messaging-settings.component.html',
  styleUrl: './messaging-settings.component.scss',
})
export class MessagingSettingsComponent {
  protected readonly service = inject(MessagingService);
  protected readonly state = this.service.state;
  protected readonly selected = signal<ImportedChannelContact | null>(null);
  protected readonly selectedCitizen = signal<CitizenSummary | null>(null);
  private readonly editor = viewChild.required<ManagementDialogComponent>('editor');
  private readonly confirmation = viewChild.required<ManagementDialogComponent>('confirmation');
  protected readonly computerModel = signal({ name: '' });
  protected readonly computerForm = form(this.computerModel, (path) => required(path.name));
  protected readonly editorModel = signal({ name: '' });
  protected readonly editorForm = form(this.editorModel);
  protected readonly limitModel = signal({ daily: 0, messages: 0, seconds: 0 });
  protected readonly limitForm = form(this.limitModel, (path) => {
    for (const field of [path.daily, path.messages, path.seconds]) {
      required(field);
      min(field, 1);
      max(field, 86400);
    }
  });
  protected readonly connectionLabels = {
    unconfigured: 'Vincule o computador do gabinete',
    stopped: 'Desconectado',
    connecting: 'Conectando',
    qr: 'Aguardando leitura do QR Code',
    connected: 'Conectado',
    failed: 'Reconexão necessária',
  };
  protected readonly filterLabels: Readonly<Record<ContactImportState, string>> = {
    new: 'Novos',
    existing: 'Já cadastrados',
    unnamed: 'Sem nome',
    review: 'Revisar',
    ignored: 'Ignorados',
    imported: 'Importados',
  };
  protected readonly filterOptions = Object.entries(this.filterLabels) as [
    ContactImportState,
    string,
  ][];
  constructor() {
    let previousLimits = '';
    const timer = setInterval(() => {
      void this.service.refreshStatus();
    }, 15000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    effect(() => {
      const status = this.state.status();
      const key = JSON.stringify(status?.limits);
      if (status && key !== previousLimits) {
        this.limitModel.set({ ...status.limits });
        previousLimits = key;
      }
    });
    void this.service.load();
  }
  protected filter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as ContactImportState | '';
    void this.service.filter(value || null);
  }
  protected open(item: ImportedChannelContact, trigger: HTMLElement): void {
    this.selected.set(item);
    this.editorModel.set({ name: item.name });
    this.selectedCitizen.set(null);
    this.editor().open(trigger);
  }
  protected async resolve(decision: 'name' | 'link' | 'ignore'): Promise<void> {
    const item = this.selected();
    if (!item) return;
    await this.service.review({
      id: item.id,
      version: item.version,
      decision,
      name: decision === 'name' ? this.editorModel().name : null,
      citizenId: this.selectedCitizen()?.id ?? null,
    });
    if (!this.state.error()) this.editor().closeAfterSuccess();
  }
  protected choose(citizen: CitizenSummary): void {
    this.selectedCitizen.set(citizen);
  }
  protected confirmImport(trigger: HTMLElement): void {
    this.confirmation().open(trigger);
  }
  protected startImport(): void {
    this.confirmation().close();
    void this.service.start();
  }
  protected saveLimits(event: Event): void {
    event.preventDefault();
    if (this.limitForm().valid()) void this.service.saveLimits(this.limitModel());
  }
}
