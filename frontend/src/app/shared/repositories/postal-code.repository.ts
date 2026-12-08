import { InjectionToken } from '@angular/core';
import type { PostalAddress } from '../../domain/contracts/postal-address';

export type PostalCodeAddress = Readonly<
  Pick<PostalAddress, 'postalCode' | 'street' | 'neighborhood' | 'city' | 'state'>
>;

export interface PostalCodeRepository {
  lookup(postalCode: string, signal: AbortSignal): Promise<PostalCodeAddress | null>;
}

export const POSTAL_CODE_REPOSITORY = new InjectionToken<PostalCodeRepository>(
  'PostalCodeRepository',
);
