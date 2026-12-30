import { Component, computed, input } from '@angular/core';
import type {
  CommunicationPart,
  CommunicationTemplateCatalog,
} from '../../../../domain/contracts/communication-templates';
import { renderCommunicationExample } from '../../../../domain/communication-content';
import { AudioAttachmentsComponent } from '../../../../shared/components/audio-attachments/audio-attachments.component';
import { PhotoGalleryComponent } from '../../../../shared/components/photo-gallery/photo-gallery.component';
import { attachmentSize } from '../../../requests/models/attachment-files';
import { WhatsAppTextComponent } from '../whatsapp-text/whatsapp-text.component';

@Component({
  selector: 'app-communication-content-preview',
  imports: [AudioAttachmentsComponent, PhotoGalleryComponent, WhatsAppTextComponent],
  templateUrl: './communication-content-preview.component.html',
  styleUrl: './communication-content-preview.component.scss',
})
export class CommunicationContentPreviewComponent {
  readonly parts = input.required<readonly CommunicationPart[]>();
  readonly fields = input<CommunicationTemplateCatalog['fields']>([]);
  readonly mediaUrls = input<ReadonlyMap<string, string>>(new Map());
  readonly inputId = input('communication-preview');
  protected readonly sizeLabel = attachmentSize;
  protected readonly items = computed(() =>
    renderCommunicationExample(this.parts(), this.fields()).map((part) => {
      const media = 'url' in part ? part : null;
      const candidate = this.mediaUrls().get(part.key) ?? media?.url ?? '';
      const url = candidate.startsWith('crm-file:') ? '' : candidate;
      return {
        key: part.key,
        kind: part.kind,
        text: part.kind === 'text' ? part.text : '',
        caption: media?.caption ?? '',
        name: 'name' in part ? part.name : '',
        size: media?.size ?? 0,
        url,
        latitude: part.kind === 'location' ? part.latitude : 0,
        longitude: part.kind === 'location' ? part.longitude : 0,
        address: part.kind === 'location' ? part.address : '',
        phone: part.kind === 'contact' ? part.phone : '',
        photos:
          url && (part.kind === 'image' || part.kind === 'sticker')
            ? [{ src: url, label: media?.name ?? '' }]
            : [],
        audios:
          url && part.kind === 'audio' ? [{ id: part.key, url, name: media?.name ?? '' }] : [],
      };
    }),
  );
}
