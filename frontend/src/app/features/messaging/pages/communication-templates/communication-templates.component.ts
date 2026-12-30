import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { disabled, form, FormField, maxLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type {
  CommunicationAudience,
  CommunicationPart,
  CommunicationTemplate,
} from '../../../../domain/contracts/communication-templates';
import {
  communicationAudienceError,
  communicationPartsError,
} from '../../../../domain/communication-content';
import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { ToastComponent } from '../../../../shared/components/toast/toast.component';
import { CommunicationTemplatesService } from '../../communication-templates.service';
import { CommunicationAudienceEditorComponent } from '../../components/communication-audience-editor/communication-audience-editor.component';
import { CommunicationContentEditorComponent } from '../../components/communication-content-editor/communication-content-editor.component';
import { CommunicationContentPreviewComponent } from '../../components/communication-content-preview/communication-content-preview.component';

@Component({
  selector: 'app-communication-templates',
  imports: [
    DatePipe,
    RouterLink,
    FormField,
    FeedbackMessageComponent,
    IconComponent,
    LoadingSpinnerComponent,
    ManagementDialogComponent,
    ToastComponent,
    CommunicationAudienceEditorComponent,
    CommunicationContentEditorComponent,
    CommunicationContentPreviewComponent,
  ],
  templateUrl: './communication-templates.component.html',
  styleUrl: './communication-templates.component.scss',
})
export class CommunicationTemplatesComponent {
  protected readonly service = inject(CommunicationTemplatesService);
  protected readonly state = this.service.state;
  protected readonly searchForm = form(this.state.search);
  protected readonly editing = signal<CommunicationTemplate | null>(null);
  protected readonly removing = signal<CommunicationTemplate | null>(null);
  protected readonly name = signal({ value: '' });
  protected readonly parts = signal<readonly CommunicationPart[]>([]);
  protected readonly audience = signal<CommunicationAudience>({
    kind: 'all',
    label: 'Todos os munícipes',
  });
  protected readonly busy = computed(() => this.state.saving() || this.state.uploading());
  protected readonly nameForm = form(this.name, (schema) => {
    required(schema.value);
    maxLength(schema.value, 120);
    disabled(schema, () => this.busy());
  });
  protected readonly attempted = signal(false);
  protected readonly partsError = computed(() => communicationPartsError(this.parts()));
  protected readonly audienceError = computed(() => communicationAudienceError(this.audience()));
  protected readonly nameError = computed(
    () => this.nameForm.value().invalid() && (this.attempted() || this.nameForm.value().touched()),
  );
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('heading');
  protected readonly editorDialog = viewChild.required<ManagementDialogComponent>('editorDialog');
  protected readonly removeDialog = viewChild.required<ManagementDialogComponent>('removeDialog');
  protected readonly contentEditor =
    viewChild<CommunicationContentEditorComponent>('contentEditor');

  constructor() {
    void this.service.load();
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
  }

  protected open(model: CommunicationTemplate | null, trigger: HTMLElement): void {
    if (this.busy()) return;
    this.editing.set(model);
    this.attempted.set(false);
    this.state.actionError.set('');
    this.nameForm().reset({ value: model?.name ?? '' });
    this.parts.set(model ? structuredClone(model.parts) : []);
    this.audience.set(
      model ? structuredClone(model.audience) : { kind: 'all', label: 'Todos os munícipes' },
    );
    this.editorDialog().open(trigger);
  }

  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.attempted.set(true);
    if (
      this.nameForm().invalid() ||
      !this.name().value.trim() ||
      this.partsError() ||
      this.audienceError()
    )
      return;
    const model = this.editing();
    const saved = await this.service.save(
      model?.id ?? null,
      { name: this.name().value.trim(), parts: this.parts(), audience: this.audience() },
      model?.version ?? null,
    );
    if (saved) this.editorDialog().closeAfterSuccess();
  }

  protected askRemove(model: CommunicationTemplate, trigger: HTMLElement): void {
    if (this.busy()) return;
    this.removing.set(model);
    this.state.actionError.set('');
    this.removeDialog().open(trigger);
  }

  protected async remove(): Promise<void> {
    const model = this.removing();
    if (model && (await this.service.remove(model))) this.removeDialog().closeAfterSuccess();
  }

  protected clearEditor(): void {
    this.parts.set([]);
    this.attempted.set(false);
    this.state.actionError.set('');
  }
}
