import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { isValidAdminRole, type AdminRole } from '../shared/rbac';

export interface ServerFirebaseConfig {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

export interface TrustedAdminLookupRecord {
  uid: string;
  role: AdminRole;
  active: boolean;
  email?: string;
}

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface AppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function readAppletConfig(): AppletConfigFile {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as AppletConfigFile;
    }
  } catch {
    // Handled gracefully by callers
  }
  return {};
}

export function loadServerFirebaseConfig(): ServerFirebaseConfig {
  const fileConfig = readAppletConfig();

  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || fileConfig.projectId?.trim() || '';
  const firestoreDatabaseId =
    process.env.FIREBASE_DATABASE_ID?.trim() ||
    fileConfig.firestoreDatabaseId?.trim() ||
    '(default)';
  const storageBucket =
    process.env.FIREBASE_STORAGE_BUCKET?.trim() || fileConfig.storageBucket?.trim() || '';

  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error(
      'Firebase projectId is missing or still set to a placeholder. Configure firebase-applet-config.json or FIREBASE_PROJECT_ID.',
    );
  }
  if (firestoreDatabaseId === 'remixed-firestore-database-id') {
    throw new Error(
      'Firestore database ID is still set to a placeholder. Configure firebase-applet-config.json or FIREBASE_DATABASE_ID.',
    );
  }

  return {
    projectId,
    firestoreDatabaseId,
    storageBucket,
  };
}

export function getAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }
  const config = loadServerFirebaseConfig();
  return initializeApp({
    projectId: config.projectId,
    ...(config.storageBucket ? { storageBucket: config.storageBucket } : {}),
  });
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}

/**
 * Returns a Firebase Admin Firestore instance explicitly targeting the configured
 * named Firestore database (e.g. ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1).
 */
export function getAdminFirestore(): Firestore {
  const app = getAdminApp();
  const { firestoreDatabaseId } = loadServerFirebaseConfig();
  if (firestoreDatabaseId && firestoreDatabaseId !== '(default)') {
    return getFirestore(app, firestoreDatabaseId);
  }
  return getFirestore(app);
}

interface FirestoreRestDocument {
  fields?: {
    uid?: { stringValue?: string };
    email?: { stringValue?: string };
    role?: { stringValue?: string };
    active?: { booleanValue?: boolean };
  };
}

export function isCredentialOrIamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: unknown })?.code;
  return (
    code === 7 ||
    code === 16 ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('Unable to detect a Project Id') ||
    msg.includes('UNAUTHENTICATED')
  );
}

/**
 * Looks up `/admins/{uid}` from the configured named Firestore database.
 *
 * 1. Primary path: Firebase Admin SDK (`getAdminFirestore().collection('admins').doc(uid).get()`),
 *    used automatically in Cloud Run, user-owned GCP projects with IAM, and Firebase Emulator.
 * 2. Safe Starter-Tier fallback: If Admin SDK lacks Firestore IAM in a Google-hosted preview
 *    container, queries Google's official Firestore REST endpoint for `/admins/{uid}` using the
 *    caller's already-verified Firebase ID token. Firestore security rules enforce that a verified
 *    user can only `get` their own `/admins/{uid}` document and cannot tamper with it.
 */
export async function lookupTrustedAdminRecord(
  uid: string,
  verifiedIdToken?: string,
  firestoreOverride?: Firestore,
): Promise<TrustedAdminLookupRecord | null> {
  if (!VALID_DOC_ID_RE.test(uid)) {
    return null;
  }

  try {
    const db = firestoreOverride ?? getAdminFirestore();
    const snap = await db.collection('admins').doc(uid).get();
    if (!snap.exists) {
      return null;
    }
    const data = snap.data() as {
      uid?: unknown;
      role?: unknown;
      active?: unknown;
      email?: unknown;
    };
    if (data.uid !== uid || data.active !== true || !isValidAdminRole(data.role)) {
      return null;
    }
    return {
      uid,
      role: data.role,
      active: true,
      email: typeof data.email === 'string' ? data.email : undefined,
    };
  } catch (err) {
    if (
      firestoreOverride ||
      !verifiedIdToken ||
      !isCredentialOrIamError(err) ||
      process.env.FIRESTORE_EMULATOR_HOST
    ) {
      throw err;
    }
  }

  // Fallback for Google-hosted Starter Tier preview where Admin SDK lacks Firestore IAM:
  // Strictly targets Google's official Firestore API for the exact configured project + named DB.
  const { projectId, firestoreDatabaseId } = loadServerFirebaseConfig();
  const dbSegment = encodeURIComponent(firestoreDatabaseId);
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${dbSegment}/documents/admins/${encodeURIComponent(uid)}`;

  const response = await fetch(docUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${verifiedIdToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 404 || response.status === 403) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Trusted admin record lookup failed with HTTP ${response.status}`);
  }

  const doc = (await response.json()) as FirestoreRestDocument;
  const docUid = doc.fields?.uid?.stringValue;
  const docRole = doc.fields?.role?.stringValue;
  const docActive = doc.fields?.active?.booleanValue;
  const docEmail = doc.fields?.email?.stringValue;

  if (docUid !== uid || docActive !== true || !isValidAdminRole(docRole)) {
    return null;
  }

  return {
    uid,
    role: docRole,
    active: true,
    email: docEmail,
  };
}
