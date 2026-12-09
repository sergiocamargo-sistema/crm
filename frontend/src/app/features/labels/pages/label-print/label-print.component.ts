import { ManagementDialogComponent } from '../../../../shared/components/management-dialog/management-dialog.component';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { PrintCorrectionListService } from '../../services/print-correction-list.service';
import { Location } from '@angular/common';
import { LoadingSpinnerComponent } from '../../../../shared/components/loading-spinner/loading-spinner.component';
import {
  PrintLayoutPreviewComponent,
  type PrintDragHandle,
} from '../../components/print-layout-preview/print-layout-preview.component';
import { ENVELOPE_SIZES, INITIAL_ENVELOPE, envelopeFormat } from '../../models/envelope-layout';
import { AuthorizedRouteDirective } from '../../../../shared/directives/authorized-route.directive';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import {
  type LabelConfiguration,
  LABEL_FIELDS,
  type LabelField,
  type LabelFormat,
  type LabelJob,
  type LabelTemplate,
} from '../../models/label-print';
import { labelFormatError, labelJobError, missingPrintFields } from '../../models/label-layout';
import { LabelPrintService } from '../../services/label-print.service';

interface EditorState {
  medium: 'label' | 'envelope';
  envelope: typeof INITIAL_ENVELOPE;
  formatId: string;
  formatSearch: string;
  templateId: string;
  template: LabelTemplate;
  custom: LabelFormat;
  continuousWidth: number;
  continuousHeight: number;
  copies: number;
  startAt: number;
  offsetX: number;
  offsetY: number;
  guides: boolean;
  newField: LabelField;
}
interface Preview {
  readonly url: string;
  readonly safeUrl: SafeResourceUrl;
  readonly pages: number;
  readonly labels: number;
  readonly key: string;
}
const initialEditor = (configuration: LabelConfiguration): EditorState => ({
  medium: 'label',
  envelope: { ...INITIAL_ENVELOPE },
  formatId: configuration.defaultFormatId,
  formatSearch: '',
  templateId: configuration.defaultTemplate.id,
  template: { ...configuration.defaultTemplate, blocks: [...configuration.defaultTemplate.blocks] },
  custom: { ...configuration.customFormatDraft },
  continuousWidth: 0,
  continuousHeight: 0,
  copies: 1,
  startAt: 1,
  offsetX: 0,
  offsetY: 0,
  guides: false,
  newField: 'phone',
});
const normalizeCode = (value: string): string =>
  value.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]/gu, '');

