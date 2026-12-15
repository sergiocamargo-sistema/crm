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

  protected enterDate(input: HTMLInputElement, event: Event): void {
    const typing = event instanceof InputEvent ? event : null;
    if (typing?.isComposing) return;
    const raw = input.value;
    const start = input.selectionStart ?? raw.length;
    const end = input.selectionEnd ?? start;
    const deleting = typing?.inputType.startsWith('delete') ?? false;
    const iso = /^\d{4}-\d{2}-\d{2}$/u.test(raw);
    const digits = raw.replace(/\D/gu, '').slice(0, 8);
    const value = iso
      ? formatDate(raw)
      : digits.slice(0, 2) +
        (digits.length > 2 || (!deleting && digits.length === 2) ? '/' : '') +
        digits.slice(2, 4) +
        (digits.length > 4 || (!deleting && digits.length === 4) ? '/' : '') +
        digits.slice(4);
    const caret = (offset: number): number => {
      if (iso) return value.length;
      const count = raw.slice(0, offset).replace(/\D/gu, '').length;
      let found = 0;
      let position = 0;
      while (position < value.length && found < count) {
        if (/\d/u.test(value[position])) found++;
        position++;
      }
      if ((!deleting || typing?.inputType === 'deleteContentForward') && value[position] === '/')
        position++;
      return position;
    };
    input.value = value;
    this.rawValue.set(value);
    input.setSelectionRange(caret(start), caret(end));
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
