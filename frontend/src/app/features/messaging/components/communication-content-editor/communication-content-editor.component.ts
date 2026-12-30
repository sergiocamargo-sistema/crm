import {
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  model,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { applyEach, disabled, form, FormField, min, max, maxLength } from '@angular/forms/signals';
import type {
  CommunicationMedia,
  CommunicationPart,
  CommunicationTemplateCatalog,
} from '../../../../domain/contracts/communication-templates';
import { MentionEditorComponent } from '../../../../shared/components/mention-editor/mention-editor.component';
import { CheckboxOptionComponent } from '../../../../shared/components/checkbox-option/checkbox-option.component';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { ATTACHMENT_TYPES, attachmentSize } from '../../../requests/models/attachment-files';
import { CommunicationTemplatesService } from '../../communication-templates.service';

interface PartDraft {
  key: string;
  kind: CommunicationPart['kind'];
  text: string;
  caption: string;
  linkPreview: boolean;
  voice: boolean;
  name: string;
  phone: string;
  latitude: number;
  longitude: number;
  address: string;
}

const toDraft = (part: CommunicationPart): PartDraft => ({
  key: part.key,
  kind: part.kind,
  text: part.kind === 'text' ? part.text : '',
  caption: 'caption' in part ? part.caption : '',
  linkPreview: part.kind === 'text' ? part.linkPreview : true,
  voice: part.kind === 'audio' && !!part.voice,
  name: 'name' in part ? part.name : '',
  phone: part.kind === 'contact' ? part.phone : '',
  latitude: part.kind === 'location' ? part.latitude : 0,
  longitude: part.kind === 'location' ? part.longitude : 0,
  address: part.kind === 'location' ? part.address : '',
});

const fromDraft = (part: CommunicationPart, draft: PartDraft): CommunicationPart => {
  switch (part.kind) {
    case 'text':
      return { ...part, text: draft.text, linkPreview: draft.linkPreview };
    case 'contact':
      return { ...part, name: draft.name, phone: draft.phone };
    case 'location':
      return {
        ...part,
        name: draft.name,
        address: draft.address,
        latitude: draft.latitude,
        longitude: draft.longitude,
      };
    default:
      return {
        ...part,
        caption: draft.caption,
        ...(part.kind === 'audio' ? { voice: draft.voice } : {}),
      };
  }
};

@Component({
  selector: 'app-communication-content-editor',
  imports: [FormField, MentionEditorComponent, CheckboxOptionComponent, IconComponent],
  templateUrl: './communication-content-editor.component.html',
  styleUrl: './communication-content-editor.component.scss',
})
export class CommunicationContentEditorComponent {
  readonly value = model<readonly CommunicationPart[]>([]);
  readonly catalog = input.required<CommunicationTemplateCatalog>();
  readonly disabled = input(false);
  readonly inputId = input('communication-content');
  private readonly service = inject(CommunicationTemplatesService);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private readonly textEditors = viewChildren(MentionEditorComponent);
  private readonly drafts = linkedSignal(() => this.value().map(toDraft));
  protected readonly editor = form(this.drafts, (schema) => {
    disabled(schema, () => this.disabled());
    applyEach(schema, (part) => {
      maxLength(part.text, 4800);
      maxLength(part.caption, 1024);
      maxLength(part.name, 120);
      maxLength(part.address, 300);
      min(part.latitude, -90);
      max(part.latitude, 90);
      min(part.longitude, -180);
      max(part.longitude, 180);
    });
  });
  protected readonly addKind = signal<CommunicationPart['kind']>('text');
  protected readonly error = signal('');
  protected readonly sizeLabel = attachmentSize;
  protected readonly uploading = this.service.state.uploading;
  readonly previews = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly accept = computed(() =>
    Object.entries(ATTACHMENT_TYPES)
      .filter(([extension, type]) => {
        const kind = this.addKind();
        return (
          kind === 'document' ||
          (kind === 'image' && type.kind === 'photo') ||
          (kind === 'video' && type.mime.startsWith('video/')) ||
          (kind === 'audio' && type.kind === 'audio') ||
          (kind === 'sticker' && extension === 'webp')
        );
      })
      .map(([extension]) => `.${extension}`)
      .join(','),
  );

  constructor() {
    effect(() => {
      const drafts = this.drafts();
      const parts = this.value();
      const next = drafts.flatMap((draft) => {
        const part = parts.find((item) => item.key === draft.key);
        return part ? [fromDraft(part, draft)] : [];
      });
      if (JSON.stringify(next) !== JSON.stringify(parts)) untracked(() => this.value.set(next));
    });
    effect(() => {
      const keys = new Set(this.value().map((part) => part.key));
      untracked(() => {
        for (const [key, url] of this.previews()) {
          if (!keys.has(key)) {
            URL.revokeObjectURL(url);
            this.previews.update((items) => {
              const next = new Map(items);
              next.delete(key);
              return next;
            });
          }
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      for (const url of this.previews().values()) URL.revokeObjectURL(url);
    });
  }

  protected label(kind: CommunicationPart['kind']): string {
    return this.catalog().mediaKinds.find((item) => item.value === kind)?.label ?? kind;
  }
  protected chooseKind(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (this.catalog().mediaKinds.some((item) => item.value === value))
      this.addKind.set(value as CommunicationPart['kind']);
  }
  protected add(): void {
    if (this.disabled() || this.uploading() || this.value().length >= 10) return;
    this.error.set('');
    const kind = this.addKind();
    const key = crypto.randomUUID();
    if (kind === 'text')
      this.value.update((parts) => [...parts, { key, kind, text: '', linkPreview: true }]);
    else if (kind === 'location')
      this.value.update((parts) => [
        ...parts,
        { key, kind, name: '', address: '', latitude: 0, longitude: 0 },
      ]);
    else if (kind === 'contact')
      this.value.update((parts) => [...parts, { key, kind, name: '', phone: '' }]);
    else this.input().nativeElement.click();
  }
  protected async addFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const kind = this.addKind();
    if (!file || kind === 'text' || kind === 'location' || kind === 'contact' || this.disabled())
      return;
    this.error.set('');
    try {
      const part = await this.service.upload(file, kind);
      if (this.value().length >= 10) throw new Error('Cada modelo pode conter até dez itens.');
      const url = URL.createObjectURL(file);
      this.previews.update((items) => new Map(items).set(part.key, url));
      this.value.update((parts) => [...parts, part]);
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Não foi possível carregar o arquivo.',
      );
    }
  }
  protected move(key: string, direction: number): void {
    if (this.disabled() || this.uploading()) return;
    this.value.update((parts) => {
      const next = [...parts];
      const index = next.findIndex((part) => part.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= next.length) return parts;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  protected remove(key: string): void {
    if (!this.disabled() && !this.uploading())
      this.value.update((parts) => parts.filter((part) => part.key !== key));
  }
  protected insertField(key: string, event: Event): void {
    const input = event.target as HTMLSelectElement;
    const field = input.value;
    input.value = '';
    if (!this.catalog().fields.some((item) => item.key === field)) return;
    this.textEditors()
      .find((item) => item.controlId() === `${this.inputId()}-${key}`)
      ?.insertText(`{{${field}}}`);
  }
  protected toggle(index: number, field: 'voice' | 'linkPreview', value: boolean): void {
    if (!this.disabled())
      this.drafts.update((items) =>
        items.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)),
      );
  }
  protected media(part: CommunicationPart): CommunicationMedia | null {
    return 'url' in part ? part : null;
  }
}
