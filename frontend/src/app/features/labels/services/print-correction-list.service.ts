import { DOCUMENT } from '@angular/common';
import { computed, inject, Service, signal } from '@angular/core';
import { SessionContext } from '../../../core/backend/session-context';

interface CorrectionContact {
  readonly id: string;
  readonly name: string;
}

@Service()
export class PrintCorrectionListService {
  private readonly document = inject(DOCUMENT);
  private readonly session = inject(SessionContext);
  private readonly owner = computed(() => this.session.profile()?.actor.id);
  private readonly revision = signal(0);

  readonly contacts = computed<readonly CorrectionContact[]>(() => {
    this.revision();
    const key = this.key();
    if (!key) return [];
    try {
      const saved: unknown = JSON.parse(
        this.document.defaultView?.localStorage.getItem(key) ?? '[]',
      );
      return Array.isArray(saved)
        ? saved.filter(
            (entry): entry is CorrectionContact =>
              !!entry && typeof entry.id === 'string' && typeof entry.name === 'string',
          )
        : [];
    } catch {
      return [];
    }
  });

  add(contacts: readonly CorrectionContact[]): void {
    const merged = new Map(this.contacts().map((contact) => [contact.id, contact]));
    for (const { id, name } of contacts) merged.set(id, { id, name });
    this.save([...merged.values()]);
  }

  remove(id: string): void {
    this.save(this.contacts().filter((contact) => contact.id !== id));
  }

  private key(): string | null {
    const owner = this.owner();
    return owner ? `gabinete.print-corrections.v1.${owner}` : null;
  }

  private save(contacts: readonly CorrectionContact[]): void {
    const key = this.key();
    const window = this.document.defaultView;
    if (!key || !window) throw new Error('Entre novamente para guardar contatos.');
    try {
      window.localStorage.setItem(key, JSON.stringify(contacts));
    } catch {
      throw new Error('O navegador não permitiu guardar a lista de correções.');
    }
    this.revision.update((value) => value + 1);
  }
}
