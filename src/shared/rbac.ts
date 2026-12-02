import { UserRole } from '../types/domain';

export interface AuthPrincipal {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  adminRecordRole?: Exclude<UserRole, 'viewer'> | null;
  adminRecordActive?: boolean;
}

export const DEFAULT_BOOTSTRAP_ADMINS = ['aravavin@gmail.com'] as const;

export function parseBootstrapAdminEmails(envValue?: string): string[] {
  const fromEnv = (envValue ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 3 && e.includes('@'));

  return Array.from(new Set([...DEFAULT_BOOTSTRAP_ADMINS, ...fromEnv]));
}

export function resolveUserRole(
  principal: AuthPrincipal | null,
  bootstrapEmails: readonly string[] = DEFAULT_BOOTSTRAP_ADMINS,
): {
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

  const normalizedEmail = (principal.email ?? '').trim().toLowerCase();
  const normalizedAllowlist = bootstrapEmails.map((e) => e.trim().toLowerCase());

  if (normalizedEmail && normalizedAllowlist.includes(normalizedEmail)) {
    return {
      role: 'super_admin',
      isAdmin: true,
      isSuperAdmin: true,
      reason: 'bootstrap_super_admin',
    };
  }

  if (principal.adminRecordActive && principal.adminRecordRole) {
    const role = principal.adminRecordRole;
    return {
      role,
      isAdmin: true,
      isSuperAdmin: role === 'super_admin',
      reason: 'admin_allowlist',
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

export function canPerformAdminMutation(role: UserRole): boolean {
  return role === 'super_admin' || role === 'catalogue_admin' || role === 'reviewer';
}

export function canManageAdmins(role: UserRole): boolean {
  return role === 'super_admin';
}
