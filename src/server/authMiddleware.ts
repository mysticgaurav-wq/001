import type { Request, Response, NextFunction } from 'express';
import {
  hasPermission,
  resolveUserRole,
  type AdminRole,
  type PermissionAction,
} from '../shared/rbac';
import { UserRole } from '../types/domain';
import { getAdminAuth, lookupTrustedAdminRecord } from './firebaseAdmin';

export interface VerifiedTokenPayload {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export type TokenVerifier = (idToken: string) => Promise<VerifiedTokenPayload>;

export interface AdminRecordResult {
  uid?: string;
  role: AdminRole;
  active: boolean;
}

export type AdminRecordLookup = (
  uid: string,
  idToken: string,
) => Promise<AdminRecordResult | null>;

export interface AuthenticatedContext {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  role: UserRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  reason: string;
}

/**
 * Verifies Firebase ID tokens using firebase-admin/auth without requiring IAM roles
 * (cryptographic verification against Google's public JWKS certificates).
 */
export function createFirebaseTokenVerifier(): TokenVerifier {
  return async (idToken: string): Promise<VerifiedTokenPayload> => {
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      email: decoded.email,
      email_verified: decoded.email_verified,
      name: decoded.name,
    };
  };
}

export function extractBearerToken(headerValue?: string): string | null {
  if (!headerValue) return null;
  const parts = headerValue.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return null;
  }
  const token = parts[1].trim();
  return token.length >= 20 ? token : null;
}

export function createRequireAuthMiddleware(options?: {
  verifier?: TokenVerifier;
  adminLookup?: AdminRecordLookup;
  requireAdmin?: boolean;
}) {
  const verifier = options?.verifier ?? createFirebaseTokenVerifier();
  const adminLookup = options?.adminLookup ?? lookupTrustedAdminRecord;
  const requireAdmin = options?.requireAdmin ?? true;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'unauthorized',
        message: 'Missing or malformed Authorization Bearer token.',
      });
      return;
    }

    let decoded: VerifiedTokenPayload;
    try {
      decoded = await verifier(token);
    } catch {
      res.status(401).json({
        error: 'invalid_token',
        message: 'Firebase ID token verification failed or token has expired.',
      });
      return;
    }

    let adminRecord: AdminRecordResult | null = null;
    if (decoded.email_verified === true) {
      try {
        adminRecord = await adminLookup(decoded.uid, token);
      } catch {
        // Fail closed: if trusted /admins/{uid} cannot be verified, deny admin privileges.
        adminRecord = null;
      }
    }

    const rbac = resolveUserRole({
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: decoded.email_verified === true,
      adminRecordRole: adminRecord?.role ?? null,
      adminRecordActive: adminRecord?.active === true,
    });

    const authUser: AuthenticatedContext = {
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: decoded.email_verified === true,
      role: rbac.role,
      isAdmin: rbac.isAdmin,
      isSuperAdmin: rbac.isSuperAdmin,
      reason: rbac.reason,
    };

    res.locals.authUser = authUser;

    if (requireAdmin && !authUser.isAdmin) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Administrator access requires an active UID record in the trusted admins collection.',
        reason: authUser.reason,
      });
      return;
    }

    next();
  };
}

/**
 * Enforces an explicit permission from ROLE_PERMISSION_MATRIX after `requireAdmin` has populated `res.locals.authUser`.
 */
export function createRequirePermissionMiddleware(action: PermissionAction) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const authUser = res.locals.authUser as AuthenticatedContext | undefined;
    if (!authUser || !authUser.isAdmin) {
      res.status(403).json({
        error: 'forbidden',
        message: 'Administrator access requires an active UID record in the trusted admins collection.',
      });
      return;
    }

    if (!hasPermission(authUser.role, action)) {
      res.status(403).json({
        error: 'insufficient_role_permission',
        message: `Role "${authUser.role}" does not have permission "${action}".`,
        role: authUser.role,
        requiredPermission: action,
      });
      return;
    }

    next();
  };
}
