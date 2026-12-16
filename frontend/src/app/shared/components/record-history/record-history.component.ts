import { FeedbackMessageComponent } from '../feedback-message/feedback-message.component';
import { SessionContext } from '../../../core/backend/session-context';
import { Component, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import type {
  RecordHistoryEntry,
  RecordHistorySubject,
} from '../../../domain/contracts/record-history';
import { RecordHistoryService } from '../../services/record-history.service';
import { ManagementDialogComponent } from '../management-dialog/management-dialog.component';
import { PageLoaderComponent } from '../page-loader/page-loader.component';
import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';
import { ToastComponent } from '../toast/toast.component';

@Component({
  selector: 'app-record-history',
  imports: [
    FeedbackMessageComponent,
    DatePipe,
    ManagementDialogComponent,
    PageLoaderComponent,
    LoadingSpinnerComponent,
    ToastComponent,
  ],
  providers: [RecordHistoryService],
  templateUrl: './record-history.component.html',
  styleUrl: './record-history.component.scss',
})
export class RecordHistoryComponent {
  readonly subject = input.required<RecordHistorySubject>();
  private readonly service = inject(RecordHistoryService);
  private readonly session = inject(SessionContext);
  private scope = '';
  protected readonly state = this.service.store;
  protected readonly pages = this.service.pages;
  protected readonly changes = this.service.changes;
  protected readonly confirming = signal(false);
  protected readonly allowed = () => this.service.allowed();
  protected readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly dialog = viewChild(ManagementDialogComponent);
  protected readonly dialogId = () => `record-history-${this.subject().kind}-${this.subject().id}`;
  constructor() {
    effect(() => {
      const subject = this.subject();
      const profile = this.session.profile();
      const scope = JSON.stringify([subject, profile?.actor.id, profile?.access]);
      if (this.scope && this.scope !== scope) {
        this.service.clearForAccessLoss();
        this.dialog()?.closeAfterSuccess();
        this.confirming.set(false);
      }
      this.scope = scope;
      this.service.openSubject(subject);
      if (!this.service.allowed()) {
        this.service.clearForAccessLoss();
        this.dialog()?.closeAfterSuccess();
      }
    });
  }
  protected open(entry: RecordHistoryEntry, trigger: HTMLElement): void {
    this.service.select(entry);
    this.confirming.set(false);
    this.dialog()?.open(trigger);
  }
  protected close(): void {
    this.dialog()?.close();
  }
  protected closed(): void {
    this.service.close();
    this.confirming.set(false);
  }
  protected async revert(): Promise<void> {
    if (await this.service.revert()) this.dialog()?.closeAfterSuccess();
  }
}
