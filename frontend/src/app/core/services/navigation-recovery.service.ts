import { Location } from '@angular/common';
import { DOCUMENT, inject, Service, signal } from '@angular/core';
import type { NavigationError } from '@angular/router';

/** Recupera arquivos de telas substituídos por uma publicação, sem recarregar em loop. */
@Service()
export class NavigationRecoveryService {
  private readonly document = inject(DOCUMENT);
  private readonly location = inject(Location);
  readonly message = signal('');
  readonly messageId = signal(0);

  handle(event: NavigationError): void {
    const error: unknown = event.error;
    const name = error instanceof Error ? error.name : '';
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
    const missingModule =
      name === 'ChunkLoadError' ||
      /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .+ failed/iu.test(
        message,
      );
    if (missingModule && this.reloadDestination(event.url)) return;
    this.message.set('Não foi possível abrir a tela. Atualize a página e tente novamente.');
    this.messageId.update((value) => value + 1);
  }

  private reloadDestination(path: string): boolean {
    const window = this.document.defaultView;
    if (!window || window.navigator.onLine === false) return false;
    const destination = new URL(this.location.prepareExternalUrl(path), this.document.baseURI);
    if (destination.origin !== window.location.origin) return false;
    try {
      const key = 'crm.navigation-reload-at';
      const previous = Number(window.sessionStorage.getItem(key));
      const now = Date.now();
      if (previous && now - previous < 60_000) return false;
      window.sessionStorage.setItem(key, String(now));
      window.location.replace(destination.href);
      return true;
    } catch {
      // Sem armazenamento de sessão, não arriscar uma sequência de recargas.
      return false;
    }
  }
}
