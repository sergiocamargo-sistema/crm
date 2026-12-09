import { DestroyRef, inject, Service } from '@angular/core';
import { QueryPageCache } from '../../../core/backend/query-page-cache';
import { PagedReadStore } from '../../../core/stores/paged-read-store';
import { addressReviewSearchKey } from '../../../domain/citizen-address-review';
import type { CitizenAddressReviewItem } from '../../../domain/contracts/citizen-address-review';
import type { PostalAddress } from '../../../domain/contracts/postal-address';
import { postalCodeDigits } from '../../../domain/postal-address';
import { POSTAL_CODE_REPOSITORY } from '../../../shared/repositories/postal-code.repository';
import { CITIZEN_DETAIL_REPOSITORY } from '../repositories/citizen-detail-repository';
import { CitizenAddressReviewStore } from '../stores/citizen-address-review.store';

const addressKey = (value: string): string =>
  addressReviewSearchKey(value)
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim()
    .replace(/^av /u, 'avenida ')
    .replace(/^r /u, 'rua ')
    .replace(/^jd /u, 'jardim ')
    .replace(/^vl /u, 'vila ')
    .replace(/^pq /u, 'parque ')
    .replace(/^res /u, 'residencial ');

const streetType = /^(?:rua|avenida|alameda|travessa|estrada|praca|rodovia|viela|largo) /u;
const matchesStreet = (value: string, expected: string): boolean => {
  if (!expected) return true;
  const found = addressKey(value);
  return (
    found === expected || (!streetType.test(expected) && found.replace(streetType, '') === expected)
  );
};

const cityName = (value: string): string =>
  addressKey(value) === 'sjc' ? 'São José dos Campos' : value.trim();

@Service()
export class CitizenAddressReviewService {
  private readonly repository = inject(CITIZEN_DETAIL_REPOSITORY);
  private readonly postal = inject(POSTAL_CODE_REPOSITORY);
  private readonly cache = inject(QueryPageCache);
  private lookup: AbortController | null = null;
  readonly state = new CitizenAddressReviewStore();
  readonly pages = new PagedReadStore<CitizenAddressReviewItem>(
    (page) => {
      const query = this.state.query().trim();
      return this.cache.read(['loadCitizenAddressReview', query, page], () =>
        this.repository.loadCitizenAddressReview(query, page),
      );
    },
    { key: () => this.state.query().trim(), debounceMs: 200 },
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.lookup?.abort());
  }

  clearSuggestions(): void {
    this.lookup?.abort();
    this.lookup = null;
    this.state.suggestions.set([]);
    this.state.lookupMessage.set('');
    this.state.lookupPending.set(false);
  }

  async suggest(address: PostalAddress, mode: 'street' | 'cep'): Promise<void> {
    this.clearSuggestions();
    const state = address.state.trim().toUpperCase();
    const city = cityName(address.city);
    const street = address.street
      .trim()
      .replace(/^(?:r\.|av\.)\s*/iu, (prefix) =>
        prefix.toLowerCase().startsWith('av') ? 'Avenida ' : 'Rua ',
      );
    const cep = postalCodeDigits(address.postalCode);
    if (
      mode === 'cep' ? !cep : !/^[A-Z]{2}$/u.test(state) || city.length < 3 || street.length < 3
    ) {
      this.state.lookupMessage.set(
        mode === 'cep'
          ? 'Informe um CEP com oito dígitos.'
          : street.length < 3
            ? 'Preencha o logradouro no endereço para buscar o CEP.'
            : 'Informe a cidade e a sigla da UF para pesquisar.',
      );
      return;
    }

    const controller = new AbortController();
    this.lookup = controller;
    this.state.lookupPending.set(true);
    try {
      const byCep = mode === 'cep' ? await this.postal.lookup(cep, controller.signal) : null;
      const results =
        mode === 'street'
          ? await this.postal.search({ state, city, street }, controller.signal)
          : byCep
            ? [{ section: '', ...byCep }]
            : [];
      if (this.lookup !== controller) return;
      const neighborhood = addressKey(address.neighborhood);
      const streetKey = addressKey(street);
      const accepted = results.filter(
        (result) =>
          (!neighborhood || addressKey(result.neighborhood) === neighborhood) &&
          matchesStreet(result.street, streetKey) &&
          (!city || addressKey(result.city) === addressKey(city)) &&
          (!state || result.state === state),
      );
      this.state.suggestions.set(accepted);
      if (!accepted.length)
        this.state.lookupMessage.set(
          results.length
            ? 'A consulta retornou endereços diferentes dos campos informados. Confira o endereço ou corrija manualmente.'
            : 'Nenhuma sugestão encontrada. Confira os campos ou corrija manualmente.',
        );
    } catch {
      if (this.lookup === controller)
        this.state.lookupMessage.set(
          'Não foi possível consultar o ViaCEP. Tente novamente ou corrija manualmente.',
        );
    } finally {
      if (this.lookup === controller) {
        this.lookup = null;
        this.state.lookupPending.set(false);
      }
    }
  }

  async save(item: CitizenAddressReviewItem, address: PostalAddress): Promise<boolean> {
    if (this.state.saving()) return false;
    this.state.saving.set(true);
    this.state.saveError.set('');
    try {
      await this.repository.correctCitizenAddress(item.citizenId, {
        index: item.index,
        expected: item.address,
        address,
      });
      return true;
    } catch (error) {
      this.state.saveError.set(
        error instanceof Error ? error.message : 'Não foi possível salvar o endereço.',
      );
      return false;
    } finally {
      this.state.saving.set(false);
    }
  }
}
