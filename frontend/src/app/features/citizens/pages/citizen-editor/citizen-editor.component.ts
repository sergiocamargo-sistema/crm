import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import { citizenSocialUrl } from '../../../../domain/citizen-social-links';
import { RegistrationDraftService } from '../../../../core/services/registration-draft.service';
import { AutosaveStatusComponent } from '../../../../shared/components/autosave-status/autosave-status.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { MentionEditorComponent } from '../../../../shared/components/mention-editor/mention-editor.component';
import { PostalAddressFieldsComponent } from '../../../../shared/components/postal-address-fields/postal-address-fields.component';
import { postalAddressSchema } from '../../../../shared/components/postal-address-fields/postal-address.schema';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  applyEach,
  disabled,
  email,
  form,
  FormField,
  maxLength,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { CitizenSearchComponent } from '../../../../shared/components/citizen-search/citizen-search.component';
import { CitizenCategoriesComponent } from '../../../../shared/components/citizen-categories/citizen-categories.component';
import { PhotoGalleryComponent } from '../../../../shared/components/photo-gallery/photo-gallery.component';
import { CabinetRatingComponent } from '../../../../shared/components/cabinet-rating/cabinet-rating.component';
import { BrazilianDateFieldComponent } from '../../../../shared/components/brazilian-date-field/brazilian-date-field.component';
import {
  emptyCitizenDraft,
  editableCitizenDraft,
  validCitizenBirthDate,
  validCitizenPhone,
  type CitizenAddressDraft,
} from '../../models/citizen-registration';
import { currentCitizenCalendarDate } from '../../models/citizen-birth-filters';
import { CitizenRegistrationService } from '../../services/citizen-registration.service';
import type { CitizenSummary } from '../../../../core/models/citizen-summary';

