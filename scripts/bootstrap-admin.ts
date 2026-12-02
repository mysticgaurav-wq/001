#!/usr/bin/env tsx
/**
 * Walldecor99 Catalogue Studio — Explicit Trusted Server-Side Admin Bootstrap CLI
 *
 * Security Purpose:
 * - Provisions or verifies a UID-based administrator record in `/admins/{uid}` inside
 *   the named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`)
 *   without embedding any permanent hardcoded admin email in security rules or runtime code.
 * - Designed for explicit execution by a trusted operator using Application Default
 *   Credentials (Cloud Run Job / local `gcloud auth application-default login`) or against
 *   the local Firebase Emulator (`FIRESTORE_EMULATOR_HOST`).
 *
 * Usage:
 *   # 1. Verify existing active super_admin records & 9 categories before deploying UID-only rules
 *   npm run bootstrap:admin -- --verify-only
 *
 *   # 2. Preview bootstrap payload without writing
 *   npm run bootstrap:admin -- --uid <FIREBASE_UID> --email <VERIFIED_EMAIL> --dry-run
 *
 *   # 3. Bootstrap / upsert trusted super_admin UID record (explicit write)
 *   npm run bootstrap:admin -- --uid <FIREBASE_UID> --email <VERIFIED_EMAIL> --role super_admin
 */

import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminFirestore, loadServerFirebaseConfig } from '../src/server/firebaseAdmin';
import {
  evaluateAdminMigrationReadiness,
  isValidAdminRole,
  type AdminRole,
} from '../src/shared/rbac';
import { SCHEMA_VERSION, type UserRole } from '../src/types/domain';

export interface BootstrapCliArgs {
  uid?: string;
  email?: string;
  role: AdminRole;
  verifyOnly: boolean;
  dryRun: boolean;
  confirmOwnerAuthorization: boolean;
}

const VALID_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseBootstrapArgs(argv: string[]): BootstrapCliArgs {
  const args: BootstrapCliArgs = {
    role: 'super_admin',
    verifyOnly: false,
    dryRun: false,
    confirmOwnerAuthorization: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--verify-only') {
      args.verifyOnly = true;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--confirm-owner-authorization') {
      args.confirmOwnerAuthorization = true;
    } else if (token === '--uid' && argv[i + 1]) {
      args.uid = argv[++i].trim();
    } else if (token === '--email' && argv[i + 1]) {
      args.email = argv[++i].trim().toLowerCase();
    } else if (token === '--role' && argv[i + 1]) {
      const candidate = argv[++i].trim();
      if (!isValidAdminRole(candidate)) {
        throw new Error(
          `Invalid --role "${candidate}". Allowed values: super_admin, catalogue_admin, reviewer.`,
        );
      }
      args.role = candidate;
    }
  }

  return args;
}

export function assertExplicitOwnerAuthorization(args: BootstrapCliArgs): void {
  if (!args.verifyOnly && !args.dryRun && !args.confirmOwnerAuthorization) {
    throw new Error(
      'Refusing to write privileged /admins/{uid} record without explicit owner authorization. ' +
        'Run with --dry-run first to inspect the exact target database & payload, then re-run with --confirm-owner-authorization.',
    );
  }
}

export function validateBootstrapPayload(input: {
  uid: string;
  email: string;
  role: AdminRole;
}): {
  uid: string;
  email: string;
  role: AdminRole;
  active: true;
  grantedBy: string;
  schemaVersion: number;
} {
  const uid = input.uid.trim();
  const email = input.email.trim().toLowerCase();

  if (!VALID_UID_RE.test(uid)) {
    throw new Error('Invalid UID format. Expected 1–128 alphanumeric, underscore, or hyphen characters.');
  }
  if (!VALID_EMAIL_RE.test(email) || email.length > 254) {
    throw new Error('Invalid email address format.');
  }
  if (!isValidAdminRole(input.role)) {
    throw new Error('Invalid administrator role.');
  }

  return {
    uid,
    email,
    role: input.role,
    active: true,
    grantedBy: 'server_bootstrap_cli',
    schemaVersion: SCHEMA_VERSION,
  };
}

