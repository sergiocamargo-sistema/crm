import { Component, input, output } from '@angular/core';

/** Opção de seleção nativa extraída do seletor compartilhado de categorias. */
@Component({
  selector: 'app-checkbox-option',
  templateUrl: './checkbox-option.component.html',
  styleUrl: './checkbox-option.component.scss',
})
export class CheckboxOptionComponent {
  readonly checked = input(false);
  readonly disabled = input(false);
  readonly checkedChange = output<boolean>();
  protected onChange(event: Event): void {
    if (!this.disabled()) this.checkedChange.emit((event.target as HTMLInputElement).checked);
  }
}
