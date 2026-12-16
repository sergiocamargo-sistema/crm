import { FeedbackMessageComponent } from '../../../../shared/components/feedback-message/feedback-message.component';
import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { form, FormField, maxLength, validate } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type {
  AddressReviewField,
  CitizenAddressReviewItem,
} from '../../../../domain/contracts/citizen-address-review';
import {
  emptyPostalAddress,
  type PostalAddress,
} from '../../../../domain/contracts/postal-address';
import { formatPostalAddress, postalCodeDigits } from '../../../../domain/postal-address';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { PageLoaderComponent } from '../../../../shared/components/page-loader/page-loader.component';
import { PostalAddressFieldsComponent } from '../../../../shared/components/postal-address-fields/postal-address-fields.component';
import { ToastComponent } from '../../../../shared/components/toast/toast.component';
import type { PostalStreetSuggestion } from '../../../../shared/repositories/postal-code.repository';
import { CitizenAddressReviewService } from '../../services/citizen-address-review.service';

const defaultCepSearch = { city: 'São José dos Campos', state: 'SP' };

const fieldLabels: Record<AddressReviewField, string> = {
  street: 'Logradouro',
  neighborhood: 'Bairro',
  city: 'Cidade',
  state: 'UF',
  postalCode: 'CEP',
};

@Component({
  selector: 'app-citizen-address-review',
  imports: [
    FeedbackMessageComponent,
    RouterLink,
    IconComponent,
    ManagementDialogComponent,
    PostalAddressFieldsComponent,
    LoadingSpinnerComponent,
    FormField,
    PageLoaderComponent,
    ToastComponent,
  ],
  providers: [CitizenAddressReviewService],
  templateUrl: './citizen-address-review.component.html',
  styleUrl: './citizen-address-review.component.scss',
})
export class CitizenAddressReviewComponent {
  protected readonly review = inject(CitizenAddressReviewService);
  protected readonly state = this.review.state;
  protected readonly pages = this.review.pages;
  protected readonly editing = signal<CitizenAddressReviewItem | null>(null);
  protected readonly attempted = signal(false);
  protected readonly cepSearchOpen = signal(false);
  protected readonly searchCriteria = signal({ ...defaultCepSearch, street: '' });
  protected readonly searchFields = form(this.searchCriteria, (fields) => {
    maxLength(fields.street, 300);
    maxLength(fields.city, 300);
    maxLength(fields.state, 2);
  });
  protected readonly notice = signal('');
  protected readonly noticeId = signal(0);
  protected readonly draft = signal(emptyPostalAddress());
  protected readonly fields = form(this.draft, (fields) => {
    for (const key of Object.keys(emptyPostalAddress()) as (keyof PostalAddress)[])
      maxLength(fields[key], 300, { message: 'Use até 300 caracteres.' });
    validate(fields.postalCode, ({ value }) =>
      value().trim() && !postalCodeDigits(value())
        ? { kind: 'postalCode', message: 'Informe um CEP com oito dígitos.' }
        : undefined,
    );
    validate(fields.state, ({ value }) =>
      value().trim() && !/^[a-z]{2}$/iu.test(value().trim())
        ? { kind: 'state', message: 'Informe a sigla da UF com duas letras.' }
        : undefined,
    );
  });
  protected readonly changed = computed(() => {
    const original = this.editing()?.address;
    return (
      !!original &&
      Object.entries(this.draft()).some(
        ([key, value]) => value !== original[key as keyof PostalAddress],
      )
    );
  });
  protected readonly hasPostalCode = computed(() => !!postalCodeDigits(this.draft().postalCode));
  protected readonly dialog = viewChild.required(ManagementDialogComponent);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly searchStreet = viewChild<ElementRef<HTMLInputElement>>('searchStreet');
  private readonly injector = inject(Injector);

  constructor() {
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
  }

  protected missingLabel(item: CitizenAddressReviewItem): string {
    return item.missingFields.map((field) => fieldLabels[field]).join(', ');
  }

  protected formatAddress(address: Partial<PostalAddress>): string {
    return formatPostalAddress({ ...emptyPostalAddress(), ...address });
  }

  protected formatSuggestion({
    street,
    neighborhood,
    city,
    state,
  }: PostalStreetSuggestion): string {
    return formatPostalAddress({ ...emptyPostalAddress(), street, neighborhood, city, state });
  }

  protected open(item: CitizenAddressReviewItem, trigger: HTMLElement): void {
    this.review.clearSuggestions();
    this.state.saveError.set('');
    this.attempted.set(false);
    this.cepSearchOpen.set(false);
    this.searchFields().reset({ ...defaultCepSearch, street: item.address.street });
    this.editing.set(item);
    this.fields().reset({ ...item.address });
    this.dialog().open(trigger);
  }

  protected close(): void {
    this.review.clearSuggestions();
    this.cepSearchOpen.set(false);
    this.editing.set(null);
  }

  protected toggleCepSearch(): void {
    if (this.cepSearchOpen()) {
      this.cepSearchOpen.set(false);
      this.review.clearSuggestions();
      return;
    }
    if (!this.searchFields.street().dirty()) {
      this.searchCriteria.update((criteria) => ({ ...criteria, street: this.draft().street }));
    }
    this.cepSearchOpen.set(true);
    if (this.searchCriteria().street.trim().length >= 3) {
      this.searchCep();
    } else if (this.hasPostalCode()) {
      void this.review.suggest(this.draft(), 'cep');
    } else {
      afterNextRender(() => this.searchStreet()?.nativeElement.focus({ preventScroll: true }), {
        injector: this.injector,
      });
    }
  }

  protected searchCep(event?: Event): void {
    event?.preventDefault();
    if (this.state.saving() || this.state.lookupPending()) return;
    void this.review.suggest({ ...this.draft(), ...this.searchCriteria() }, 'street');
  }

  protected useSuggestion(suggestion: PostalStreetSuggestion): void {
    this.draft.update((address) => ({
      ...address,
      postalCode: suggestion.postalCode,
      street: suggestion.street || address.street,
      neighborhood: suggestion.neighborhood || address.neighborhood,
      city: suggestion.city,
      state: suggestion.state,
    }));
    this.review.clearSuggestions();
    this.cepSearchOpen.set(false);
    this.dialog().focusInitial();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.attempted.set(true);
    const item = this.editing();
    if (!item || !this.changed() || this.fields().invalid()) return;
    this.review.clearSuggestions();
    if (!(await this.review.save(item, this.draft()))) return;
    this.notice.set('Endereço atualizado.');
    this.noticeId.update((id) => id + 1);
    this.dialog().closeAfterSuccess();
  }
}
