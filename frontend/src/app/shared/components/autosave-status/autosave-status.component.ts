import { FeedbackMessageComponent } from '../feedback-message/feedback-message.component';
import { Component, computed, input, output, signal, viewChild } from '@angular/core';
import type { RegistrationDraftService } from '../../../core/services/registration-draft.service';
import { ManagementDialogComponent } from '../management-dialog/management-dialog.component';
@Component({
  selector: 'app-autosave-status',
  imports: [FeedbackMessageComponent, ManagementDialogComponent],
  templateUrl: './autosave-status.component.html',
})
export class AutosaveStatusComponent {
  readonly session = input.required<RegistrationDraftService>();
  readonly busy = input(false);
  readonly discarded = output<void>();
  protected readonly dialog = viewChild.required(ManagementDialogComponent);
  private readonly deleting = signal(false);
  protected readonly working = computed(() => this.busy() || this.deleting());
  protected retry(): void {
    void this.session().flush();
  }
  protected async discard(): Promise<void> {
    if (this.working()) return;
    this.deleting.set(true);
    const done = await this.session().discard();
    this.deleting.set(false);
    if (done) {
      this.dialog().closeAfterSuccess();
      this.discarded.emit();
    }
  }
}
