import { Component, computed, ElementRef, input, model, output, viewChild } from '@angular/core';
import { type FormValueControl, transformedValue } from '@angular/forms/signals';
import { IconComponent } from '../icon/icon.component';

function formatDate(value: string): string {
  return value.split('-').reverse().join('/');
}

@Component({
  selector: 'app-brazilian-date-field',
  imports: [IconComponent],
  templateUrl: './brazilian-date-field.component.html',
  styleUrl: './brazilian-date-field.component.scss',
})
export class BrazilianDateFieldComponent implements FormValueControl<string> {
  readonly value = model('');
  readonly controlId = input.required<string>();
  readonly label = input.required<string>();
  readonly hideLabel = input(false);
  readonly autocomplete = input('');
  readonly latestDate = input('');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly touched = input(false);
  readonly touch = output<void>();
  private readonly textInput = viewChild.required<ElementRef<HTMLInputElement>>('textInput');

  protected readonly rawValue = transformedValue(this.value, {
    parse: (raw) => {
      if (!raw) return { value: '' };
      const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(raw);
      if (parts && parts[3] !== '0000') {
        const [, day, month, year] = parts;
        const iso = `${year}-${month}-${day}`;
        const date = new Date(`${iso}T00:00:00Z`);
        if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso)
          return { value: iso };
      }
      return {
        error: { kind: 'date-format', message: 'Informe uma data válida no formato DD/MM/AAAA.' },
      };
    },
    format: formatDate,
  });
  protected readonly parseMessage = computed(() =>
    this.touched() ? this.rawValue.parseErrors()[0]?.message : undefined,
  );

  focus(options?: FocusOptions): void {
    this.textInput().nativeElement.focus(options);
  }

  protected enterDate(input: HTMLInputElement): void {
    const raw = input.value;
    const value = /^\d{4}-\d{2}-\d{2}$/u.test(raw)
      ? formatDate(raw)
      : raw.replace(/^(\d{2})(\d{2})(\d{4})$/u, '$1/$2/$3');
    if (value !== raw) input.value = value;
    this.rawValue.set(value);
  }

  protected selectDate(iso: string): void {
    this.rawValue.set(formatDate(iso));
    this.touch.emit();
  }

  protected openCalendar(picker: HTMLInputElement): void {
    if (typeof picker.showPicker === 'function') {
      picker.showPicker();
    } else {
      picker.click();
    }
  }
}
