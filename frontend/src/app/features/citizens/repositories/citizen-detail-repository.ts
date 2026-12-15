import { InjectionToken } from '@angular/core';
import type { AsyncRepository, BackendApi } from '../../../domain/contracts/backend-api';
import type { CitizenDetailOperations } from '../../../domain/contracts/citizen-operations';
export type CitizenDetailRepository = AsyncRepository<
  CitizenDetailOperations &
    Pick<
      BackendApi,
      | 'searchTaskRequestChoices'
      | 'loadCitizenActivityPage'
      | 'loadCitizenListPage'
      | 'loadCitizenListIds'
      | 'loadRequestListPage'
      | 'loadTaskLabelRequestCount'
      | 'loadCitizenAddressReview'
    >
>;
export const CITIZEN_DETAIL_REPOSITORY = new InjectionToken<CitizenDetailRepository>(
  'CitizenDetailRepository',
);
