import { Service } from '@angular/core';
import {
  type PostalCodeAddress,
  type PostalCodeRepository,
} from '../../shared/repositories/postal-code.repository';
import { postalCodeDigits } from '../../domain/postal-address';

@Service()
export class ViaCepPostalCodeRepository implements PostalCodeRepository {
  async lookup(postalCode: string, signal: AbortSignal): Promise<PostalCodeAddress | null> {
    if (!/^\d{8}$/u.test(postalCode)) throw new Error('INVALID_POSTAL_CODE');
    const response = await fetch(`https://viacep.com.br/ws/${postalCode}/json/`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (!response.ok) throw new Error('POSTAL_CODE_UNAVAILABLE');
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Error('INVALID_POSTAL_CODE_RESPONSE');
    const data = body as Record<string, unknown>;
    if (data['erro'] === true || data['erro'] === 'true') return null;
    const value = (key: string): string => {
      const text = data[key];
      if (typeof text !== 'string' || text.length > 300)
        throw new Error('INVALID_POSTAL_CODE_RESPONSE');
      return text.trim();
    };
    const cep = value('cep');
    const state = value('uf').toUpperCase();
    const city = value('localidade');
    if (postalCodeDigits(cep) !== postalCode || !/^[A-Z]{2}$/u.test(state) || !city)
      throw new Error('INVALID_POSTAL_CODE_RESPONSE');
    return {
      postalCode: `${postalCode.slice(0, 5)}-${postalCode.slice(5)}`,
      street: value('logradouro'),
      neighborhood: value('bairro'),
      city,
      state,
    };
  }
}
