import { computed, signal } from '@angular/core';
import type {
  CommunicationTemplate,
  CommunicationTemplateCatalog,
} from '../../domain/contracts/communication-templates';

export class CommunicationTemplatesStore {
  readonly templates = signal<readonly CommunicationTemplate[]>([]);
  readonly catalog = signal<CommunicationTemplateCatalog | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly uploading = signal(false);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly notice = signal('');
  readonly noticeId = signal(0);
  readonly search = signal({ text: '' });
  readonly visible = computed(() => {
    const query = this.search()
      .text.trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toLocaleLowerCase('pt-BR');
    return this.templates().filter((item) =>
      item.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/gu, '')
        .toLocaleLowerCase('pt-BR')
        .includes(query),
    );
  });
}