@Component({
  imports: [
    CheckboxOptionComponent,
    FeedbackMessageComponent,
    AutosaveStatusComponent,
    LoadingSpinnerComponent,
    MentionEditorComponent,
    PostalAddressFieldsComponent,
    AuthorizedRouteDirective,
    RouterLink,
    FormField,
    IconComponent,
    CitizenSearchComponent,
    CitizenCategoriesComponent,
    PhotoGalleryComponent,
    CabinetRatingComponent,
    BrazilianDateFieldComponent,
  ],
  providers: [CitizenRegistrationService, RegistrationDraftService],
  selector: 'app-citizen-editor',
  styleUrl: './citizen-editor.component.scss',
  templateUrl: './citizen-editor.component.html',
})
export class CitizenEditorComponent {
  protected readonly autosave = inject(RegistrationDraftService);
  protected readonly today = currentCitizenCalendarDate;
  protected readonly service = inject(CitizenRegistrationService);
  protected readonly state = this.service.store;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly id = computed(() => this.params().get('id') ?? undefined);
  protected readonly backLink = computed(() => {
    const id = this.id();
    return id && !this.state.notFound() ? ['/municipes', id] : ['/municipes'];
  });
  protected readonly backLabel = computed(() =>
    this.backLink().length > 1 ? 'Voltar à ficha' : 'Voltar aos munícipes',
  );
  protected readonly excludedReferrerIds = computed(() => {
    const id = this.id();
    return new Set(id ? [id] : []);
  });
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('pageTitle');
  private readonly errors = viewChild<ElementRef<HTMLElement>>('errorSummary');
  private readonly reviewPanel = viewChild<ElementRef<HTMLElement>>('reviewPanel');
  private readonly discardDialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('discardDialog');
  private readonly referrerPicker = viewChild<CitizenSearchComponent>('referrerPicker');
  private readonly removeReferrerButton =
    viewChild<ElementRef<HTMLButtonElement>>('removeReferrerButton');
  private readonly addPhotosButton = viewChild<ElementRef<HTMLButtonElement>>('addPhotosButton');
  protected readonly categoryControl = viewChild<CitizenCategoriesComponent>('categoryPicker');
  private discarded = false;
  private leaveResolver: ((discard: boolean) => void) | null = null;
  private leavePromise: Promise<boolean> | null = null;
  private readonly originalDraft = computed(() =>
    editableCitizenDraft(this.state.editingData()?.draft ?? emptyCitizenDraft()),
  );
  protected readonly model = linkedSignal(() => structuredClone(this.originalDraft()));
  private readonly registrationDraft = computed(() => ({
    ...this.model(),
    cra: this.model().documents.find((doc) => doc.type === 'cra')?.value ?? '',
    documents: this.model().documents.map(({ name, ...doc }) =>
      name.trim() ? { ...doc, name } : doc,
    ),
  }));
  protected readonly socialNetworks = computed(
    () => this.state.configuration()?.socialNetworks ?? [],
  );
  protected readonly socialNetworkLabels = computed(
    () => new Set(this.socialNetworks().map((network) => network.label)),
  );
  protected readonly attempted = signal(false);
  protected readonly referrer = linkedSignal(() => this.state.editingData()?.referrer ?? null);
  protected readonly reason = signal({ text: '' });
  protected readonly reasonForm = form(this.reason, (schema) => {
    required(schema.text, { message: 'Explique por que este é outro munícipe.' });
    maxLength(schema.text, 500, { message: 'Use até 500 caracteres na justificativa.' });
    validate(schema.text, ({ value }) =>
      value().trim().length < 3
        ? { kind: 'reason', message: 'Use pelo menos três caracteres na justificativa.' }
        : undefined,
    );
    disabled(schema, () => this.state.saving());
  });
  protected readonly fields = form(this.model, (schema) => {
    disabled(schema, () => this.state.saving() || !!this.state.savedId());
    required(schema.name, { message: 'Informe o nome do munícipe.' });
    maxLength(schema.name, 200, { message: 'Nome: use até 200 caracteres.' });
    validate(schema.name, ({ value }) =>
      value().trim() ? undefined : { kind: 'blank', message: 'Informe o nome do munícipe.' },
    );
    validate(schema.birthDate, ({ value }) =>
      validCitizenBirthDate(value(), currentCitizenCalendarDate())
        ? undefined
        : { kind: 'date', message: 'Informe uma data de nascimento válida, até hoje.' },
    );
    maxLength(schema.occupation, 120, { message: 'Profissão: use até 120 caracteres.' });
    maxLength(schema.observations, 20000, { message: 'Observações: use até 20.000 caracteres.' });
    applyEach(schema.phones, (phone) => {
      validate(phone.number, ({ value }) =>
        validCitizenPhone(value())
          ? undefined
          : { kind: 'phone', message: 'Telefone: informe de 8 a 15 dígitos.' },
      );
      maxLength(phone.label, 120, { message: 'Descrição do telefone: use até 120 caracteres.' });
    });
    applyEach(schema.emails, (item) => {
      email(item.address, { message: 'Informe um e-mail válido.' });
      maxLength(item.address, 254, { message: 'E-mail: use até 254 caracteres.' });
      maxLength(item.label, 120, { message: 'Descrição do e-mail: use até 120 caracteres.' });
    });
    applyEach(schema.socialLinks, (link) => {
      required(link.label, { message: 'Selecione a rede social.' });
      maxLength(link.url, 2048, { message: 'Link do perfil: use até 2.048 caracteres.' });
      validate(link.url, ({ value }) =>
        citizenSocialUrl(value()) === null
          ? {
              kind: 'social-url',
              message: 'Informe um link válido do perfil, como https://site.com/perfil.',
            }
          : undefined,
      );
    });
    applyEach(schema.documents, (doc) => {
      maxLength(doc.value, 100, { message: 'Documento: use até 100 caracteres.' });
      validate(doc.value, ({ value, valueOf }) =>
        valueOf(doc.type) === 'cra' && value().length > 60
          ? { kind: 'cra-length', message: 'CRA: use até 60 caracteres.' }
          : undefined,
      );
      maxLength(doc.name, 100, { message: 'Nome do documento: use até 100 caracteres.' });
      validate(doc.name, ({ value, valueOf }) =>
        valueOf(doc.type) === 'other' && !value().trim()
          ? { kind: 'document-name', message: 'Informe o nome do documento.' }
          : undefined,
      );
    });
    applyEach(schema.addresses, postalAddressSchema);
  });
  protected readonly dirty = computed(
    () =>
      JSON.stringify(this.model()) !== JSON.stringify(this.originalDraft()) ||
      !!this.fields.birthDate().getError('date-format') ||
      this.state.photosChanged(),
  );

