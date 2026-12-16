import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { disabled, form, FormField, maxLength, required, validate } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { TaskLabelChipComponent } from '../../../../shared/components/task-label-chip/task-label-chip.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import type { TaskLabel, TaskLabelDraft } from '../../../../core/models/task-label';
import { TaskLabelManagementService } from '../../services/task-label-management.service';

type EditorMode = { kind: 'create' } | { kind: 'edit' | 'remove'; label: TaskLabel };

@Component({
  imports: [
    FeedbackMessageComponent,
    AuthorizedRouteDirective,
    RouterLink,
    FormField,
    IconComponent,
    LoadingSpinnerComponent,
    TaskLabelChipComponent,
    ManagementDialogComponent,
  ],
  selector: 'app-task-label-management',
  styleUrl: './task-label-management.component.scss',
  templateUrl: './task-label-management.component.html',
})
export class TaskLabelManagementComponent {
  readonly backRoute = input('/kanban');
  readonly backLabel = input('Voltar para Tarefas');
  private readonly service = inject(TaskLabelManagementService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly state = this.service.store;
  protected readonly searchForm = form(this.state.search);
  protected readonly editor = signal<EditorMode>({ kind: 'create' });
  private readonly draft = signal<TaskLabelDraft>({ name: '', color: '' });
  protected readonly editorForm = form(this.draft, (schema) => {
    required(schema.name);
    maxLength(schema.name, 60);
    required(schema.color);
    validate(schema.color, ({ value }) =>
      /^#[0-9a-f]{6}$/i.test(value())
        ? undefined
        : { kind: 'color', message: 'Escolha uma cor válida.' },
    );
    disabled(schema.name, () => this.state.saving());
    disabled(schema.color, () => this.state.saving());
  });
  private readonly attempted = signal(false);
  protected readonly showNameError = computed(
    () =>
      this.editorForm.name().invalid() && (this.attempted() || this.editorForm.name().touched()),
  );
  protected readonly showColorError = computed(
    () =>
      this.editorForm.color().invalid() && (this.attempted() || this.editorForm.color().touched()),
  );
  protected readonly preview = computed<TaskLabel>(() => ({
    id: 'preview',
    name: this.draft().name.trim() || 'Nome da categoria',
    color: this.draft().color,
  }));
  protected readonly status = signal('');
  protected readonly canRemove = computed(() => {
    const usage = this.state.requestUsage();
    return usage?.status === 'error' || (usage?.status === 'ready' && usage.count === 0);
  });
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('title');
  private readonly editorDialog = viewChild.required<ManagementDialogComponent>('editorDialog');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('editorName');
  private readonly colorInput = viewChild<ElementRef<HTMLInputElement>>('editorColor');

  constructor() {
    this.service.activate();
    this.destroyRef.onDestroy(() => this.service.deactivate());
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
    this.destroyRef.onDestroy(() => this.clearRequestCount());
  }

  protected reload(): void {
    this.service.reload();
  }

  protected open(editor: EditorMode, trigger: HTMLElement): void {
    if (this.state.saving()) return;
    this.editor.set(editor);
    this.service.clearActionError();
    this.service.loadRequestCount(editor.kind === 'create' ? null : editor.label.id);
    this.status.set('');
    this.attempted.set(false);
    this.editorForm().reset(
      editor.kind === 'edit'
        ? { name: editor.label.name, color: editor.label.color }
        : { name: '', color: this.state.defaultColor() },
    );
    this.editorDialog().open(trigger);
  }

  protected async save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (this.state.saving()) return;
    const editor = this.editor();
    if (editor.kind === 'remove') {
      if (!this.canRemove()) return;
      const removed = await this.service.remove(editor.label.id);
      if (this.destroyRef.destroyed || !removed) return;
      this.status.set('Categoria excluída.');
    } else {
      this.attempted.set(true);
      if (this.editorForm().invalid()) {
        const target = this.editorForm.name().invalid() ? this.nameInput() : this.colorInput();
        target?.nativeElement.focus();
        return;
      }
      const saved = await this.service.save(
        editor.kind === 'edit' ? editor.label.id : null,
        this.draft(),
      );
      if (this.destroyRef.destroyed || !saved) return;
      this.status.set(`Categoria “${saved.name}” salva.`);
    }
    this.editorDialog().closeAfterSuccess();
  }

  protected close(): void {
    if (!this.state.saving()) this.editorDialog().close();
  }

  protected clearRequestCount(): void {
    this.service.loadRequestCount(null);
  }

  protected retryRequestCount(): void {
    const editor = this.editor();
    if (editor.kind !== 'create') this.service.loadRequestCount(editor.label.id);
  }
}
