import { Service } from '@angular/core';
import type { BrowserDeviceCredentials } from '../../domain/contracts/browser-messaging';

interface ExtensionRuntime {
  readonly lastError?: { readonly message?: string };
  sendMessage(
    id: string,
    message: unknown,
    callback: (response: { paired?: boolean; installed?: boolean } | undefined) => void,
  ): void;
}
@Service()
export class BrowserExtensionService {
  private readonly extensionId = 'lcpcjopolmiiccbpaljhmhadhnfdnmim';
  private runtime(): ExtensionRuntime | null {
    return (
      (globalThis as typeof globalThis & { chrome?: { runtime?: ExtensionRuntime } }).chrome
        ?.runtime ?? null
    );
  }
  async installed(): Promise<boolean> {
    try {
      return (await this.send({ type: 'status' }))?.installed === true;
    } catch {
      return false;
    }
  }
  async pair(credentials: BrowserDeviceCredentials): Promise<void> {
    const response = await this.send({ type: 'pair', credentials });
    if (!response?.paired)
      throw new Error(
        'A extensão não confirmou o vínculo. Instale-a neste computador e tente novamente.',
      );
  }
  private send(message: unknown): Promise<{ paired?: boolean; installed?: boolean } | undefined> {
    const runtime = this.runtime();
    if (!runtime)
      return Promise.reject(
        new Error('Abra esta configuração no computador com a extensão instalada.'),
      );
    return new Promise((resolve, reject) => {
      runtime.sendMessage(this.extensionId, message, (response) => {
        if (runtime.lastError) reject(new Error('Instale a extensão do gabinete neste navegador.'));
        else resolve(response);
      });
    });
  }
}
