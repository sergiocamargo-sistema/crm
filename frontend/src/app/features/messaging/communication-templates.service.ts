import { DestroyRef, effect, inject, Service } from '@angular/core';
import { SessionContext } from '../../core/backend/session-context';
import { FILES_REPOSITORY } from '../../core/repositories/files.repository';
import type {
  CommunicationMedia,
  CommunicationTemplate,
  CommunicationTemplateDraft,
} from '../../domain/contracts/communication-templates';
import { attachmentType, MAX_ATTACHMENT_SIZE } from '../requests/models/attachment-files';
import { CommunicationTemplatesStore } from './communication-templates.store';
import { MESSAGING_REPOSITORY } from './messaging.repository';

@Service()
export class CommunicationTemplatesService {
  private readonly repository = inject(MESSAGING_REPOSITORY);
  private readonly files = inject(FILES_REPOSITORY);
  private readonly session = inject(SessionContext);
  private disposed = false;
  private generation = 0;
  private scope = '';
  readonly state = new CommunicationTemplatesStore();

  constructor() {
    effect(() => {
      const profile = this.session.profile();
      const scope = profile ? JSON.stringify([profile.actor.id, profile.access]) : '';
      if (scope !== this.scope) {
        this.scope = scope;
        this.generation++;
        this.state.templates.set([]);
        this.state.catalog.set(null);
        this.state.error.set('');
        this.state.actionError.set('');
        this.state.notice.set('');
        this.state.loading.set(false);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
      this.generation++;
    });
  }

  async load(): Promise<void> {
    const profile = this.session.profile();
    this.scope = profile ? JSON.stringify([profile.actor.id, profile.access]) : '';
    const generation = ++this.generation;
    this.state.loading.set(true);
    this.state.error.set('');
    try {
      const [templates, catalog] = await Promise.all([
        this.repository.loadCommunicationTemplates(),
        this.repository.loadCommunicationTemplateCatalog(),
      ]);
      if (this.disposed || generation !== this.generation) return;
      this.state.templates.set(templates);
      this.state.catalog.set(catalog);
    } catch (error) {
      if (this.disposed || generation !== this.generation) return;
      this.state.error.set(
        error instanceof Error ? error.message : 'Não foi possível carregar os modelos.',
      );
    } finally {
      if (generation === this.generation) this.state.loading.set(false);
    }
  }

  async save(
    id: string | null,
    draft: CommunicationTemplateDraft,
    version: number | null,
  ): Promise<CommunicationTemplate | null> {
    if (this.state.saving() || this.state.uploading()) return null;
    this.state.saving.set(true);
    this.state.actionError.set('');
    const generation = this.generation;
    try {
      const saved = await this.repository.saveCommunicationTemplate(id, draft, version);
      if (this.disposed || generation !== this.generation) return null;
      this.state.templates.update((items) =>
        [...items.filter((item) => item.id !== saved.id), saved].sort((a, b) =>
          a.name.localeCompare(b.name, 'pt-BR'),
        ),
      );
      this.notify('Modelo salvo.');
      return saved;
    } catch (error) {
      if (this.disposed || generation !== this.generation) return null;
      this.state.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar o modelo.',
      );
      return null;
    } finally {
      this.state.saving.set(false);
    }
  }

  async remove(model: CommunicationTemplate): Promise<boolean> {
    if (this.state.saving()) return false;
    this.state.saving.set(true);
    this.state.actionError.set('');
    const generation = this.generation;
    try {
      await this.repository.deleteCommunicationTemplate(model.id, model.version);
      if (this.disposed || generation !== this.generation) return false;
      this.state.templates.update((items) => items.filter((item) => item.id !== model.id));
      this.notify('Modelo excluído. Os envios preparados mantêm sua cópia do conteúdo.');
      return true;
    } catch (error) {
      if (this.disposed || generation !== this.generation) return false;
      this.state.actionError.set(
        error instanceof Error ? error.message : 'Não foi possível excluir o modelo.',
      );
      return false;
    } finally {
      this.state.saving.set(false);
    }
  }

  async upload(file: File, kind: CommunicationMedia['kind']): Promise<CommunicationMedia> {
    if (this.state.uploading()) throw new Error('Aguarde o arquivo atual terminar de carregar.');
    const type = attachmentType(file.name, file.type);
    if (!type || file.size <= 0 || file.size > MAX_ATTACHMENT_SIZE)
      throw new Error('Escolha um formato de anexo aceito de até 20 MB.');
    const compatible =
      kind === 'document' ||
      (kind === 'image' && type.kind === 'photo') ||
      (kind === 'video' && type.mime.startsWith('video/')) ||
      (kind === 'audio' && type.kind === 'audio') ||
      (kind === 'sticker' && type.mime === 'image/webp');
    if (!compatible) throw new Error('O arquivo não corresponde ao tipo de mensagem escolhido.');
    this.state.uploading.set(true);
    const generation = this.generation;
    try {
      const reference = await this.files.upload(file);
      if (this.disposed || generation !== this.generation)
        throw new Error('Sua sessão mudou. Abra o modelo novamente.');
      return {
        key: crypto.randomUUID(),
        kind,
        url: reference,
        fileReference: reference,
        name: file.name,
        mimeType: type.mime,
        size: file.size,
        caption: '',
        ...(kind === 'audio' ? { voice: false } : {}),
      };
    } finally {
      this.state.uploading.set(false);
    }
  }

  private notify(message: string): void {
    this.state.notice.set(message);
    this.state.noticeId.update((value) => value + 1);
  }
}
