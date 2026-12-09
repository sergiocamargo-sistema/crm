import type {
  UserManagementResult,
  UserAccessRecord,
  UserAccessDraft,
  UserAccessBatchPatch,
  UserAccessBatchResult,
  UserAccessBatchTarget,
} from './user-access';
export { ACCESS_PERMISSIONS, MAX_USER_ACCESS_BATCH } from './user-access';
export type {
  AccessPermission,
  AccessRole,
  UserAccessDraft,
  UserAccessBatchPatch,
  UserAccessBatchResult,
  UserAccessBatchTarget,
  UserAccessRecord,
  AccessPermissionOption,
  AccessRoleOption,
  UserAccessHistory,
  UserManagementResult,
} from './user-access';
export interface UserManagementOperations {
  loadUserManagement(query: string): UserManagementResult;
  saveUserAccess(
    id: string | null,
    version: number | null,
    draft: UserAccessDraft,
  ): UserAccessRecord;
  saveUserAccessBatch(
    targets: readonly UserAccessBatchTarget[],
    patch: UserAccessBatchPatch,
  ): UserAccessBatchResult;
}
