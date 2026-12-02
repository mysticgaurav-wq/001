import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { parseBootstrapAdminEmails, resolveUserRole } from '../shared/rbac';
import { UserRole } from '../types/domain';

export interface VerifiedTokenPayload {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export type TokenVerifier = (idToken: string) => Promise<VerifiedTokenPayload>;

export interface AuthenticatedContext {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  role: UserRole;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  reason: string;
}

function loadFirebaseProjectId(): string | null {
  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID.trim().length > 0) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
      if (raw.projectId && raw.projectId !== 'remixed-project-id') {
        return raw.projectId;
      }
    }
  } catch {
    // Fallback handled gracefully below
  }
  return null;
}

/**
 * Verifies Firebase ID tokens using firebase-admin/auth without requiring IAM roles
 * (cryptographic verification against Google's public JWKS certificates).
 */
export function createFirebaseTokenVerifier(): TokenVerifier {
  const projectId = loadFirebaseProjectId();

  return async (idToken: string): Promise<VerifiedTokenPayload> => {
    if (!projectId) {
      throw new Error('Firebase project ID is not configured');
    }
    const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
    const decoded = await getAuth(app).verifyIdToken(idToken);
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
  requireAdmin?: boolean;
  bootstrapAdminEmails?: string[];
}) {
  const verifier = options?.verifier ?? createFirebaseTokenVerifier();
  const requireAdmin = options?.requireAdmin ?? true;
  const bootstrapEmails =
    options?.bootstrapAdminEmails ?? parseBootstrapAdminEmails(process.env.BOOTSTRAP_ADMIN_EMAILS);

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'unauthorized',
        message: 'Missing or malformed Authorization Bearer token.',
      });
      return;
    }

    try {
      const decoded = await verifier(token);
      const rbac = resolveUserRole(
        {
          uid: decoded.uid,
          email: decoded.email ?? null,
          emailVerified: decoded.email_verified === true,
        },
        bootstrapEmails,
      );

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
          message: 'Administrator access is required for this endpoint.',
          reason: authUser.reason,
        });
        return;
      }

      next();
    } catch {
      res.status(401).json({
        error: 'invalid_token',
        message: 'Firebase ID token verification failed or token has expired.',
      });
    }
  };
}
