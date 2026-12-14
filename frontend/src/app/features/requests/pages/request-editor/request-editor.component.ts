import { MentionEditorComponent } from '../../../../shared/components/mention-editor/mention-editor.component';
import { TaskLabelPickerComponent } from '../../../../shared/components/task-label-picker/task-label-picker.component';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';
import { PostalAddressFieldsComponent } from '../../../../shared/components/postal-address-fields/postal-address-fields.component';
import { postalAddressSchema } from '../../../../shared/components/postal-address-fields/postal-address.schema';
import {
  emptyPostalAddress,
  type PostalAddress,
} from '../../../../domain/contracts/postal-address';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  apply,
  disabled,
  form,
  FormField,
  maxLength,
  required,
  submit,
} from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { CitizenBriefComponent } from '../../components/citizen-brief/citizen-brief.component';
import {
  REQUEST_PRIORITIES,
  type RequestEditorDraft,
  type RequestEditingData,
} from '../../models/request-detail';
import { RequestEditorService } from '../../services/request-editor.service';
import { RequestDetailService } from '../../services/request-detail.service';

type EditorForm = Omit<RequestEditorDraft, 'citizenId' | 'patternId' | 'address' | 'labelIds'> & {
  citizenId: string;
  patternId: string;
  address: PostalAddress;
  hasAddress: boolean;
  labelIds: readonly string[];
};

