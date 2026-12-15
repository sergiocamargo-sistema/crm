export const MODULE_ACCESS_PERMISSIONS = [
  'citizens.access',
  'tasks.access',
  'requests.access',
  'conversations.access',
  'bills.access',
  'laws.access',
  'reports.access',
  'automations.access',
  'referrals.access',
] as const;

export const ACCESS_PERMISSIONS = [
  ...MODULE_ACCESS_PERMISSIONS,
  'records.read',
  'records.write',
  'records.revert',
  'catalogs.manage',
  'automations.manage',
  'labels.manage',
  'labels.print',
  'files.upload',
  'search.sync',
  'access.manage',
  'backups.notify',
] as const;
export type AccessPermission = (typeof ACCESS_PERMISSIONS)[number];
export const MAX_USER_ACCESS_BATCH = 100;

export type AccessRole = 'admin' | 'member';
export interface UserAccessDraft {
  readonly name: string;
  readonly email: string;
  readonly role: AccessRole;
  readonly active: boolean;
  /** null herda o perfil; [] remove todas as permissões. */
  readonly permissions: readonly AccessPermission[] | null;
}
export interface UserAccessBatchTarget {
  readonly id: string;
  readonly version: number;
}

export interface UserAccessBatchPatch {
  readonly role: AccessRole | null;
  readonly active: boolean | null;
  readonly permissions:
    | { readonly mode: 'keep' | 'profile' }
    | { readonly mode: 'add' | 'remove' | 'replace'; readonly values: readonly AccessPermission[] };
}

export interface UserAccessBatchResult {
  readonly users: readonly UserAccessRecord[];
  readonly changedCount: number;
}

export interface UserAccessRecord extends UserAccessDraft {
  readonly id: string;
  readonly version: number;
  readonly uid: string | null;
  readonly status: 'pending' | 'linked';
  readonly effectivePermissions: readonly AccessPermission[];
}
export interface AccessPermissionOption {
  readonly id: AccessPermission;
  readonly name: string;
  readonly description: string;
  readonly adminOnly: boolean;
}
export interface AccessRoleOption {
  readonly id: AccessRole;
  readonly name: string;
  readonly description: string;
  readonly permissions: readonly AccessPermission[];
}
export interface UserAccessHistory {
  readonly id: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly subjectId: string;
  readonly occurredAt: string;
  readonly before: UserAccessDraft | null;
  readonly after: UserAccessDraft;
}
export interface UserManagementResult {
  readonly actorId: string;
  readonly users: readonly UserAccessRecord[];
  readonly total: number;
  readonly permissions: readonly AccessPermissionOption[];
  readonly roles: readonly AccessRoleOption[];
  readonly history: readonly UserAccessHistory[];
}

export interface UserAccessLookup {
  readonly id: string;
  readonly email?: string;
}
