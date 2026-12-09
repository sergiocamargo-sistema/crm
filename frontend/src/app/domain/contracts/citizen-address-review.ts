import type { PostalAddress } from './postal-address';

export type AddressReviewField = 'street' | 'neighborhood' | 'city' | 'state' | 'postalCode';

export interface CitizenAddressReviewItem {
  readonly id: string;
  readonly citizenId: string;
  readonly citizenName: string;
  readonly index: number;
  readonly address: PostalAddress;
  readonly missingFields: readonly AddressReviewField[];
}

export interface CitizenAddressCorrection {
  readonly index: number;
  readonly expected: PostalAddress;
  readonly address: PostalAddress;
}
