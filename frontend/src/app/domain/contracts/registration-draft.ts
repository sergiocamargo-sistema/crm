import type { CitizenSummary } from '../../core/models/citizen-summary';
import type { CitizenPhoto } from '../../features/citizens/models/citizen-detail';
import type { CitizenRegistrationDraft } from '../../features/citizens/models/citizen-registration';
import type { RequestEditorDraft } from '../../features/requests/models/request-detail';

export interface RegistrationDraftKey {
  readonly kind: 'citizen' | 'request';
  readonly slot: string;
}
export type RegistrationDraftData =
  | {
      readonly kind: 'citizen';
      readonly form: CitizenRegistrationDraft;
      readonly photos: readonly CitizenPhoto[];
      readonly referrer: CitizenSummary | null;
    }
  | {
      readonly kind: 'request';
      readonly form: RequestEditorDraft;
      readonly citizen: CitizenSummary | null;
    };
export interface SavedRegistrationDraft {
  readonly version: number;
  readonly data: RegistrationDraftData;
}
export interface RegistrationDraftOperations {
  loadRegistrationDraft(key: RegistrationDraftKey): Promise<SavedRegistrationDraft | null>;
  saveRegistrationDraft(
    key: RegistrationDraftKey,
    version: number | null,
    data: RegistrationDraftData,
  ): Promise<number>;
  removeRegistrationDraft(key: RegistrationDraftKey, version: number): Promise<void>;
}

export interface RegistrationDraftConfirmation {
  readonly key: RegistrationDraftKey;
  readonly version: number;
}
