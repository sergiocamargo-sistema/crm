import type { CitizenDetail } from '../features/citizens/models/citizen-detail';
import { citizenPhoneIdentity } from '../features/citizens/models/citizen-registration';

/** Prioriza o telefone identificado como WhatsApp e mantém um destino por munícipe. */
export function citizenCommunicationPhone(person: Pick<CitizenDetail, 'phones'>): string | null {
  const phones = [...person.phones.filter((phone) => phone.whatsappUrl), ...person.phones];
  return (
    phones
      .map((phone) => citizenPhoneIdentity(phone.number))
      .find((phone) => /^\d{10,15}$/u.test(phone)) ?? null
  );
}
