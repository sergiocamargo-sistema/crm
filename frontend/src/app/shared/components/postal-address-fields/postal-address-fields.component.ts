import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { FormField, type FieldTree } from '@angular/forms/signals';
import type { PostalAddress } from '../../../domain/contracts/postal-address';
import { IconComponent } from '../icon/icon.component';
import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';
import { PostalCodeLookupService } from '../../services/postal-code-lookup.service';
import { postalCodeDigits } from '../../../domain/postal-address';

type AddressFields = { readonly [K in keyof PostalAddress]: FieldTree<string> };
const autofillFields = ['street', 'neighborhood', 'city', 'state'] as const;

@Component({
  selector: 'app-postal-address-fields',
  imports: [FormField, IconComponent, LoadingSpinnerComponent],
  providers: [PostalCodeLookupService],
  templateUrl: './postal-address-fields.component.html',
  styleUrl: './postal-address-fields.component.scss',
})
export class PostalAddressFieldsComponent {
  readonly fields = input.required<AddressFields>();
  readonly inputIdPrefix = input.required<string>();
  readonly attempted = input(false);
  readonly busy = input(false);
  readonly lookupEnabled = input(true);
  private readonly edits = { street: 0, neighborhood: 0, city: 0, state: 0 };
  private readonly lookup = inject(PostalCodeLookupService);
  protected readonly lookupState = this.lookup.state.snapshot;
  protected readonly canLookup = computed(() => {
    const field = this.fields().postalCode();
    return (
      this.lookupEnabled() &&
      !!postalCodeDigits(field.value()) &&
      !field.disabled() &&
      !field.readonly() &&
      !this.busy() &&
      !this.lookupState().loading
    );
  });
  private readonly firstInput = viewChild.required<ElementRef<HTMLInputElement>>('postalCodeInput');

  constructor() {
    effect(() => {
      const fields = this.fields();
      const field = fields.postalCode();
      const cep = field.value();
      const unavailable = field.disabled() || field.readonly() || this.busy();
      untracked(() => this.lookup.retainContext(fields, cep, unavailable));
    });
  }

  protected onPostalCodeInput(event: Event): void {
    void this.lookupAddress((event.target as HTMLInputElement).value);
  }

  protected onAddressInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    for (const key of autofillFields)
      if (input.id === `${this.inputIdPrefix()}-${key}`) this.edits[key]++;
  }

  protected async lookupAddress(value = this.fields().postalCode().value()): Promise<void> {
    const fields = this.fields();
    if (
      !this.lookupEnabled() ||
      this.busy() ||
      fields.postalCode().disabled() ||
      fields.postalCode().readonly()
    )
      return;
    const before = Object.fromEntries(autofillFields.map((key) => [key, fields[key]().value()]));
    const edits = { ...this.edits };
    const result = await this.lookup.lookup(value, fields);
    if (
      !result ||
      this.busy() ||
      fields.postalCode().disabled() ||
      fields.postalCode().readonly() ||
      this.fields() !== fields ||
      postalCodeDigits(fields.postalCode().value()) !== postalCodeDigits(value)
    )
      return;
    for (const key of autofillFields) {
      const field = fields[key]();
      if (
        result[key] &&
        this.edits[key] === edits[key] &&
        field.value() === before[key] &&
        !field.disabled() &&
        !field.readonly()
      ) {
        field.value.set(result[key]);
        field.markAsDirty();
      }
    }
    fields.postalCode().value.set(result.postalCode);
    fields.postalCode().markAsDirty();
  }

  focus(): void {
    this.firstInput().nativeElement.focus({ preventScroll: true });
  }
}
