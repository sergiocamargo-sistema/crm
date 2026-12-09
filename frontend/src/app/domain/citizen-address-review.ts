import type { CitizenDetail } from '../features/citizens/models/citizen-detail';
import type {
  AddressReviewField,
  CitizenAddressReviewItem,
} from './contracts/citizen-address-review';
import { emptyPostalAddress, type PostalAddress } from './contracts/postal-address';
import { postalCodeDigits, splitAddressLine } from './postal-address';

export const ADDRESS_REVIEW_FIELDS: readonly AddressReviewField[] = [
  'street',
  'neighborhood',
  'city',
  'state',
  'postalCode',
];

export function addressReviewMissing(address: PostalAddress): readonly AddressReviewField[] {
  return ADDRESS_REVIEW_FIELDS.filter((key) => {
    const value = address[key].trim();
    if (key === 'postalCode') return !postalCodeDigits(value);
    if (key === 'state') return !/^[a-z]{2}$/iu.test(value);
    return !value;
  });
}

export function citizenAddressEntries(
  citizen: Pick<CitizenDetail, 'addresses' | 'address' | 'neighborhood'>,
): NonNullable<CitizenDetail['addresses']> {
  return citizen.addresses?.length
    ? citizen.addresses
    : [{ ...citizen.address, neighborhood: citizen.neighborhood }];
}

export function editableCitizenAddress(
  address: NonNullable<CitizenDetail['addresses']>[number],
): PostalAddress {
  const fields = emptyPostalAddress();
  for (const key of Object.keys(fields) as (keyof PostalAddress)[])
    fields[key] = address[key] ?? '';
  return { ...fields, ...splitAddressLine({ street: fields.street, number: address.number }) };
}

export function addressReviewSearchKey(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

export function pendingCitizenAddresses(
  citizens: readonly Pick<
    CitizenDetail,
    'id' | 'name' | 'addresses' | 'address' | 'neighborhood'
  >[],
): readonly CitizenAddressReviewItem[] {
  return citizens
    .flatMap((citizen) =>
      citizenAddressEntries(citizen).flatMap((entry, index) => {
        const address = editableCitizenAddress(entry);
        const missingFields = addressReviewMissing(address);
        return missingFields.length
          ? [
              {
                id: `${citizen.id}:${index}`,
                citizenId: citizen.id,
                citizenName: citizen.name,
                index,
                address,
                missingFields,
              },
            ]
          : [];
      }),
    )
    .sort(
      (a, b) => a.citizenName.localeCompare(b.citizenName, 'pt-BR') || a.id.localeCompare(b.id),
    );
}
