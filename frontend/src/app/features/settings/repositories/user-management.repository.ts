import { InjectionToken } from '@angular/core';
import type { AsyncRepository } from '../../../domain/contracts/backend-api';
import type { UserManagementOperations } from '../../../domain/contracts/user-management';

export type UserManagementRepository = AsyncRepository<UserManagementOperations>;
export const USER_MANAGEMENT_REPOSITORY = new InjectionToken<UserManagementRepository>(
  'UserManagementRepository',
);
