import { UserRole } from '../types/domain';

export type AdminRole = Exclude<UserRole, 'viewer'>;

export const VALID_ADMIN_ROLES: readonly AdminRole[] = [
  'super_admin',
  'catalogue_admin',
  'reviewer',
] as const;

export interface AuthPrincipal {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  adminRecordRole?: AdminRole | null;
  adminRecordActive?: boolean;
}

export function isValidAdminRole(role: unknown): role is AdminRole {
  return (
    role === 'super_admin' ||
    role === 'catalogue_admin' ||
    role === 'reviewer'
  );
}

/**
 * Pure UID-based RBAC resolution.
 *
 * Security Invariant:
 * - No hardcoded emails or environment email bypasses exist anywhere in runtime authorization.
 * - Administrator access requires:
 *   1. Authenticated Firebase UID
 *   2. Verified email (emailVerified === true)
 *   3. An active document in the trusted Firestore `/admins/{uid}` collection with a valid role.
 */
export function resolveUserRole(principal: AuthPrincipal | null): {
  role: UserRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  reason: string;
} {
  if (!principal || !principal.uid) {
    return {
      role: 'viewer',
      isAdmin: false,
      isSuperAdmin: false,
      reason: 'unauthenticated',
    };
  }

  if (!principal.emailVerified) {
    return {
      role: 'viewer',
      isAdmin: false,
      isSuperAdmin: false,
      reason: 'email_not_verified',
    };
  }

  if (principal.adminRecordActive === true && isValidAdminRole(principal.adminRecordRole)) {
    const role = principal.adminRecordRole;
    return {
      role,
      isAdmin: true,
      isSuperAdmin: role === 'super_admin',
      reason: 'trusted_admin_uid',
    };
  }

  // Newly registered or non-allowlisted users NEVER receive automatic admin privileges.
  return {
    role: 'viewer',
    isAdmin: false,
    isSuperAdmin: false,
    reason: 'not_authorized_admin',
  };
}

export type PermissionAction =
  | 'product:read'
  | 'product:create'
  | 'product:update'
  | 'product:status_change'
  | 'product:private_pricing_write'
  | 'product:variant_write'
  | 'product:bulk_validate'
  | 'admin:manage';

/**
 * Explicit Role-Permission Matrix enforced on server-side API routes and reflected in UI controls.
 *
 * - super_admin: full catalogue, product, pricing, variant, validation, and admin management access
 * - catalogue_admin: full catalogue, product, pricing, variant, and validation access (no admin management)
 * - reviewer: read-only product access plus controlled product status transitions ONLY
 * - viewer: no administrative permissions
 */
export const ROLE_PERMISSION_MATRIX: Readonly<
  Record<UserRole, Readonly<Record<PermissionAction, boolean>>>
> = {
  super_admin: {
    'product:read': true,
    'product:create': true,
    'product:update': true,
    'product:status_change': true,
    'product:private_pricing_write': true,
    'product:variant_write': true,
    'product:bulk_validate': true,
    'admin:manage': true,
  },
  catalogue_admin: {
    'product:read': true,
    'product:create': true,
    'product:update': true,
    'product:status_change': true,
    'product:private_pricing_write': true,
    'product:variant_write': true,
    'product:bulk_validate': true,
    'admin:manage': false,
  },
  reviewer: {
    'product:read': true,
    'product:create': false,
    'product:update': false,
    'product:status_change': true,
    'product:private_pricing_write': false,
    'product:variant_write': false,
    'product:bulk_validate': false,
    'admin:manage': false,
  },
  viewer: {
    'product:read': false,
    'product:create': false,
    'product:update': false,
    'product:status_change': false,
    'product:private_pricing_write': false,
    'product:variant_write': false,
    'product:bulk_validate': false,
    'admin:manage': false,
  },
};

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return ROLE_PERMISSION_MATRIX[role]?.[action] === true;
}

export function canPerformAdminMutation(role: UserRole): boolean {
  return role === 'super_admin' || role === 'catalogue_admin' || role === 'reviewer';
}

export function canManageAdmins(role: UserRole): boolean {
  return hasPermission(role, 'admin:manage');
}

export interface AdminMigrationRecord {
  uid: string;
  email: string;
  role: UserRole;
  active: boolean;
}

export interface MigrationReadinessResult {
  safeToDeployUidOnlyRules: boolean;
  activeSuperAdminCount: number;
  activeAdminCount: number;
  reason: 'ready' | 'no_active_super_admin' | 'invalid_records';
}

/**
 * Evaluates whether `/admins` contains at least one valid, active `super_admin` UID
 * before deploying UID-only Firestore/Storage rules (prevents permanent admin lockout).
 */
export function evaluateAdminMigrationReadiness(
  records: readonly AdminMigrationRecord[],
): MigrationReadinessResult {
  let activeSuperAdminCount = 0;
  let activeAdminCount = 0;

  for (const record of records) {
    if (!record || typeof record.uid !== 'string' || record.uid.trim().length === 0) {
      return {
        safeToDeployUidOnlyRules: false,
        activeSuperAdminCount: 0,
        activeAdminCount: 0,
        reason: 'invalid_records',
      };
    }
    if (record.active === true && isValidAdminRole(record.role)) {
      activeAdminCount += 1;
      if (record.role === 'super_admin') {
        activeSuperAdminCount += 1;
      }
    }
  }

  if (activeSuperAdminCount < 1) {
    return {
      safeToDeployUidOnlyRules: false,
      activeSuperAdminCount: 0,
      activeAdminCount,
      reason: 'no_active_super_admin',
    };
  }

  return {
    safeToDeployUidOnlyRules: true,
    activeSuperAdminCount,
    activeAdminCount,
    reason: 'ready',
  };
}
