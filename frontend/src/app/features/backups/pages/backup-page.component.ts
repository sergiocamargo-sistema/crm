import { FeedbackMessageComponent } from '../../../shared/components/feedback-message/feedback-message.component';
import { LoadingSpinnerComponent } from '../../../shared/components/loading-spinner/loading-spinner.component';
import { AuthorizedRouteDirective } from '../../../shared/directives/authorized-route.directive';
import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal, viewChild } from '@angular/core';
import { disabled, form, FormField, maxLength, minLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type { BackupDevice } from '../../../domain/contracts/local-backup';
import { CheckboxOptionComponent } from '../../../shared/components/checkbox-option/checkbox-option.component';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { ManagementDialogComponent } from '../../../shared/components/management-dialog/management-dialog.component';
import { ToastComponent } from '../../../shared/components/toast/toast.component';
import { BackupService } from '../services/backup.service';
import { sameBackupVersion } from '../stores/backup.store';

@Component({
  selector: 'app-backup-page',
  imports: [
    FeedbackMessageComponent,
    LoadingSpinnerComponent,
    AuthorizedRouteDirective,
    DatePipe,
    RouterLink,
    FormField,
    CheckboxOptionComponent,
    IconComponent,
    ManagementDialogComponent,
    ToastComponent,
  ],
  templateUrl: './backup-page.component.html',
  styleUrl: './backup-page.component.scss',
})
export class BackupPageComponent {
  protected readonly service = inject(BackupService);
  protected readonly state = this.service.store;
  protected readonly enrollDraft = signal({ name: '' });
  protected readonly backupDraft = signal({ password: '' });
  protected readonly passwordVisible = signal(false);
  protected readonly full = signal(false);
  protected readonly revoking = signal<BackupDevice | null>(null);
  protected readonly enrollForm = form(this.enrollDraft, (schema) => {
    required(schema.name);
    maxLength(schema.name, 80);
    disabled(schema.name, () => this.state.busy());
  });
  protected readonly backupForm = form(this.backupDraft, (schema) => {
    required(schema.password);
    minLength(schema.password, 12);
    disabled(schema.password, () => this.state.busy());
  });
  protected readonly percent = computed(() => {
    const progress = this.state.progress();
    return progress?.totalBytes
      ? Math.min(100, Math.round((progress.completedBytes / progress.totalBytes) * 100))
      : 0;
  });
  private readonly enrollDialog = viewChild.required<ManagementDialogComponent>('enrollDialog');
  private readonly runDialog = viewChild.required<ManagementDialogComponent>('runDialog');
  private readonly revokeDialog = viewChild.required<ManagementDialogComponent>('revokeDialog');

  constructor() {
    this.service.activate();
    inject(DestroyRef).onDestroy(() => this.service.deactivate());
  }

  protected async enroll(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.enrollForm().invalid()) return;
    if (await this.service.enroll(this.enrollDraft().name)) this.enrollDialog().closeAfterSuccess();
  }
  protected openBackup(trigger: HTMLElement): void {
    this.clearPassword();
    this.full.set(false);
    this.runDialog().open(trigger);
  }
  protected clearPassword(): void {
    this.backupDraft.set({ password: '' });
    this.passwordVisible.set(false);
  }
  protected togglePasswordVisibility(): void {
    this.passwordVisible.update((visible) => !visible);
  }
  protected async run(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.backupForm().invalid() || this.state.busy()) return;
    const passphrase = this.backupDraft().password;
    this.clearPassword();
    if (await this.service.run(passphrase, this.full())) this.runDialog().closeAfterSuccess();
  }
  protected openRevoke(device: BackupDevice, trigger: HTMLElement): void {
    this.revoking.set(device);
    this.revokeDialog().open(trigger);
  }
  protected async revoke(): Promise<void> {
    const device = this.revoking();
    if (device && (await this.service.revoke(device.id))) this.revokeDialog().closeAfterSuccess();
  }
  protected status(device: BackupDevice): string {
    if (device.revokedAt) return 'Desativada';
    if (!device.lastCompletedAt)
      return device.lastStartedAt ? 'Primeiro backup incompleto' : 'Sem backup';
    if (device.lastStartedAt && device.lastStartedAt > device.lastCompletedAt)
      return 'Atualização incompleta; cópia anterior preservada';
    const version = this.state.management()?.version;
    return version && sameBackupVersion(device.version, version) ? 'Atualizada' : 'Desatualizada';
  }
  protected bytes(value: number): string {
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
}
