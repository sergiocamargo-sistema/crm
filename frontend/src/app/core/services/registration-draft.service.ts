import { computed, DestroyRef, effect, inject, Service, signal } from '@angular/core';
import { SessionContext } from '../backend/session-context';
import { REGISTRATION_DRAFT_REPOSITORY } from '../repositories/registration-draft.repository';
import { AutosaveStore } from '../stores/autosave.store';
import type {
  RegistrationDraftKey,
  RegistrationDraftData,
} from '../../domain/contracts/registration-draft';

/** Uma sessão de rascunho por formulário; nenhum dado pessoal é gravado no armazenamento do navegador. */
@Service()
export class RegistrationDraftService {
  private readonly repository = inject(REGISTRATION_DRAFT_REPOSITORY);
  private readonly session = inject(SessionContext);
  private readonly owner = computed(() => {
    const profile = this.session.profile();
    return profile ? JSON.stringify([profile.actor.id, profile.access]) : null;
  });
  readonly loading = signal(false);
  readonly failure = signal('');
  readonly ready = signal(false);
  private readonly controller = signal<AutosaveStore<RegistrationDraftData> | null>(null);
  private key: RegistrationDraftKey | undefined;
  private version: number | null = null;
  private generation = 0;
  private currentOwner: string | null = null;
  readonly message = computed(
    () =>
      this.failure() ||
      (this.loading()
        ? 'Recuperando rascunho…'
        : this.controller()?.message().replace('Salvo', 'Rascunho salvo') ||
          'Rascunho automático ativado'),
  );
  readonly error = computed(() => this.failure() || this.controller()?.error() || '');
  private readonly beforeUnload = (event: BeforeUnloadEvent): void => {
    if (!this.controller()?.hasPending()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  constructor() {
    effect(() => {
      const owner = this.owner();
      if (this.currentOwner && owner !== this.currentOwner) {
        this.generation++;
        this.controller()?.stop();
        this.ready.set(false);
      }
    });
    globalThis.addEventListener('beforeunload', this.beforeUnload);
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.controller()?.stop();
      globalThis.removeEventListener('beforeunload', this.beforeUnload);
    });
  }
  async open(
    key: RegistrationDraftKey,
    initial: RegistrationDraftData,
    prepare: (data: RegistrationDraftData) => Promise<RegistrationDraftData> = async (data) => data,
  ): Promise<RegistrationDraftData | null> {
    const generation = ++this.generation;
    this.controller()?.stop();
    this.currentOwner = this.owner();
    this.ready.set(false);
    this.loading.set(true);
    this.failure.set('');
    try {
      const restored = await this.repository.loadRegistrationDraft(key);
      if (generation !== this.generation || this.owner() !== this.currentOwner) return null;
      this.key = key;
      this.version = restored?.version ?? null;
      const controller = new AutosaveStore<RegistrationDraftData>(async (data) => {
        if (generation !== this.generation || this.owner() !== this.currentOwner)
          throw new Error('A sessão mudou. Reabra o cadastro.');
        const prepared = registrationDraftPayload(await prepare(data));
        if (generation !== this.generation || this.owner() !== this.currentOwner)
          throw new Error('A sessão mudou. Reabra o cadastro.');
        const version = await this.repository.saveRegistrationDraft(key, this.version, prepared);
        if (generation !== this.generation || this.owner() !== this.currentOwner)
          throw new Error('A sessão mudou. Reabra o cadastro.');
        this.version = version;
      });
      controller.baseline(restored?.data ?? initial);
      this.controller.set(controller);
      this.ready.set(true);
      return restored?.data ?? null;
    } catch (error: unknown) {
      if (generation === this.generation)
        this.failure.set(
          error instanceof Error
            ? error.message
            : 'Não foi possível recuperar o rascunho. Reabra o cadastro.',
        );
      return null;
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  schedule(data: RegistrationDraftData): void {
    if (this.ready()) this.controller()?.schedule(data);
  }
  async flush(): Promise<boolean> {
    return this.ready() && ((await this.controller()?.flushAll()) ?? false);
  }
  async discard(): Promise<boolean> {
    if (!(await this.flush())) return false;
    try {
      if (this.key && this.version !== null)
        await this.repository.removeRegistrationDraft(this.key, this.version);
      this.completed();
      return true;
    } catch (error: unknown) {
      this.failure.set(
        error instanceof Error ? error.message : 'Não foi possível descartar o rascunho.',
      );
      return false;
    }
  }
  confirmation(): { key: RegistrationDraftKey; version: number } | undefined {
    return this.key && this.version !== null ? { key: this.key, version: this.version } : undefined;
  }
  completed(): void {
    this.ready.set(false);
    this.controller()?.stop();
  }
}

/** Resultados do picker podem conter ações e avatar, ausentes do contrato do rascunho. */
function registrationDraftPayload(data: RegistrationDraftData): RegistrationDraftData {
  const person = data.kind === 'citizen' ? data.referrer : data.citizen;
  const summary = person
    ? {
        id: person.id,
        name: person.name,
        initials: person.initials,
        neighborhood: person.neighborhood,
        phone: person.phone,
      }
    : null;
  return data.kind === 'citizen'
    ? { ...data, referrer: summary }
    : { ...data, citizen: summary };
}