  constructor() {
    afterNextRender(() => this.heading()?.nativeElement.focus());
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.attempted.set(false);
        this.reason.set({ text: '' });
        void this.loadEditor(id);
      });
    });
    effect(() => {
      if (this.id() || !this.autosave.ready()) return;
      const data = {
        kind: 'citizen' as const,
        form: this.registrationDraft(),
        photos: this.state.photos(),
        referrer: this.referrer(),
      };
      untracked(() => this.autosave.schedule(data));
    });
    effect(() => {
      this.model();
      untracked(() => this.service.clearReview());
    });
  }

  protected async loadEditor(id: string | undefined): Promise<void> {
    await this.service.load(id);
    if (id || this.id() || !this.state.configuration()) return;
    const restored = await this.autosave.open(
      { kind: 'citizen', slot: 'new' },
      {
        kind: 'citizen',
        form: this.registrationDraft(),
        photos: this.state.photos(),
        referrer: this.referrer(),
      },
      async (data) =>
        data.kind === 'citizen'
          ? { ...data, photos: await this.service.preparePhotos(data.photos) }
          : data,
    );
    if (restored?.kind === 'citizen') {
      this.model.set(editableCitizenDraft(restored.form));
      this.state.photos.set(restored.photos);
      this.referrer.set(restored.referrer);
    }
  }
  protected addPhone(): void {
    this.model.update((draft) => ({
      ...draft,
      phones: [
        ...draft.phones,
        { key: crypto.randomUUID(), number: '', label: '', whatsapp: false },
      ],
    }));
    this.focusLast('phone');
  }
  protected addEmail(): void {
    this.model.update((draft) => ({
      ...draft,
      emails: [...draft.emails, { key: crypto.randomUUID(), address: '', label: '' }],
    }));
    this.focusLast('email');
  }
  protected addSocialLink(): void {
    const network = this.socialNetworks()[0];
    if (!network || this.state.saving() || this.model().socialLinks.length >= 20) return;
    this.model.update((draft) => ({
      ...draft,
      socialLinks: [
        ...draft.socialLinks,
        { key: crypto.randomUUID(), label: network.label, icon: network.icon, url: '' },
      ],
    }));
    this.focusLast('social');
  }
  protected addAddress(): void {
    const address: CitizenAddressDraft = {
      key: crypto.randomUUID(),
      street: '',
      number: '',
      complement: '',
      neighborhood: '',
      city: '',
      state: '',
      postalCode: '',
      reference: '',
    };
    this.model.update((draft) => ({ ...draft, addresses: [...draft.addresses, address] }));
    this.focusLast('address');
  }
  protected addDocument(): void {
    this.model.update((draft) => ({
      ...draft,
      documents: [
        ...draft.documents,
        {
          key: crypto.randomUUID(),
          type: this.state.configuration()?.documentTypes[0]?.value ?? '',
          value: '',
          issuer: '',
          name: '',
        },
      ],
    }));
    this.focusLast('document');
  }
  protected removeItem(
    group: 'phones' | 'emails' | 'addresses' | 'documents' | 'socialLinks',
    key: string,
    trigger: HTMLElement,
  ): void {
    const container = trigger.closest('section');
    this.model.update((draft) => ({
      ...draft,
      [group]: draft[group].filter((item) => item.key !== key),
    }));
    afterNextRender(() => container?.querySelector<HTMLButtonElement>('.add-item')?.focus(), {
      injector: this.injector,
    });
  }
  protected primaryAddress(key: string): void {
    this.model.update((draft) => ({
      ...draft,
      addresses: [
        ...draft.addresses.filter((address) => address.key === key),
        ...draft.addresses.filter((address) => address.key !== key),
      ],
    }));
    afterNextRender(
      () =>
        this.heading()
          ?.nativeElement.closest('.activity-page')
          ?.querySelector<HTMLInputElement>('[data-editor-group="address"] input')
          ?.focus(),
      { injector: this.injector },
    );
  }
  protected setCategories(categories: readonly string[]): void {
    this.model.update((draft) => ({ ...draft, categories: [...categories] }));
  }
  protected selectReferrer(person: CitizenSummary): void {
    this.referrer.set(person);
    this.model.update((draft) => ({ ...draft, referrerId: person.id }));
    afterNextRender(() => this.removeReferrerButton()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
  protected removeReferrer(): void {
    this.referrer.set(null);
    this.model.update((draft) => ({ ...draft, referrerId: '' }));
    afterNextRender(() => this.referrerPicker()?.focus(), { injector: this.injector });
  }
  protected addPhotos(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.service.addPhotos(Array.from(input.files ?? []));
    input.value = '';
  }
  protected save(event: SubmitEvent): void {
    event.preventDefault();
    this.persist(false);
  }
  protected removePhoto(src: string): void {
    this.service.removePhoto(src);
    afterNextRender(() => this.addPhotosButton()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
  protected primaryPhoto(src: string): void {
    this.service.makePhotoPrimary(src);
    afterNextRender(() => this.addPhotosButton()?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
  protected confirmDistinct(): void {
    void submit(this.reasonForm, async () => {
      this.persist(true);
    });
  }
  private persist(confirm: boolean): void {
    if (this.state.saving() || this.categoryControl()?.busy() || (this.id() && !this.dirty()))
      return;
    this.attempted.set(true);
    if (this.fields().invalid()) {
      afterNextRender(() => this.errors()?.nativeElement.focus(), { injector: this.injector });
      return;
    }
    void submit(this.fields, async () => {
      if (!this.id()) {
        this.autosave.schedule({
          kind: 'citizen',
          form: this.registrationDraft(),
          photos: this.state.photos(),
          referrer: this.referrer(),
        });
        if (!(await this.autosave.flush())) return;
      }
      const id = await this.service.save(
        this.id(),
        this.registrationDraft(),
        confirm ? this.reason().text : undefined,
        this.id() ? undefined : this.autosave.confirmation(),
      );
      if (id) {
        this.autosave.completed();
        await this.router.navigate(['/municipes', id]);
      } else
        afterNextRender(
          () => (this.state.review() ? this.reviewPanel() : this.errors())?.nativeElement.focus(),
          { injector: this.injector },
        );
    });
  }
  private focusLast(group: string): void {
    afterNextRender(
      () => {
        const items = this.heading()
          ?.nativeElement.closest('.activity-page')
          ?.querySelectorAll<HTMLElement>(`[data-editor-group="${group}"]`);
        items
          ?.item(items.length - 1)
          ?.querySelector<HTMLInputElement>('input')
          ?.focus();
      },
      { injector: this.injector },
    );
  }
  protected async draftDiscarded(): Promise<void> {
    this.discarded = true;
    await this.router.navigate(this.backLink());
  }
  canLeave(): boolean | Promise<boolean> {
    if (this.discarded) return true;
    if (this.state.saving() || this.categoryControl()?.busy()) return false;
    if (this.state.savedId() || !this.dirty()) return true;
    if (!this.id()) {
      if (this.autosave.loading()) return false;
      this.autosave.schedule({
        kind: 'citizen',
        form: this.registrationDraft(),
        photos: this.state.photos(),
        referrer: this.referrer(),
      });
      return this.autosave.flush();
    }
    if (!this.leavePromise) {
      this.leavePromise = new Promise((resolve) => {
        this.leaveResolver = resolve;
      });
      this.discardDialog().nativeElement.returnValue = 'keep';
      this.discardDialog().nativeElement.showModal();
    }
    return this.leavePromise;
  }
  protected resolveLeave(): void {
    this.leaveResolver?.(this.discardDialog().nativeElement.returnValue === 'discard');
    this.leaveResolver = null;
    this.leavePromise = null;
  }
  protected setCommunicationOptOut(value: boolean): void {
    if (this.state.saving() || this.state.savedId()) return;
    this.model.update((draft) => ({ ...draft, whatsappCommunicationsOptOut: value }));
  }
}
