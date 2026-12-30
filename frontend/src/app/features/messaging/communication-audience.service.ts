import { inject, Service, signal } from '@angular/core';
import { MESSAGING_REPOSITORY } from './messaging.repository';

@Service()
export class CommunicationAudienceService {
  private readonly repository = inject(MESSAGING_REPOSITORY);
  readonly names = signal<ReadonlyMap<string, string>>(new Map());
  readonly error = signal('');
  private generation = 0;
  async load(ids: readonly string[]): Promise<void> {
    const generation = ++this.generation;
    this.error.set('');
    this.names.set(new Map());
    try {
      for (let offset = 0; offset < ids.length; offset += 200) {
        const members = await this.repository.loadCommunicationAudienceMembers(
          ids.slice(offset, offset + 200),
        );
        if (generation !== this.generation) return;
        this.names.update(
          (names) => new Map([...names, ...members.map((item) => [item.id, item.name] as const)]),
        );
      }
    } catch (error) {
      if (generation === this.generation)
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Não foi possível consultar os nomes dos munícipes.',
        );
    }
  }
  clear(): void {
    this.generation++;
    this.names.set(new Map());
    this.error.set('');
  }
}
