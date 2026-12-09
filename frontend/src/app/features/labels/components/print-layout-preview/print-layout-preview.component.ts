import { Component, computed, input, output, signal } from '@angular/core';
import { composeLabelRows, labelFormatError } from '../../models/label-layout';
import type { LabelJob } from '../../models/label-print';

type MarginHandle = 'left' | 'top' | 'right' | 'bottom';
export type PrintDragHandle = MarginHandle | 'content';

@Component({
  selector: 'app-print-layout-preview',
  templateUrl: './print-layout-preview.component.html',
  styleUrl: './print-layout-preview.component.scss',
})
export class PrintLayoutPreviewComponent {
  readonly job = input.required<LabelJob>();
  readonly move = output<{ handle: PrintDragHandle; x: number; y: number }>();
  protected readonly page = signal(0);
  protected readonly handles = computed<readonly MarginHandle[]>(() =>
    this.job().medium === 'envelope' ? ['left', 'top', 'right', 'bottom'] : ['left', 'top'],
  );
  protected readonly labels = {
    left: 'Margem esquerda',
    top: 'Margem superior',
    right: 'Margem direita',
    bottom: 'Margem inferior',
  };
  protected readonly valid = computed(() => {
    const { format, offsetX, offsetY } = this.job();
    return !labelFormatError(format, offsetX, offsetY);
  });
  protected readonly pages = computed(() => {
    if (!this.valid()) return 1;
    const { format, recipients, copies, startAt } = this.job();
    return Math.max(
      1,
      Math.ceil((recipients.length * copies + startAt - 1) / (format.rows * format.columns)) || 1,
    );
  });
  protected readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  protected readonly cells = computed(() => {
    if (!this.valid()) return [];
    const { format, recipients, copies, startAt, template } = this.job();
    const capacity = format.columns * format.rows;
    return Array.from({ length: capacity }, (_, index) => {
      const ordinal = this.currentPage() * capacity + index - startAt + 1;
      const recipient = ordinal >= 0 ? recipients[Math.floor(ordinal / copies)] : undefined;
      return {
        x: (index % format.columns) * (format.width + format.gapX),
        y: Math.floor(index / format.columns) * (format.height + format.gapY),
        rows: recipient ? composeLabelRows(recipient, template) : [],
      };
    });
  });
  protected readonly grid = computed(() => {
    const { format, offsetX, offsetY } = this.job();
    return {
      x: format.left + offsetX,
      y: format.top + offsetY,
      width: format.width * format.columns + format.gapX * (format.columns - 1),
      height: format.height * format.rows + format.gapY * (format.rows - 1),
    };
  });
  private drag?: { id: number; handle: PrintDragHandle; scale: number; x: number; y: number };

  protected previous(): void {
    this.page.set(Math.max(0, this.currentPage() - 1));
  }
  protected next(): void {
    this.page.set(Math.min(this.pages() - 1, this.currentPage() + 1));
  }

  protected start(event: PointerEvent, handle: PrintDragHandle, paper: HTMLElement): void {
    if (!event.isPrimary || event.button !== 0 || this.drag) return;
    const target = event.currentTarget as HTMLElement;
    const scale = paper.getBoundingClientRect().width / this.job().format.paperWidth;
    if (scale <= 0) return;
    target.setPointerCapture(event.pointerId);
    this.drag = { id: event.pointerId, handle, scale, x: event.clientX, y: event.clientY };
  }

  protected update(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const x = Math.trunc(((event.clientX - drag.x) / drag.scale) * 10) / 10;
    const y = Math.trunc(((event.clientY - drag.y) / drag.scale) * 10) / 10;
    if (!x && !y) return;
    drag.x += x * drag.scale;
    drag.y += y * drag.scale;
    this.move.emit({ handle: drag.handle, x, y });
  }

  protected end(event: PointerEvent): void {
    if (event.pointerId === this.drag?.id) this.drag = undefined;
  }

  protected nudge(event: KeyboardEvent, handle: PrintDragHandle): void {
    const step = event.shiftKey ? 5 : 1;
    const x = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const y = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!x && !y) return;
    event.preventDefault();
    this.move.emit({ handle, x, y });
  }
}