async function runCli(): Promise<void> {
  const args = parseBootstrapArgs(process.argv.slice(2));
  const config = loadServerFirebaseConfig();
  const db = getAdminFirestore();

  console.log('[bootstrap-admin] Target Firebase Project:', config.projectId);
  console.log('[bootstrap-admin] Target Firestore Database:', config.firestoreDatabaseId);
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('[bootstrap-admin] Running against Firestore Emulator:', process.env.FIRESTORE_EMULATOR_HOST);
  }

  if (args.verifyOnly) {
    const adminsSnap = await db.collection('admins').get();
    const categoriesSnap = await db.collection('categories').get();

    const parsedRecords = adminsSnap.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        uid: String(data.uid ?? docSnap.id),
        email: String(data.email ?? ''),
        role: String(data.role ?? 'viewer') as UserRole,
        active: data.active === true,
      };
    });

    const readiness = evaluateAdminMigrationReadiness(parsedRecords);

    console.log(
      `[bootstrap-admin] Active super_admin records in /admins: ${readiness.activeSuperAdminCount} (total active admins: ${readiness.activeAdminCount})`,
    );
    for (const rec of parsedRecords) {
      console.log(`  - uid=${rec.uid} email=${rec.email} role=${rec.role} active=${rec.active}`);
    }
    console.log(`[bootstrap-admin] Existing categories count: ${categoriesSnap.size}`);

    if (!readiness.safeToDeployUidOnlyRules) {
      console.error(
        '[bootstrap-admin] LOCKOUT WARNING: Zero active super_admin records exist in /admins. ' +
          'Do NOT deploy UID-only firestore.rules until at least one legitimate super_admin UID is registered.',
      );
      process.exit(2);
    }
    console.log(
      '[bootstrap-admin] Lockout safety check PASSED: at least one active super_admin UID is registered.',
    );
    return;
  }

  assertExplicitOwnerAuthorization(args);

  let resolvedUid = args.uid;
  let resolvedEmail = args.email;

  // Optionally resolve UID from Firebase Auth by verified email when Auth Admin IAM is granted
  if (!resolvedUid && resolvedEmail) {
    const userRecord = await getAdminAuth().getUserByEmail(resolvedEmail);
    if (!userRecord.emailVerified) {
      throw new Error(
        `Refusing to bootstrap unverified account (${resolvedEmail}). Verify the email first.`,
      );
    }
    resolvedUid = userRecord.uid;
    resolvedEmail = (userRecord.email ?? resolvedEmail).toLowerCase();
  }

  if (!resolvedUid || !resolvedEmail) {
    throw new Error(
      'Missing required arguments. Provide --uid <FIREBASE_UID> --email <EMAIL> (or --verify-only).',
    );
  }

  const record = validateBootstrapPayload({
    uid: resolvedUid,
    email: resolvedEmail,
    role: args.role,
  });

  if (args.dryRun) {
    console.log('[bootstrap-admin] DRY RUN — no writes performed.');
    console.log(JSON.stringify({ path: `admins/${record.uid}`, data: record }, null, 2));
    return;
  }

  const adminRef = db.collection('admins').doc(record.uid);
  const existing = await adminRef.get();

  const batch = db.batch();
  if (existing.exists) {
    batch.update(adminRef, {
      role: record.role,
      active: true,
      grantedBy: record.grantedBy,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    batch.set(adminRef, {
      ...record,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const logId = `log_bootstrap_${Date.now().toString(36)}`;
  batch.set(db.collection('auditLogs').doc(logId), {
    id: logId,
    actorUid: record.uid,
    actorEmail: record.email,
    action: existing.exists ? 'admin.bootstrap_verify_update' : 'admin.bootstrap_create',
    entityType: 'admin',
    entityId: record.uid,
    summary: `Server-side bootstrap ensured ${record.role} access for UID ${record.uid}`,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  await batch.commit();
  console.log(
    `[bootstrap-admin] SUCCESS: /admins/${record.uid} is now active with role="${record.role}" in database "${config.firestoreDatabaseId}".`,
  );
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runCli().catch((err) => {
    console.error('[bootstrap-admin] ERROR:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
