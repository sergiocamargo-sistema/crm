import { emptyPostalAddress, type PostalAddress } from './contracts/postal-address';

export function postalCodeDigits(value: string): string {
  return /^\d{5}-?\d{3}$/u.test(value.trim()) ? value.trim().replace('-', '') : '';
}

export function postalAddressError(address: PostalAddress): string | null {
  if (
    Object.keys(emptyPostalAddress()).some((key) => {
      const value = address[key as keyof PostalAddress];
      return typeof value !== 'string' || value.trim().length > 300;
    })
  )
    return 'Endereço: use até 300 caracteres por campo.';
  if (address.state.trim() && !/^[a-z]{2}$/iu.test(address.state.trim()))
    return 'UF: informe duas letras.';
  if (address.postalCode.trim() && !/^\d{5}-?\d{3}$/u.test(address.postalCode.trim()))
    return 'CEP: informe oito dígitos.';
  return null;
}

export function normalizePostalAddress(
  input: PostalAddress | null | undefined,
): PostalAddress | null {
  if (!input) return null;
  const error = postalAddressError(input);
  if (error) throw new Error(error);
  const address = emptyPostalAddress();
  for (const key of Object.keys(address) as (keyof PostalAddress)[])
    address[key] = input[key].trim().replace(/\s+/gu, ' ');
  address.state = address.state.toUpperCase();
  const digits = address.postalCode.replace(/\D/gu, '');
  address.postalCode = digits ? `${digits.slice(0, 5)}-${digits.slice(5)}` : '';
  return Object.values(address).some(Boolean) ? address : null;
}

export function formatPostalAddress(address: PostalAddress | null | undefined): string {
  if (!address) return '';
  return [
    [address.street, address.number].filter(Boolean).join(', '),
    address.complement,
    address.neighborhood,
    [address.city, address.state].filter(Boolean).join(' / '),
    address.postalCode,
    address.reference ? `Referência: ${address.reference}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function splitAddressLine({ street, number }: { street: string; number?: string }): {
  street: string;
  number: string;
} {
  if (number !== undefined) {
    if (street === number) return { street: '', number };
    const suffix = `, ${number}`;
    return {
      street: number && street.endsWith(suffix) ? street.slice(0, -suffix.length) : street,
      number,
    };
  }
  const match = /^(.*),\s*(\d[\da-z/-]*|s\/n)$/iu.exec(street);
  return match ? { street: match[1], number: match[2] } : { street, number: '' };
}
