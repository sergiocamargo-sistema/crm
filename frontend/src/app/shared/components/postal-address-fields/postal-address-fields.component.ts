import { Component, ElementRef, input, viewChild } from '@angular/core';
import { FormField, type FieldTree } from '@angular/forms/signals';
import type { PostalAddress } from '../../../domain/contracts/postal-address';

type AddressFields = { readonly [K in keyof PostalAddress]: FieldTree<string> };

@Component({
  selector: 'app-postal-address-fields',
  imports: [FormField],
  templateUrl: './postal-address-fields.component.html',
  styleUrl: './postal-address-fields.component.scss',
})
export class PostalAddressFieldsComponent {
  readonly fields = input.required<AddressFields>();
  readonly inputIdPrefix = input.required<string>();
  readonly attempted = input(false);
  private readonly firstInput = viewChild.required<ElementRef<HTMLInputElement>>('streetInput');
  focus(): void {
    this.firstInput().nativeElement.focus({ preventScroll: true });
  }
}
