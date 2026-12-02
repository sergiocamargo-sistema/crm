import type { UserManagementResult, UserAccessRecord, UserAccessDraft } from './user-access';
export { ACCESS_PERMISSIONS } from './user-access';
export type {
  AccessPermission,
  AccessRole,
  UserAccessDraft,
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
}