function localDateTime(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function editorForm(workspace: RequestEditingData | null, citizenId = ''): EditorForm {
  return {
    citizenId: workspace ? (workspace.citizen?.id ?? '') : citizenId,
    title: workspace?.request.title ?? '',
    description: workspace?.request.description ?? '',
    departmentId: workspace?.extras.departmentId ?? '',
    patternId: workspace?.extras.patternId ?? '',
    dueAt: localDateTime(workspace?.request.dueAt ?? ''),
    priority: workspace?.request.priority ?? 'Normal',
    status: workspace?.request.status ?? 'pending',
    address: { ...emptyPostalAddress(), ...workspace?.request.address },
    hasAddress: !!workspace?.request.address,
    labelIds: [...(workspace?.request.labelIds ?? [])],
  };
}

@Component({
  imports: [
    MentionEditorComponent,
    TaskLabelPickerComponent,
    PostalAddressFieldsComponent,
    LoadingSpinnerComponent,
    AuthorizedRouteDirective,
    RouterLink,
    FormField,
    IconComponent,
    CitizenBriefComponent,
    CitizenSearchComponent,
  ],
  providers: [RequestEditorService],
  selector: 'app-request-editor',
  templateUrl: './request-editor.component.html',
  styleUrl: './request-editor.component.scss',
})
export class RequestEditorComponent {
  readonly id = input<string>();
  readonly municipe = input<string>();
  private readonly router = inject(Router);
  private readonly service = inject(RequestEditorService);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('pageTitle');
  private readonly citizenPicker = viewChild(CitizenSearchComponent);
  private readonly changeCitizenButton = viewChild<ElementRef<HTMLButtonElement>>('changeCitizen');
  protected readonly choosingCitizen = signal(false);
  private readonly selectedCitizen = signal<CitizenSummary | null>(null);
  private readonly departmentSelect = viewChild<ElementRef<HTMLSelectElement>>('departmentSelect');
  protected readonly requestState = this.service.observeRequest(this.id);
  protected readonly workspace = this.requestState.state;
  private readonly addressFields = viewChild(PostalAddressFieldsComponent);
  private readonly addAddressButton = viewChild<ElementRef<HTMLButtonElement>>('addAddress');
  private editingId: string | undefined;
  private hydrated = false;
  protected readonly departments = this.service.departments.state;
  protected readonly patterns = this.service.patterns.state;
  protected readonly suggestedDepartment = computed(() => {
    const draft = this.model();
    const pattern = this.patterns().find((pattern) => pattern.id === draft.patternId);
    return pattern && pattern.departmentId !== draft.departmentId
      ? this.departments().find((department) => department.id === pattern.departmentId)
      : undefined;
  });
  protected readonly labels = this.service.labels.state;
  protected readonly labelsLoading = this.service.labels.loading;
  protected readonly priorities = REQUEST_PRIORITIES;
  protected readonly failure = signal('');
  protected readonly attempted = signal(false);
  private readonly model = linkedSignal({
    source: () => ({ id: this.id(), citizenId: this.municipe() }),
    computation: ({ citizenId }): EditorForm => editorForm(null, citizenId),
  });
  protected readonly hasAddress = computed(() => this.model().hasAddress);
  protected readonly fields = form(this.model, (schema) => {
    apply(schema.address, postalAddressSchema);
    disabled(schema.labelIds, () => this.labelsLoading());
    required(schema.title);
    maxLength(schema.title, 120);
    required(schema.description);
    maxLength(schema.description, 5000);
  });
  private readonly automationPlans = inject(RequestDetailService).observeAutomationPlans(
    computed(() => (this.id() ? undefined : this.model().patternId || null)),
  ).state;
  protected readonly automationSummary = computed(() => {
    const plans = this.automationPlans();
    if (!plans.length) return null;
    return plans.reduce(
      (summary, plan) =>
        plan.enabled
          ? {
              initial: summary.initial + plan.initialTaskCount,
              dependent: summary.dependent + plan.dependentTaskCount,
            }
          : summary,
      { initial: 0, dependent: 0 },
    );
  });
  private readonly citizenData = this.service.observeCitizen(
    computed(() => this.model().citizenId),
    this.workspace,
  ).state;
  protected readonly citizen = computed(() => {
    const citizen = this.citizenData();
    return citizen?.id === this.model().citizenId ? citizen : null;
  });
  protected readonly hasCitizen = computed(() => !!this.model().citizenId);
  protected readonly citizenName = computed(() => {
    const id = this.model().citizenId;
    const selected = this.selectedCitizen();
    const current = this.citizen();
    const original = this.workspace()?.citizen;
    return selected?.id === id
      ? selected.name
      : current?.id === id
        ? current.name
        : original?.id === id
          ? original.name
          : 'Munícipe selecionado';
  });
  protected readonly backLink = computed(() => {
    const id = this.id();
    if (id && this.workspace()) return ['/solicitacoes', id];
    const origin = this.municipe();
    return origin && !id ? ['/municipes', origin] : ['/solicitacoes'];
  });

  constructor() {
    effect(() => {
      const id = this.id();
      const workspace = this.workspace();
      if (this.editingId !== id) {
        this.editingId = id;
        this.hydrated = false;
        this.selectedCitizen.set(null);
        this.choosingCitizen.set(false);
      }
      if (id && workspace?.request.id === id && !this.hydrated) {
        this.hydrated = true;
        untracked(() => this.model.set(editorForm(workspace)));
        afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
      }
    });
    afterNextRender(() => this.heading()?.nativeElement.focus());
  }

  protected setAddress(enabled: boolean): void {
    this.model.update((model) => ({
      ...model,
      hasAddress: enabled,
      address: emptyPostalAddress(),
    }));
    afterNextRender(
      () => {
        if (enabled) this.addressFields()?.focus();
        else this.addAddressButton()?.nativeElement.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  protected selectCitizen(citizen: CitizenSummary | null): void {
    if (this.fields().submitting()) return;
    this.selectedCitizen.set(citizen);
    this.choosingCitizen.set(false);
    this.model.update((model) => ({ ...model, citizenId: citizen?.id ?? '' }));
    afterNextRender(
      () => {
        if (citizen) this.changeCitizenButton()?.nativeElement.focus({ preventScroll: true });
        else this.citizenPicker()?.focus();
      },
      { injector: this.injector },
    );
  }

  protected toggleCitizenSearch(): void {
    if (this.fields().submitting()) return;
    this.choosingCitizen.update((value) => !value);
    afterNextRender(
      () => {
        if (this.choosingCitizen()) this.citizenPicker()?.focus();
        else this.changeCitizenButton()?.nativeElement.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  protected useSuggestedDepartment(): void {
    const department = this.suggestedDepartment();
    if (!department) return;
    this.model.update((model) => ({ ...model, departmentId: department.id }));
    this.departmentSelect()?.nativeElement.focus({ preventScroll: true });
  }

  protected save(event: SubmitEvent): void {
    event.preventDefault();
    this.failure.set('');
    this.attempted.set(true);
    if (this.fields().invalid()) return;
    void submit(this.fields, async () => {
      try {
        const { hasAddress, address, ...model } = this.model();
        const existingDueAt = this.workspace()?.request.dueAt ?? '';
        const id = await this.service.save(this.id() ?? null, {
          ...model,
          address: hasAddress ? address : null,
          dueAt: model.dueAt === localDateTime(existingDueAt) ? existingDueAt : model.dueAt,
          citizenId: model.citizenId || null,
          patternId: model.patternId || null,
        });
        await this.router.navigate(['/solicitacoes', id]);
      } catch (error: unknown) {
        this.failure.set(
          error instanceof Error ? error.message : 'Não foi possível salvar a solicitação.',
        );
      }
    });
  }
}
