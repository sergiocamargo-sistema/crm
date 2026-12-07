import { InjectionToken } from '@angular/core';
import type { AsyncRepository } from '../../domain/contracts/backend-api';
import type { RecordHistoryOperations } from '../../domain/contracts/record-history';
export const RECORD_HISTORY_REPOSITORY = new InjectionToken<
  AsyncRepository<RecordHistoryOperations>
>('RECORD_HISTORY_REPOSITORY');
