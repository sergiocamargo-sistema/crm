import type { CursorPage, PageRequest } from './pagination';
import type {
  UserAccessHistory,
  UserAccessLookup,
  UserManagementResult,
  UserAccessRecord,
  UserAccessDraft,
  UserAccessBatchPatch,
  UserAccessBatchResult,
  UserAccessBatchTarget,
} from './user-access';
export { ACCESS_PERMISSIONS, MAX_USER_ACCESS_BATCH } from './user-access';
export type {
  UserAccessLookup,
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
  loadUserManagement(query: string, includeHistory?: boolean): UserManagementResult;
  loadUserAccessTargets(targets: readonly UserAccessLookup[]): readonly UserAccessRecord[];
  loadUserAccessHistory(page: PageRequest): CursorPage<UserAccessHistory>;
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
