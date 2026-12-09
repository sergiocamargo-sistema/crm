import { Service } from '@angular/core';
import type {
  PostalCodeAddress,
  PostalCodeRepository,
  PostalStreetQuery,
  PostalStreetSuggestion,
} from '../../shared/repositories/postal-code.repository';
import { postalCodeDigits } from '../../domain/postal-address';

@Service()
export class ViaCepPostalCodeRepository implements PostalCodeRepository {
  async lookup(postalCode: string, signal: AbortSignal): Promise<PostalCodeAddress | null> {
    if (!/^\d{8}$/u.test(postalCode)) throw new Error('INVALID_POSTAL_CODE');
    const data = await this.read([postalCode], signal);
    const address = this.parse(data);
    if (!address || postalCodeDigits(address.postalCode) !== postalCode) return null;
    return address;
  }

  async search(
    query: PostalStreetQuery,
    signal: AbortSignal,
  ): Promise<readonly PostalStreetSuggestion[]> {
    const result = await this.read([query.state, query.city, query.street], signal);
    if (!Array.isArray(result)) {
      if (this.notFound(result)) return [];
      throw new Error('INVALID_POSTAL_CODE_RESPONSE');
    }
    return result.flatMap((item: unknown) => {
      const address = this.parse(item);
      if (!address) return [];
      const [street, segment] = address.street.split(/\s+-\s+(?=(?:de|do|até|lado|trecho)\b)/iu, 2);
      return [{ ...address, street, section: address.section || segment || '' }];
    });
  }

  private async read(parts: readonly string[], signal: AbortSignal): Promise<unknown> {
    const path = parts.map(encodeURIComponent).join('/');
    const response = await fetch(`https://viacep.com.br/ws/${path}/json/`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (!response.ok) throw new Error('POSTAL_CODE_UNAVAILABLE');
    return response.json();
  }

  private notFound(data: unknown): boolean {
    return (
      !!data &&
      typeof data === 'object' &&
      'erro' in data &&
      (data.erro === true || data.erro === 'true')
    );
  }

  private parse(body: unknown): PostalStreetSuggestion | null {
    if (this.notFound(body)) return null;
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error('INVALID_POSTAL_CODE_RESPONSE');
    const data = body as Record<string, unknown>;
    const value = (key: string): string => {
      const text = data[key];
      if (typeof text !== 'string' || text.length > 300)
        throw new Error('INVALID_POSTAL_CODE_RESPONSE');
      return text.trim();
    };
    const cep = postalCodeDigits(value('cep'));
    const state = value('uf').toUpperCase();
    const city = value('localidade');
    if (!cep || !/^[A-Z]{2}$/u.test(state) || !city)
      throw new Error('INVALID_POSTAL_CODE_RESPONSE');
    return {
      postalCode: `${cep.slice(0, 5)}-${cep.slice(5)}`,
      street: value('logradouro'),
      neighborhood: value('bairro'),
      city,
      state,
      section: value('complemento'),
    };
  }
}
