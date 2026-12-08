import { DestroyRef, inject, Service } from '@angular/core';
import { POSTAL_CODE_REPOSITORY } from '../repositories/postal-code.repository';
import { postalCodeDigits } from '../../domain/postal-address';
import { PostalCodeLookupStore } from '../stores/postal-code-lookup.store';

@Service()
export class PostalCodeLookupService {
  readonly state = new PostalCodeLookupStore();
  private readonly repository = inject(POSTAL_CODE_REPOSITORY);
  private controller: AbortController | null = null;
  private context: object | null = null;
  private postalCode = '';
  private generation = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  retainContext(context: object, value: string, unavailable: boolean): void {
    if (
      this.context &&
      (context !== this.context || postalCodeDigits(value) !== this.postalCode || unavailable)
    )
      this.cancel();
  }

  cancel(): void {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.context = null;
    this.postalCode = '';
    this.state.reset();
  }

  async lookup(value: string, context: object) {
    this.cancel();
    const postalCode = postalCodeDigits(value);
    if (!postalCode) return null;
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    this.context = context;
    this.postalCode = postalCode;
    this.state.start();
    try {
      const result = await this.repository.lookup(postalCode, controller.signal);
      if (generation !== this.generation) return null;
      this.state.finish(
        result
          ? 'CEP encontrado. Confira ou complete o endereço.'
          : 'CEP não encontrado. Confira o CEP ou preencha o endereço manualmente.',
        !result,
      );
      return result;
    } catch {
      if (generation !== this.generation) return null;
      this.state.finish(
        'Não foi possível consultar o CEP. Tente novamente ou preencha o endereço manualmente.',
        true,
      );
      return null;
    } finally {
      if (generation === this.generation) this.controller = null;
    }
  }
}
