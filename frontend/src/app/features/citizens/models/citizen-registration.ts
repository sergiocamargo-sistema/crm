import type { IconName } from '../../../core/models/icon-paths';
import type { RegistrationDraftConfirmation } from '../../../domain/contracts/registration-draft';
import type { PostalAddress } from '../../../domain/contracts/postal-address';
import type { CitizenSummary } from '../../../core/models/citizen-summary';
import type { CabinetRating } from '../../../core/models/cabinet-rating';
import type { CitizenPhoto } from './citizen-detail';

export interface CitizenAddressDraft extends PostalAddress {
  key: string;
}

export interface CitizenRegistrationDraft {
  name: string;
  birthDate: string;
  gender: string;
  occupation: string;
  cra: string;
  observations: string;
  whatsappCommunicationsOptOut?: boolean;
  phones: { key: string; number: string; label: string; whatsapp: boolean }[];
  socialLinks?: { key: string; label: string; url: string; icon: IconName }[];
  emails: { key: string; address: string; label: string }[];
  addresses: CitizenAddressDraft[];
  documents: { key: string; type: string; value: string; issuer: string; name?: string }[];
  categories: string[];
  referrerId: string;
  cabinetRating: CabinetRating | null;
}

export interface CitizenRegistrationConfiguration {
  readonly socialNetworks?: readonly { readonly label: string; readonly icon: IconName }[];
  readonly genders: readonly { readonly value: string; readonly label: string }[];
  readonly documentTypes: readonly { readonly value: string; readonly label: string }[];
}

export interface CitizenEditingData {
  readonly configuration?: CitizenRegistrationConfiguration;
  readonly draft: CitizenRegistrationDraft;
  readonly photos: readonly CitizenPhoto[];
  readonly referrer: CitizenSummary | null;
}

export interface CitizenDuplicateCandidate extends CitizenSummary {
  readonly reasons: readonly string[];
}

export type CitizenRegistrationResult =
  | { readonly kind: 'created'; readonly id: string }
  | { readonly kind: 'updated'; readonly id: string }
  | {
      readonly kind: 'review';
      readonly token: string;
      readonly candidates: readonly CitizenDuplicateCandidate[];
    };

export interface CitizenRegistrationCommand {
  readonly registrationDraft?: RegistrationDraftConfirmation;
  readonly requestId: string;
  readonly draft: CitizenRegistrationDraft;
  readonly photos: readonly CitizenPhoto[];
  readonly review?: { readonly token: string; readonly reason: string };
}

export interface CitizenUpdateCommand {
  readonly requestId: string;
  readonly changes: Partial<CitizenRegistrationDraft>;
  readonly photos?: readonly CitizenPhoto[];
  readonly review?: CitizenRegistrationCommand['review'];
}

export const emptyCitizenDraft = (): CitizenRegistrationDraft => ({
  name: '',
  birthDate: '',
  gender: '',
  occupation: '',
  cra: '',
  observations: '',
  whatsappCommunicationsOptOut: false,
  phones: [],
  emails: [],
  socialLinks: [],
  addresses: [],
  documents: [],
  categories: [],
  referrerId: '',
  cabinetRating: null,
});

export function validCitizenBirthDate(value: string, today: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value > today || value < '0001-01-01') return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const citizenPhoneDigits = (value: string): string => value.replace(/\D/gu, '');

export function citizenPhoneIdentity(value: string): string {
  const digits = citizenPhoneDigits(value);
  return !value.trim().startsWith('+') && (digits.length === 10 || digits.length === 11)
    ? `55${digits}`
    : digits;
}

export function validCitizenPhone(value: string): boolean {
  return (
    !value.trim() ||
    (/^\+?[\d\s().-]+$/u.test(value) && /^\d{8,15}$/u.test(citizenPhoneDigits(value)))
  );
}

/** Normaliza campos de apresentação e recupera o CRA de rascunhos anteriores. */
export function editableCitizenDraft(draft: CitizenRegistrationDraft) {
  const documents = draft.documents.map((doc) => ({ ...doc, name: doc.name ?? '' }));
  if (draft.cra && !documents.some((doc) => doc.type === 'cra'))
    documents.push({ key: 'legacy-cra', type: 'cra', value: draft.cra, issuer: '', name: '' });
  return {
    ...structuredClone(draft),
    whatsappCommunicationsOptOut: draft.whatsappCommunicationsOptOut ?? false,
    documents,
    socialLinks: structuredClone(draft.socialLinks ?? []),
  };
}
