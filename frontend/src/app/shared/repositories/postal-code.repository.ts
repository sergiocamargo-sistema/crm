import { InjectionToken } from '@angular/core';
import type { PostalAddress } from '../../domain/contracts/postal-address';

export type PostalCodeAddress = Readonly<
  Pick<PostalAddress, 'postalCode' | 'street' | 'neighborhood' | 'city' | 'state'>
>;

export type PostalStreetQuery = Readonly<Pick<PostalAddress, 'street' | 'city' | 'state'>>;
export type PostalStreetSuggestion = PostalCodeAddress & { readonly section: string };

export interface PostalCodeRepository {
  search(query: PostalStreetQuery, signal: AbortSignal): Promise<readonly PostalStreetSuggestion[]>;
  lookup(postalCode: string, signal: AbortSignal): Promise<PostalCodeAddress | null>;
}

export const POSTAL_CODE_REPOSITORY = new InjectionToken<PostalCodeRepository>(
  'PostalCodeRepository',
);