@Component({
  imports: [
    AuthorizedRouteDirective,
    FormField,
    RouterLink,
    IconComponent,
    LoadingSpinnerComponent,
    PrintLayoutPreviewComponent,
    ManagementDialogComponent,
    CheckboxOptionComponent,
  ],
  selector: 'app-label-print',
  styleUrl: './label-print.component.scss',
  templateUrl: './label-print.component.html',
})
export class LabelPrintComponent {
  readonly municipes = input('');
  private readonly navigationState = (inject(Router).currentNavigation()?.extras.state ??
    inject(Location).getState()) as { printRecipientIds?: unknown } | null;
  protected readonly selection = computed(() => {
    const legacy = this.municipes();
    if (legacy)
      return legacy
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    const ids = this.navigationState?.printRecipientIds;
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === 'string' && !!id)
      : [];
  });
  protected readonly retry = signal(0);
  protected readonly envelopeSizes = ENVELOPE_SIZES;
  protected readonly envelopeMeasurements = [
    { key: 'width', label: 'Largura' },
    { key: 'height', label: 'Altura' },
    { key: 'left', label: 'Margem esquerda' },
    { key: 'top', label: 'Margem superior' },
    { key: 'right', label: 'Margem direita' },
    { key: 'bottom', label: 'Margem inferior' },
  ] as const;
  private readonly service = inject(LabelPrintService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('pageTitle');
  private readonly pdfFrame = viewChild<ElementRef<HTMLIFrameElement>>('pdfFrame');
  protected readonly configuration = this.service.configurationStore.state;
  protected readonly model = signal<EditorState>(initialEditor(this.configuration()));
  protected readonly editorForm = form(this.model);
  protected readonly fields = LABEL_FIELDS;
  protected readonly formatChoices = computed(() => {
    const query = normalizeCode(this.model().formatSearch);
    const selected = this.model().formatId;
    return this.configuration().formats.filter(
      (format) => format.id === selected || normalizeCode(format.name).includes(query),
    );
  });
  protected readonly selectedFormat = computed(() =>
    this.configuration().formats.find((format) => format.id === this.model().formatId),
  );
  protected readonly format = computed<LabelFormat>(() => {
    const state = this.model();
    if (state.medium === 'envelope') return envelopeFormat(state.envelope);
    const selected = this.selectedFormat();
    if (state.formatId === 'custom' || selected?.origin === 'custom') return state.custom;
    if (!selected) return this.configuration().customFormatDraft;
    if (!selected.paperWidth || !selected.paperHeight)
      return {
        ...selected,
        paperWidth: state.continuousWidth,
        paperHeight: state.continuousHeight,
      };
    return selected;
  });
  protected readonly paperRequired = computed(
    () => !!this.selectedFormat() && !this.selectedFormat()?.paperWidth,
  );
  protected readonly isCustom = computed(
    () => this.model().formatId === 'custom' || this.selectedFormat()?.origin === 'custom',
  );
  protected readonly corrections = inject(PrintCorrectionListService);
  protected readonly reviewStatus = signal('');
  protected readonly reviewTab = signal<'current' | 'saved'>('current');
  protected readonly reviewSelection = signal<ReadonlySet<string>>(new Set());
  private readonly acceptedMissingFields = signal<ReadonlyMap<string, string>>(new Map());
  private readonly excluded = signal<ReadonlySet<string>>(new Set());
  protected readonly preparation = this.service.observeRecipients(this.selection, this.retry);
  protected readonly recipients = computed(() =>
    this.preparation.state().filter((person) => !this.excluded().has(person.id)),
  );
  protected readonly job = computed<LabelJob>(() => {
    const state = this.model();
    return {
      medium: state.medium,
      recipients: this.recipients(),
      allowIncompleteIds: this.fieldProblems()
        .filter((person) => this.acceptsMissing(person))
        .map(({ id }) => id),
      template: state.template,
      format: this.format(),
      copies: state.copies,
      startAt: state.medium === 'envelope' ? 1 : state.startAt,
      offsetX: state.medium === 'envelope' ? 0 : state.offsetX,
      offsetY: state.medium === 'envelope' ? 0 : state.offsetY,
      guides: state.guides,
    };
  });
  private readonly generationKey = computed(() => JSON.stringify(this.job()));
  protected readonly validationError = computed(
    () =>
      this.preparation.error() ||
      (this.model().medium === 'envelope' &&
      [this.model().envelope.right, this.model().envelope.bottom].some((margin) => margin < 0)
        ? 'Informe margens não negativas.'
        : this.model().medium === 'label' &&
            !this.selectedFormat() &&
            this.model().formatId !== 'custom'
          ? 'Selecione um formato disponível.'
          : labelJobError(this.job())),
  );
  protected readonly fieldProblems = computed(() =>
    this.preparation.state().flatMap((person) => {
      const fields = missingPrintFields(person, this.model().template);
      return fields.length ? [{ id: person.id, name: person.name, fields: fields.join(', ') }] : [];
    }),
  );
  protected readonly pendingProblems = computed(() =>
    this.fieldProblems().filter(
      (person) => !this.excluded().has(person.id) && !this.acceptsMissing(person),
    ),
  );
  protected readonly reviewCount = computed(
    () => this.fieldProblems().filter(({ id }) => this.reviewSelection().has(id)).length,
  );
  protected readonly preview = signal<Preview | null>(null);
  protected readonly generating = signal(false);
  protected readonly failure = signal('');
  protected readonly status = signal('');
  protected readonly dimensions = [
    { key: 'paperWidth', label: 'Largura da folha (mm)' },
    { key: 'paperHeight', label: 'Altura da folha (mm)' },
    { key: 'width', label: 'Largura da etiqueta (mm)' },
    { key: 'height', label: 'Altura da etiqueta (mm)' },
    { key: 'left', label: 'Margem esquerda (mm)' },
    { key: 'top', label: 'Margem superior (mm)' },
    { key: 'gapX', label: 'Espaço horizontal (mm)' },
    { key: 'gapY', label: 'Espaço vertical (mm)' },
    { key: 'columns', label: 'Colunas' },
    { key: 'rows', label: 'Linhas' },
  ] as const;
  private alive = true;

  constructor() {
    afterNextRender(() => this.heading().nativeElement.focus({ preventScroll: true }));
    effect(() => {
      const key = this.generationKey();
      const preview = untracked(this.preview);
      this.failure.set('');
      if (preview && preview.key !== key) {
        URL.revokeObjectURL(preview.url);
        this.preview.set(null);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      const preview = this.preview();
      if (preview) URL.revokeObjectURL(preview.url);
    });
  }
  protected chooseEnvelope(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    const size = ENVELOPE_SIZES.find((item) => item.id === id);
    this.model.update((value) => ({
      ...value,
      envelope: size
        ? {
            ...INITIAL_ENVELOPE,
            size: id,
            width: size.width,
            height: size.height,
            left: Math.round(size.width * 0.38),
            top: Math.round(size.height * 0.45),
          }
        : { ...value.envelope, size: 'custom' },
    }));
  }

  protected moveLayout({ handle, x, y }: { handle: PrintDragHandle; x: number; y: number }): void {
    const { format, offsetX, offsetY } = this.job();
    if (labelFormatError(format, offsetX, offsetY)) return;
    const clamp = (value: number, min: number, max: number) =>
      Math.min(Math.max(value, min), Math.max(min, max));
    this.model.update((value) => {
      if (value.medium === 'envelope') {
        const envelope = { ...value.envelope };
        const minimum = value.template.padding * 2 + 5;
        if (handle === 'content') {
          const dx = clamp(x, -envelope.left, envelope.right);
          const dy = clamp(y, -envelope.top, envelope.bottom);
          envelope.left += dx;
          envelope.right -= dx;
          envelope.top += dy;
          envelope.bottom -= dy;
        } else {
          const horizontal = handle === 'left' || handle === 'right';
          const available = horizontal ? format.width : format.height;
          const delta = horizontal ? x : y;
          const signed = handle === 'right' || handle === 'bottom' ? -delta : delta;
          envelope[handle] += clamp(signed, -envelope[handle], Math.max(0, available - minimum));
        }
        return { ...value, envelope };
      }
      const gridWidth = format.columns * format.width + (format.columns - 1) * format.gapX;
      const gridHeight = format.rows * format.height + (format.rows - 1) * format.gapY;
      return {
        ...value,
        offsetX: clamp(
          offsetX + (handle === 'top' ? 0 : x),
          -format.left,
          format.paperWidth - format.left - gridWidth,
        ),
        offsetY: clamp(
          offsetY + (handle === 'left' ? 0 : y),
          -format.top,
          format.paperHeight - format.top - gridHeight,
        ),
      };
    });
  }

  protected chooseFormat(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    const format = this.configuration().formats.find((item) => item.id === id);
    if (format?.origin === 'custom')
      this.model.update((value) => ({ ...value, custom: { ...format }, startAt: 1 }));
    else this.model.update((value) => ({ ...value, startAt: 1 }));
  }
  protected customizeFormat(): void {
    const format = this.format();
    this.model.update((value) => ({
      ...value,
      formatId: 'custom',
      custom: {
        ...format,
        id: 'custom',
        version: 0,
        origin: 'custom',
        name: `Cópia de ${format.name}`.slice(0, 80),
        source: '',
      },
    }));
  }
  protected chooseTemplate(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    const template = this.configuration().templates.find((item) => item.id === id);
    if (template)
      this.model.update((value) => ({
        ...value,
        template: {
          ...template,
          blocks: template.blocks.map((block) => ({
            ...block,
            joinPrevious: block.joinPrevious ?? false,
          })),
        },
      }));
  }
  protected addField(): void {
    if (this.model().template.blocks.length >= 20) return;
    this.model.update((value) => ({
      ...value,
      template: {
        ...value.template,
        blocks: [
          ...value.template.blocks,
          {
            id: crypto.randomUUID(),
            field: value.newField,
            text: '',
            bold: false,
            joinPrevious: false,
          },
        ],
      },
    }));
  }
  protected moveField(index: number, direction: number): void {
    const next = index + direction;
    const length = this.model().template.blocks.length;
    if (next < 0 || next >= length) return;
    this.model.update((value) => {
      const blocks = [...value.template.blocks];
      [blocks[index], blocks[next]] = [blocks[next], blocks[index]];
      return { ...value, template: { ...value.template, blocks } };
    });
  }
  protected removeField(id: string): void {
    this.model.update((value) => ({
      ...value,
      template: {
        ...value.template,
        blocks: value.template.blocks.filter((block) => block.id !== id),
      },
    }));
  }
  protected saveTemplate(asNew: boolean): void {
    void this.act(async () => {
      const saved = await this.service.saveTemplate(this.model().template, asNew);
      this.model.update((value) => ({ ...value, templateId: saved.id, template: saved }));
      this.status.set('Modelo salvo.');
    });
  }
  protected saveFormat(): void {
    void this.act(async () => {
      const saved = await this.service.saveFormat(this.format());
      this.model.update((value) => ({ ...value, formatId: saved.id, custom: saved }));
      this.status.set('Formato salvo.');
    });
  }
  protected exclude(id: string): void {
    this.excluded.update((values) => new Set([...values, id]));
  }
  private acceptsMissing(person: { id: string; fields: string }): boolean {
    return this.acceptedMissingFields().get(person.id) === person.fields;
  }

  protected openReview(dialog: ManagementDialogComponent, trigger: HTMLElement): void {
    this.reviewTab.set(
      this.fieldProblems().length || !this.corrections.contacts().length ? 'current' : 'saved',
    );
    this.reviewStatus.set('');
    this.reviewSelection.set(
      new Set(
        this.fieldProblems()
          .filter((person) => !this.excluded().has(person.id) && this.acceptsMissing(person))
          .map(({ id }) => id),
      ),
    );
    dialog.open(trigger);
  }

  protected selectForPrint(id: string, checked: boolean): void {
    this.reviewSelection.update((previous) => {
      const selection = new Set(previous);
      if (checked) selection.add(id);
      else selection.delete(id);
      return selection;
    });
  }

  protected applyReview(dialog: ManagementDialogComponent, all = false): void {
    const excluded = new Set(this.excluded());
    const accepted = new Map<string, string>();
    for (const { id, fields } of this.fieldProblems()) {
      if (all || this.reviewSelection().has(id)) {
        accepted.set(id, fields);
        excluded.delete(id);
      } else excluded.add(id);
    }
    this.excluded.set(excluded);
    this.acceptedMissingFields.set(accepted);
    dialog.close();
  }

  protected saveCorrections(): void {
    try {
      this.corrections.add(this.fieldProblems());
      this.reviewStatus.set('Contatos guardados na lista Para corrigir.');
    } catch (error) {
      this.reviewStatus.set(
        error instanceof Error ? error.message : 'Não foi possível guardar os contatos.',
      );
    }
  }

  protected removeCorrection(id: string): void {
    try {
      this.corrections.remove(id);
      this.reviewStatus.set('Contato retirado da lista Para corrigir.');
    } catch (error) {
      this.reviewStatus.set(
        error instanceof Error ? error.message : 'Não foi possível retirar o contato.',
      );
    }
  }

  protected restoreRecipients(): void {
    this.excluded.set(new Set());
  }
  private async act(action: () => Promise<void>): Promise<void> {
    this.failure.set('');
    this.status.set('');
    try {
      await action();
    } catch (error: unknown) {
      this.failure.set(error instanceof Error ? error.message : 'Não foi possível salvar.');
    }
  }
  protected async generate(): Promise<void> {
    if (this.validationError() || this.pendingProblems().length || this.generating()) return;
    this.failure.set('');
    this.status.set('');
    this.generating.set(true);
    const job = structuredClone(this.job());
    const key = this.generationKey();
    try {
      const result = await this.service.generate(job);
      if (!this.alive || key !== this.generationKey()) return;
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(result.bytes).buffer], { type: 'application/pdf' }),
      );
      const previous = this.preview();
      if (previous) URL.revokeObjectURL(previous.url);
      this.preview.set({
        url,
        safeUrl: this.sanitizer.bypassSecurityTrustResourceUrl(url),
        pages: result.pages,
        labels: result.labels,
        key,
      });
      this.status.set('PDF gerado. Confira a prévia antes de imprimir.');
    } catch (error: unknown) {
      if (this.alive)
        this.failure.set(error instanceof Error ? error.message : 'Não foi possível gerar o PDF.');
    } finally {
      if (this.alive) this.generating.set(false);
    }
  }
  protected print(): void {
    const preview = this.preview();
    if (!preview || preview.key !== this.generationKey()) return;
    try {
      const window = this.pdfFrame()?.nativeElement.contentWindow;
      if (!window) throw new Error('PDF não disponível.');
      window.focus();
      window.print();
      this.status.set('Impressão solicitada ao navegador.');
    } catch {
      this.status.set('Abra o PDF em outra aba para imprimir pelo visualizador.');
    }
  }
}
