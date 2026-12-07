/** Endereço informado explicitamente; não implica vínculo ao endereço de uma pessoa. */
export interface PostalAddress {
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  postalCode: string;
  reference: string;
}

export const emptyPostalAddress = (): PostalAddress => ({
  street: '',
  number: '',
  complement: '',
  neighborhood: '',
  city: '',
  state: '',
  postalCode: '',
  reference: '',
});
