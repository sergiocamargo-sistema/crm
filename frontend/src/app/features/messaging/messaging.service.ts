import { DestroyRef, inject, Injectable } from '@angular/core';
import { MESSAGING_REPOSITORY } from './messaging.repository';
import { BrowserExtensionService } from './browser-extension.service';
import { MessagingStore } from './messaging.store';
import type {
  MessagingLimits,
  ContactImportState,
  ContactReviewCommand,
} from '../../domain/contracts/messaging';

@Injectable()
export class MessagingService {
  private readonly repository = inject(MESSAGING_REPOSITORY);
  readonly state = new MessagingStore();
  private readonly extension = inject(BrowserExtensionService);
  private disposed = false;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.state.busy()) return;
    this.state.busy.set(true);
    this.state.error.set('');
    this.state.notice.set('');
    try {
      await action();
    } catch (error) {
      this.state.error.set(error instanceof Error ? error.message : 'Não foi possível concluir.');
    } finally {
      this.state.busy.set(false);
    }
  }

  async load(): Promise<void> {
    await this.run(async () => {
      this.state.status.set(await this.repository.loadMessagingStatus());
      this.state.progress.set(await this.repository.loadMessagingImport());
      await this.page(false);
    });
  }
  async refreshStatus(): Promise<void> {
    if (!this.state.busy())
      try {
        this.state.status.set(await this.repository.loadMessagingStatus());
      } catch {
        /* A próxima ação apresenta o erro ao usuário. */
      }
  }
  async pair(name: string): Promise<void> {
    await this.run(async () => {
      if (!(await this.extension.installed()))
        throw new Error(
          'Instale a extensão e abra esta configuração no computador que executará os envios.',
        );
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const secret = btoa(String.fromCharCode(...bytes))
        .replace(/\+/gu, '-')
        .replace(/\//gu, '_')
        .replace(/=/gu, '');
      const credentials = await this.repository.registerMessagingBrowser(name, {
        id: crypto.randomUUID(),
        secret,
      });
      try {
        await this.extension.pair(credentials);
      } catch (error) {
        await this.repository.revokeMessagingBrowser();
        throw error;
      }
      this.state.status.set(await this.repository.loadMessagingStatus());
      this.state.notice.set(
        'Computador vinculado. Abra o WhatsApp Web e conecte a conta do gabinete.',
      );
    });
  }
  async unpair(): Promise<void> {
    await this.run(async () => {
      await this.repository.revokeMessagingBrowser();
      this.state.status.set(await this.repository.loadMessagingStatus());
    });
  }
  async connect(): Promise<void> {
    await this.run(async () => {
      this.state.status.set(await this.repository.connectMessaging());
    });
  }
  async disconnect(): Promise<void> {
    await this.run(async () => {
      await this.repository.disconnectMessaging();
      this.state.status.set(await this.repository.loadMessagingStatus());
    });
  }
  async saveLimits(limits: MessagingLimits): Promise<void> {
    await this.run(async () => {
      await this.repository.saveMessagingLimits(limits);
      this.state.status.update((status) => (status ? { ...status, limits } : status));
      this.state.notice.set('Limites salvos.');
    });
  }
  async synchronize(restart: boolean): Promise<void> {
    await this.run(async () => {
      let status = await this.repository.synchronizeMessagingContacts(restart);
      this.state.status.set(status);
      while (!status.synchronized && !this.disposed) {
        status = await this.repository.synchronizeMessagingContacts(false);
        this.state.status.set(status);
      }
      if (!this.disposed) await this.page(false);
    });
  }
  async filter(value: ContactImportState | null): Promise<void> {
    await this.run(async () => {
      this.state.filter.set(value);
      this.state.contacts.set([]);
      this.state.next.set(null);
      await this.page(false);
    });
  }
  private async page(append: boolean): Promise<void> {
    const page = await this.repository.loadMessagingContacts(
      this.state.filter(),
      append ? this.state.next() : null,
    );
    if (this.disposed) return;
    this.state.contacts.set(append ? [...this.state.contacts(), ...page.items] : page.items);
    this.state.next.set(page.next);
  }
  async more(): Promise<void> {
    await this.run(() => this.page(true));
  }
  async review(command: ContactReviewCommand): Promise<void> {
    await this.run(async () => {
      await this.repository.reviewMessagingContact(command);
      await this.page(false);
      this.state.status.set(await this.repository.loadMessagingStatus());
      this.state.notice.set('Revisão salva.');
    });
  }
  async start(): Promise<void> {
    await this.run(async () => {
      this.state.progress.set(await this.repository.startMessagingImport());
    });
    if (!this.state.error()) await this.advance();
  }
  async advance(): Promise<void> {
    await this.run(async () => {
      const job = this.state.progress();
      if (!job) return;
      let progress = job;
      while (progress.state === 'running' && !this.disposed) {
        progress = await this.repository.advanceMessagingImport(job.id);
        this.state.progress.set(progress);
      }
      if (!this.disposed) {
        this.state.status.set(await this.repository.loadMessagingStatus());
        await this.page(false);
      }
    });
  }
  async cancel(): Promise<void> {
    const job = this.state.progress();
    if (!job) return;
    try {
      await this.repository.cancelMessagingImport(job.id);
      this.state.progress.set(await this.repository.loadMessagingImport());
    } catch (error) {
      this.state.error.set(error instanceof Error ? error.message : 'Falha ao cancelar.');
    }
  }
}
