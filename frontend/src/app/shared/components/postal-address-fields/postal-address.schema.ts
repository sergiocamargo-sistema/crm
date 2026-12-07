import { maxLength, schema, validate } from '@angular/forms/signals';
import type { PostalAddress } from '../../../domain/contracts/postal-address';

export const postalAddressSchema = schema<PostalAddress>((address) => {
  maxLength(address.street, 300, { message: 'Logradouro: use até 300 caracteres.' });
  maxLength(address.number, 300, { message: 'Número: use até 300 caracteres.' });
  maxLength(address.complement, 300, { message: 'Complemento: use até 300 caracteres.' });
  maxLength(address.neighborhood, 300, { message: 'Bairro: use até 300 caracteres.' });
  maxLength(address.city, 300, { message: 'Cidade: use até 300 caracteres.' });
  maxLength(address.reference, 300, { message: 'Referência: use até 300 caracteres.' });
  validate(address.state, ({ value }) =>
    !value().trim() || /^[a-z]{2}$/iu.test(value().trim())
      ? undefined
      : { kind: 'state', message: 'UF: informe duas letras.' },
  );
  validate(address.postalCode, ({ value }) =>
    !value().trim() || /^\d{5}-?\d{3}$/u.test(value().trim())
      ? undefined
      : { kind: 'postalCode', message: 'CEP: informe oito dígitos.' },
  );
});
