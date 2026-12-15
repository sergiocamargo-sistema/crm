import { InjectionToken } from '@angular/core';
import type { RegistrationDraftOperations } from '../../domain/contracts/registration-draft';
export const REGISTRATION_DRAFT_REPOSITORY = new InjectionToken<RegistrationDraftOperations>(
  'RegistrationDraftRepository',
);
