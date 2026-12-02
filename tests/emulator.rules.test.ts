/**
 * Walldecor99 Catalogue Studio — Firebase Local Emulator Integration Tests
 *
 * Uses `@firebase/rules-unit-testing` + modular Firebase v12 SDK + Firebase Admin SDK
 * against REAL Firestore & Cloud Storage emulators on an isolated `demo-*` project,
 * explicitly targeting the named Firestore database `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`.
 *
 * Run locally or in GitHub Actions CI (requires Java 21, Node.js 22, and Firebase CLI):
 *   firebase emulators:exec --project demo-walldecor99-phase1a --only firestore,storage "npm run test:emulator"
 */

import test, { after, afterEach, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import http from 'node:http';
import path from 'path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  connectStorageEmulator,
  deleteObject,
  getBytes,
  getStorage,
  ref,
  uploadString,
  type FirebaseStorage,
} from 'firebase/storage';
import {
  deleteApp as deleteAdminApp,
  initializeApp as initializeAdminApp,
  type App as AdminApp,
} from 'firebase-admin/app';
import {
  getFirestore as getAdminFirestoreSdk,
  type Firestore as AdminFirestore,
} from 'firebase-admin/firestore';
import { createApp } from '../server';
import type { TokenVerifier } from '../src/server/authMiddleware';
import { INITIAL_CATEGORY_TEMPLATES, SCHEMA_VERSION } from '../src/types/domain';

process.env.NODE_ENV = 'test';

const ROOT = process.cwd();
const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-walldecor99-phase1a';
const NAMED_DATABASE_ID =
  process.env.FIREBASE_DATABASE_ID || 'ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1';
const STORAGE_BUCKET =
  process.env.FIREBASE_STORAGE_BUCKET || `${PROJECT_ID}.firebasestorage.app`;

const FIRESTORE_RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf-8');
const STORAGE_RULES = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf-8');

const SUPER_ADMIN_UID = 'uid_super_admin_verified';
const CATALOGUE_ADMIN_UID = 'uid_catalogue_admin_verified';
const REVIEWER_UID = 'uid_reviewer_verified';
const INACTIVE_ADMIN_UID = 'uid_inactive_admin';
const VIEWER_UID = 'uid_viewer_non_admin';
const UNVERIFIED_UID = 'uid_unverified_user';
const DEFAULT_DB_ONLY_UID = 'uid_default_db_only_admin';

const TOKEN_SUPER_ADMIN = 'emul-token-super-admin-0000001';
const TOKEN_CATALOGUE_ADMIN = 'emul-token-catalogue-admin-002';
const TOKEN_REVIEWER = 'emul-token-reviewer-0000000003';
const TOKEN_INACTIVE_ADMIN = 'emul-token-inactive-admin-0004';
const TOKEN_VIEWER = 'emul-token-viewer-000000000005';
const TOKEN_UNVERIFIED_ADMIN = 'emul-token-unverified-admin-06';

let testEnv: RulesTestEnvironment;
let fsHost: { host: string; port: number };
let stHost: { host: string; port: number };
let appCounter = 0;
const activeClientApps: FirebaseApp[] = [];
let sharedAdminApp: AdminApp;
let sharedAdminDb: AdminFirestore;
let apiServer: http.Server;
let apiBaseUrl: string;

function parseHostPort(envVal: string | undefined, defaultHost: string, defaultPort: number) {
  if (!envVal) return { host: defaultHost, port: defaultPort };
  const [host, portStr] = envVal.split(':');
  return { host: host || defaultHost, port: Number(portStr) || defaultPort };
}

type MockUserToken =
  | string
  | {
      sub: string;
      user_id: string;
      email?: string;
      email_verified?: boolean;
    };

function createTestClients(
  mockUserToken?: MockUserToken,
  databaseId: string = NAMED_DATABASE_ID,
): { db: Firestore; storage: FirebaseStorage } {
  const app = initializeApp(
    {
      projectId: PROJECT_ID,
      storageBucket: STORAGE_BUCKET,
    },
    `wd99_emul_client_${++appCounter}`,
  );
  activeClientApps.push(app);

  const db = databaseId === '(default)' ? getFirestore(app) : getFirestore(app, databaseId);
  connectFirestoreEmulator(
    db,
    fsHost.host,
    fsHost.port,
    mockUserToken !== undefined ? { mockUserToken } : undefined,
  );

  const storage = getStorage(app, `gs://${STORAGE_BUCKET}`);
  connectStorageEmulator(
    storage,
    stHost.host,
    stHost.port,
    mockUserToken !== undefined ? { mockUserToken } : undefined,
  );

  return { db, storage };
}

function authClients(
  uid: string,
  email: string,
  emailVerified = true,
  databaseId: string = NAMED_DATABASE_ID,
) {
  return createTestClients(
    {
      sub: uid,
      user_id: uid,
      email,
      email_verified: emailVerified,
    },
    databaseId,
  );
}

async function clearNamedDatabase(databaseId: string): Promise<void> {
  const url = `http://${fsHost.host}:${fsHost.port}/emulator/v1/projects/${encodeURIComponent(
    PROJECT_ID,
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
  const resp = await fetch(url, { method: 'DELETE' });
  if (!resp.ok) {
    throw new Error(`Failed to clear Firestore emulator DB "${databaseId}": ${await resp.text()}`);
  }
}

/**
 * Ensures negative security tests fail specifically due to rule denial (PERMISSION_DENIED)
 * and NEVER pass falsely because an unrelated rule crashed or exceeded the 1,000-expression limit.
 */
async function assertPermissionDenied<T>(promise: Promise<T>, label: string): Promise<void> {
  const err = (await assertFails(promise)) as { code?: string; message?: string };
  const msg = String(err?.message ?? err ?? '');
  const code = String(err?.code ?? '');
  assert.doesNotMatch(
    msg,
    /maximum evaluation limit|1000 expressions|evaluation error|Null value error/i,
    `Negative test "${label}" failed due to a rules evaluation/limit error instead of security denial: ${msg}`,
  );
  assert.match(
    `${code} ${msg}`,
    /permission[-_]denied|PERMISSION_DENIED|unauthorized|false for '(create|update|delete|get|list)'/i,
    `Negative test "${label}" did not fail with PERMISSION_DENIED: ${code} ${msg}`,
  );
}

const emulatorTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === TOKEN_SUPER_ADMIN) {
    return { uid: SUPER_ADMIN_UID, email: 'owner@walldecor99.in', email_verified: true };
  }
  if (token === TOKEN_CATALOGUE_ADMIN) {
    return { uid: CATALOGUE_ADMIN_UID, email: 'catalogue@walldecor99.in', email_verified: true };
  }
  if (token === TOKEN_REVIEWER) {
    return { uid: REVIEWER_UID, email: 'reviewer@walldecor99.in', email_verified: true };
  }
  if (token === TOKEN_INACTIVE_ADMIN) {
    return { uid: INACTIVE_ADMIN_UID, email: 'revoked@walldecor99.in', email_verified: true };
  }
  if (token === TOKEN_VIEWER) {
    return { uid: VIEWER_UID, email: 'viewer@example.com', email_verified: true };
  }
  if (token === TOKEN_UNVERIFIED_ADMIN) {
    return { uid: SUPER_ADMIN_UID, email: 'owner@walldecor99.in', email_verified: false };
  }
  throw new Error('Invalid emulator test token');
};

async function apiRequest(
  method: string,
  routePath: string,
  options?: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  },
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers ?? {}),
  };
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const resp = await fetch(`${apiBaseUrl}${routePath}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: resp.status, json };
}

before(async () => {
  fsHost = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1', 8080);
  stHost = parseHostPort(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1', 9199);

  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: fsHost.host,
      port: fsHost.port,
      rules: FIRESTORE_RULES,
    },
    storage: {
      host: stHost.host,
      port: stHost.port,
      rules: STORAGE_RULES,
    },
  });

  // Boot the real Express API backed by Admin SDK targeting the exact named Firestore Emulator DB
  sharedAdminApp = initializeAdminApp({ projectId: PROJECT_ID }, 'wd99_emul_express_admin');
  sharedAdminDb = getAdminFirestoreSdk(sharedAdminApp, NAMED_DATABASE_ID);
  const app = createApp({
    verifier: emulatorTokenVerifier,
    firestore: sharedAdminDb,
    rateLimitMaxRequests: 1000,
    rateLimitWindowMs: 60_000,
  });
  apiServer = http.createServer(app);
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const address = apiServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind emulator API test server');
  }
  apiBaseUrl = `http://127.0.0.1:${address.port}`;
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await clearNamedDatabase(NAMED_DATABASE_ID);

  // Seed trusted /admins/{uid} records, 9 configurable categories, and sample reference entities
  const { db } = createTestClients('owner', NAMED_DATABASE_ID);

  await setDoc(doc(db, 'admins', SUPER_ADMIN_UID), {
    uid: SUPER_ADMIN_UID,
    email: 'owner@walldecor99.in',
    role: 'super_admin',
    active: true,
    grantedBy: 'server_bootstrap_cli',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  await setDoc(doc(db, 'admins', CATALOGUE_ADMIN_UID), {
    uid: CATALOGUE_ADMIN_UID,
    email: 'catalogue@walldecor99.in',
    role: 'catalogue_admin',
    active: true,
    grantedBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  await setDoc(doc(db, 'admins', REVIEWER_UID), {
    uid: REVIEWER_UID,
    email: 'reviewer@walldecor99.in',
    role: 'reviewer',
    active: true,
    grantedBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  await setDoc(doc(db, 'admins', INACTIVE_ADMIN_UID), {
    uid: INACTIVE_ADMIN_UID,
    email: 'revoked@walldecor99.in',
    role: 'catalogue_admin',
    active: false,
    grantedBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  const batch = writeBatch(db);
  INITIAL_CATEGORY_TEMPLATES.forEach((tpl, idx) => {
    const id = `cat_${tpl.slug.replace(/-/g, '_')}`;
    batch.set(doc(db, 'categories', id), {
      id,
      name: tpl.name,
      nameHi: tpl.nameHi,
      slug: tpl.slug,
      description: tpl.description,
      sortOrder: idx + 1,
      defaultSellingUnit: tpl.defaultSellingUnit,
      isArchived: false,
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    });
  });

  // Related master data entities used for referential integrity verification
  batch.set(doc(db, 'subcategories', 'sub_textured_linen'), {
    id: 'sub_textured_linen',
    categoryId: 'cat_wallpaper',
    name: 'Textured Linen',
    nameHi: null,
    slug: 'textured-linen',
    description: 'Non-woven textured linen wallpapers',
    sortOrder: 1,
    isArchived: false,
    createdBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  batch.set(doc(db, 'subcategories', 'sub_fluted_wood'), {
    id: 'sub_fluted_wood',
    categoryId: 'cat_wall_panels',
    name: 'Fluted Wood',
    nameHi: null,
    slug: 'fluted-wood',
    description: 'Architectural fluted wall panels',
    sortOrder: 1,
    isArchived: false,
    createdBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  batch.set(doc(db, 'brands', 'brd_atelier'), {
    id: 'brd_atelier',
    name: 'Atelier Surfaces',
    code: 'ATELIER',
    originCountry: 'India',
    website: 'https://atelier.example.in',
    defaultSupplierId: 'sup_delhi_01',
    description: 'Architectural wallpaper & panel studio',
    isArchived: false,
    createdBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  batch.set(doc(db, 'suppliers', 'sup_delhi_01'), {
    id: 'sup_delhi_01',
    name: 'Kirti Interior Distributors',
    code: 'KIRTI_DEL',
    contactPerson: 'Rajesh Verma',
    phone: '+91-9811000000',
    email: 'orders@kirti.example.in',
    gstin: null,
    city: 'New Delhi',
    state: 'Delhi',
    paymentTerms: 'Net 30',
    notes: null,
    isArchived: false,
    createdBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  batch.set(doc(db, 'catalogues', 'catlg_spring_2026'), {
    id: 'catlg_spring_2026',
    title: 'Spring Architectural Collection 2026',
    code: 'SPRING_2026',
    supplierId: 'sup_delhi_01',
    brandId: 'brd_atelier',
    categoryId: 'cat_wallpaper',
    editionYear: 2026,
    pageCount: 120,
    sourcePdfStoragePath: null,
    status: 'active',
    notes: null,
    createdBy: SUPER_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  await batch.commit();
});

afterEach(async () => {
  while (activeClientApps.length > 0) {
    const app = activeClientApps.pop();
    if (app) {
      await deleteApp(app).catch(() => {});
    }
  }
});

after(async () => {
  if (apiServer) {
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
  }
  if (sharedAdminApp) {
    await deleteAdminApp(sharedAdminApp).catch(() => {});
  }
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('1. Unauthorized access: unauthenticated, viewer, unverified, and inactive-admin users are denied across private collections', async () => {
  const { db: unauthDb } = createTestClients(undefined);
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: unverifiedDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', false);
  const { db: inactiveDb } = authClients(INACTIVE_ADMIN_UID, 'revoked@walldecor99.in', true);

  await assertFails(getDocs(collection(unauthDb, 'categories')));
  await assertFails(getDocs(collection(unauthDb, 'suppliers')));
  await assertFails(getDocs(collection(unauthDb, 'products')));
  await assertFails(getDocs(collection(unauthDb, 'auditLogs')));
  await assertFails(getDocs(collection(viewerDb, 'categories')));
  await assertFails(getDocs(collection(viewerDb, 'suppliers')));
  await assertFails(getDocs(collection(viewerDb, 'products')));
  await assertFails(getDocs(collection(unverifiedDb, 'categories')));
  await assertFails(getDocs(collection(inactiveDb, 'categories')));
  await assertFails(getDocs(collection(inactiveDb, 'suppliers')));
});

test('2. Administrator authorization: verified active super_admin, catalogue_admin, and reviewer roles operate within their exact scopes', async () => {
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);
  const { db: catAdminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);
  const { db: reviewerDb } = authClients(REVIEWER_UID, 'reviewer@walldecor99.in', true);

  // All 3 active admin roles can read categories and their own /admins/{uid} record
  assert.equal((await assertSucceeds(getDocs(collection(superAdminDb, 'categories')))).size, 9);
  assert.equal((await assertSucceeds(getDocs(collection(catAdminDb, 'categories')))).size, 9);
  assert.equal((await assertSucceeds(getDocs(collection(reviewerDb, 'categories')))).size, 9);
  await assertSucceeds(getDoc(doc(catAdminDb, 'admins', CATALOGUE_ADMIN_UID)));
  await assertSucceeds(getDoc(doc(reviewerDb, 'admins', REVIEWER_UID)));

  // Only super_admin can list /admins; catalogue_admin and reviewer are denied
  await assertSucceeds(getDocs(collection(superAdminDb, 'admins')));
  await assertFails(getDocs(collection(catAdminDb, 'admins')));
  await assertFails(getDocs(collection(reviewerDb, 'admins')));

  // super_admin can grant and deactivate another admin UID
  await assertSucceeds(
    setDoc(doc(superAdminDb, 'admins', 'uid_new_ops'), {
      uid: 'uid_new_ops',
      email: 'ops2@walldecor99.in',
      role: 'reviewer',
      active: true,
      grantedBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );
  await assertSucceeds(
    updateDoc(doc(superAdminDb, 'admins', 'uid_new_ops'), {
      active: false,
      grantedBy: SUPER_ADMIN_UID,
      updatedAt: serverTimestamp(),
    }),
  );
});

test('3. Privilege escalation: self-admin creation, /users role tampering, non-super-admin /admins mutations, and self-delete are blocked', async () => {
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: catAdminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  // Viewer cannot create their own /admins/{uid} doc
  await assertFails(
    setDoc(doc(viewerDb, 'admins', VIEWER_UID), {
      uid: VIEWER_UID,
      email: 'viewer@example.com',
      role: 'super_admin',
      active: true,
      grantedBy: VIEWER_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Viewer cannot self-assign role: 'super_admin' or status: 'active' in /users/{uid}
  await assertFails(
    setDoc(doc(viewerDb, 'users', VIEWER_UID), {
      uid: VIEWER_UID,
      email: 'viewer@example.com',
      displayName: 'Viewer',
      photoUrl: null,
      role: 'super_admin',
      status: 'active',
      preferredLocale: 'en',
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Viewer CAN create pending viewer profile, then CANNOT escalate role on update
  await assertSucceeds(
    setDoc(doc(viewerDb, 'users', VIEWER_UID), {
      uid: VIEWER_UID,
      email: 'viewer@example.com',
      displayName: 'Viewer',
      photoUrl: null,
      role: 'viewer',
      status: 'pending',
      preferredLocale: 'en',
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  await assertFails(
    updateDoc(doc(viewerDb, 'users', VIEWER_UID), {
      role: 'catalogue_admin',
      updatedAt: serverTimestamp(),
    }),
  );

  // catalogue_admin CANNOT grant admin access in /admins
  await assertFails(
    setDoc(doc(catAdminDb, 'admins', 'uid_escalated'), {
      uid: 'uid_escalated',
      email: 'escalated@walldecor99.in',
      role: 'super_admin',
      active: true,
      grantedBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // super_admin CANNOT self-delete their own /admins/{uid} doc
  await assertFails(deleteDoc(doc(superAdminDb, 'admins', SUPER_ADMIN_UID)));
});

test('4. Admin migration security: unauthorized users cannot repeat admin migration bootstrap while verified active super_admin persists cleanly', async () => {
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: inactiveDb } = authClients(INACTIVE_ADMIN_UID, 'revoked@walldecor99.in', true);
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  // Non-admin user attempting to replay the one-time migration batch MUST be denied
  const viewerReplayBatch = writeBatch(viewerDb);
  viewerReplayBatch.set(doc(viewerDb, 'admins', VIEWER_UID), {
    uid: VIEWER_UID,
    email: 'viewer@example.com',
    role: 'super_admin',
    active: true,
    grantedBy: VIEWER_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  viewerReplayBatch.set(doc(viewerDb, 'auditLogs', 'log_malicious_migration'), {
    id: 'log_malicious_migration',
    actorUid: VIEWER_UID,
    actorEmail: 'viewer@example.com',
    action: 'admin.uid_migration_bootstrap',
    entityType: 'admin',
    entityId: VIEWER_UID,
    summary: 'Unauthorized migration replay attempt',
    createdAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  await assertFails(viewerReplayBatch.commit());

  // Inactive/revoked admin cannot reactivate themselves via update
  await assertFails(
    updateDoc(doc(inactiveDb, 'admins', INACTIVE_ADMIN_UID), {
      active: true,
      grantedBy: INACTIVE_ADMIN_UID,
      updatedAt: serverTimestamp(),
    }),
  );

  // Verified active super_admin UID reads own /admins/{uid} and reconciles /users/{uid}
  const ownAdminSnap = await assertSucceeds(getDoc(doc(superAdminDb, 'admins', SUPER_ADMIN_UID)));
  assert.equal(ownAdminSnap.exists(), true);
  assert.equal(ownAdminSnap.data()?.active, true);
  assert.equal(ownAdminSnap.data()?.role, 'super_admin');

  await assertSucceeds(
    setDoc(doc(superAdminDb, 'users', SUPER_ADMIN_UID), {
      uid: SUPER_ADMIN_UID,
      email: 'owner@walldecor99.in',
      displayName: 'Studio Owner',
      photoUrl: null,
      role: 'super_admin',
      status: 'active',
      preferredLocale: 'en',
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );
});

test('5. Server-side Product CRUD: minimum & fully populated 35-field create/update, related entity reference integrity, reviewer status transitions, variants, and audit logs', async () => {
  const { db: adminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);

  // 1. Invalid category & related entity references MUST fail with HTTP 400 invalid_reference
  const badCategoryRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-ORPHAN-1',
        name: 'Orphan Category Product',
        categoryId: 'cat_does_not_exist',
        sellingUnit: 'roll',
        status: 'draft',
      },
    },
  });
  assert.equal(badCategoryRes.status, 400);
  assert.equal(badCategoryRes.json.error, 'invalid_reference');

  const mismatchedSubRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-MISMATCH-SUB',
        name: 'Wrong Category Subcategory',
        categoryId: 'cat_wallpaper',
        subcategoryId: 'sub_fluted_wood', // belongs to cat_wall_panels
        sellingUnit: 'roll',
        status: 'draft',
      },
    },
  });
  assert.equal(mismatchedSubRes.status, 400);
  assert.equal(mismatchedSubRes.json.error, 'invalid_reference');

  for (const [field, val] of [
    ['brandId', 'brd_nonexistent'],
    ['supplierId', 'sup_nonexistent'],
    ['catalogueId', 'catlg_nonexistent'],
  ] as const) {
    const badRef = await apiRequest('POST', '/api/v1/products', {
      token: TOKEN_CATALOGUE_ADMIN,
      body: {
        product: {
          sku: `WD99-BAD-${field.toUpperCase()}`,
          name: `Bad ${field}`,
          categoryId: 'cat_wallpaper',
          [field]: val,
          sellingUnit: 'roll',
          status: 'draft',
        },
      },
    });
    assert.equal(badRef.status, 400);
    assert.equal(badRef.json.error, 'invalid_reference');
  }

  // 2. Minimum valid product creation via server API succeeds (201) + persists to named Firestore DB
  const minCreate = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-MIN-001',
        name: 'Minimal Linen Roll',
        categoryId: 'cat_wallpaper',
        sellingUnit: 'roll',
        status: 'draft',
      },
    },
  });
  assert.equal(minCreate.status, 201);
  const minProductId = String(minCreate.json.productId);
  const minAuditLogId = String(minCreate.json.auditLogId);
  assert.ok(minProductId.startsWith('prd_'));

  const minDocSnap = await assertSucceeds(getDoc(doc(adminDb, 'products', minProductId)));
  assert.equal(minDocSnap.exists(), true);
  assert.equal(minDocSnap.data()?.sku, 'WD99-MIN-001');
  assert.equal(minDocSnap.data()?.createdBy, CATALOGUE_ADMIN_UID);
  assert.equal(minDocSnap.data()?.variantCount, 0);
  assert.equal(minDocSnap.data()?.schemaVersion, SCHEMA_VERSION);
  assert.equal('purchasePrice' in (minDocSnap.data() ?? {}), false);

  const minAuditSnap = await assertSucceeds(getDoc(doc(adminDb, 'auditLogs', minAuditLogId)));
  assert.equal(minAuditSnap.exists(), true);
  assert.equal(minAuditSnap.data()?.action, 'product.create');
  assert.equal(minAuditSnap.data()?.actorUid, CATALOGUE_ADMIN_UID);

  // 3. Fully populated 35-field product creation with all valid related refs succeeds (201)
  const fullCreate = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-WP-001',
        supplierProductCode: 'SUP-001',
        name: 'Travertine Linen Wallpaper',
        description: 'Textured heavy vinyl-backed linen wallpaper.',
        categoryId: 'cat_wallpaper',
        subcategoryId: 'sub_textured_linen',
        brandId: 'brd_atelier',
        supplierId: 'sup_delhi_01',
        catalogueId: 'catlg_spring_2026',
        sourcePdfPageNumber: 12,
        primaryImageRef: 'optimized-web/prd_crud_001/main.webp',
        additionalImageRefs: [
          'optimized-web/prd_crud_001/angle_1.webp',
          'optimized-web/prd_crud_001/angle_2.webp',
        ],
        colour: 'Warm Ivory',
        designPattern: 'Linen Weave',
        material: 'Non-Woven Vinyl',
        width: 53,
        height: 1000,
        length: 1000,
        thickness: 0.6,
        coverageArea: 57,
        measurementUnit: 'cm',
        sellingUnit: 'roll',
        sellingPrice: 2800,
        mrp: 3500,
        gstRate: 18,
        stockQuantity: 120,
        minOrderQuantity: 1,
        searchTags: ['linen', 'ivory', 'wallpaper'],
        status: 'draft',
      },
      privatePricing: {
        supplierId: 'sup_delhi_01',
        purchasePrice: 1400,
        currency: 'INR',
        supplierDiscountPercent: 10,
        confidentialNotes: 'Direct factory slab.',
      },
    },
  });
  assert.equal(fullCreate.status, 201);
  const fullProductId = String(fullCreate.json.productId);
  const fullSnapBefore = await assertSucceeds(getDoc(doc(adminDb, 'products', fullProductId)));
  const fullDataBefore = fullSnapBefore.data() ?? {};
  assert.equal(Object.keys(fullDataBefore).length, 35);
  assert.equal(fullDataBefore.sku, 'WD99-WP-001');
  assert.equal(fullDataBefore.createdBy, CATALOGUE_ADMIN_UID);
  const originalCreatedAtMillis = fullDataBefore.createdAt.toMillis();

  // 4. Reviewer performs status-only transitions via PATCH /api/v1/products/:id/status
  const reviewPatch = await apiRequest('PATCH', `/api/v1/products/${fullProductId}/status`, {
    token: TOKEN_REVIEWER,
    body: { status: 'reviewed', reason: 'Verified catalogue specifications' },
  });
  assert.equal(reviewPatch.status, 200);
  assert.equal(reviewPatch.json.previousStatus, 'draft');
  assert.equal(reviewPatch.json.status, 'reviewed');

  const reviewAudit = await assertSucceeds(
    getDoc(doc(adminDb, 'auditLogs', String(reviewPatch.json.auditLogId))),
  );
  assert.equal(reviewAudit.data()?.action, 'product.status_change');
  assert.equal(reviewAudit.data()?.actorUid, REVIEWER_UID);

  // 5. Full product update via PUT /api/v1/products/:id (including valid category transfer) preserves immutable fields
  const updateRes = await apiRequest('PUT', `/api/v1/products/${fullProductId}`, {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-WP-001',
        supplierProductCode: 'SUP-001-REV2',
        name: 'Travertine Linen Fluted Panel',
        description: 'Updated panel specification.',
        categoryId: 'cat_wall_panels',
        subcategoryId: 'sub_fluted_wood',
        brandId: 'brd_atelier',
        supplierId: 'sup_delhi_01',
        catalogueId: 'catlg_spring_2026',
        sourcePdfPageNumber: 14,
        primaryImageRef: 'optimized-web/prd_crud_001/main_v2.webp',
        additionalImageRefs: ['optimized-web/prd_crud_001/angle_1.webp'],
        colour: 'Warm Ivory',
        designPattern: 'Fluted Vertical',
        material: 'WPC Louver',
        width: 16,
        height: 290,
        length: 290,
        thickness: 2.4,
        coverageArea: 5,
        measurementUnit: 'cm',
        sellingUnit: 'panel',
        sellingPrice: 2950,
        mrp: 3600,
        gstRate: 18,
        stockQuantity: 90,
        minOrderQuantity: 2,
        searchTags: ['linen', 'ivory', 'panel', 'fluted'],
        status: 'published',
      },
      privatePricing: {
        supplierId: 'sup_delhi_01',
        purchasePrice: 1550,
        currency: 'INR',
        supplierDiscountPercent: 8,
        confidentialNotes: 'Updated wholesale slab.',
      },
    },
  });
  assert.equal(updateRes.status, 200);

  const fullSnapAfter = await assertSucceeds(getDoc(doc(adminDb, 'products', fullProductId)));
  const fullDataAfter = fullSnapAfter.data() ?? {};
  assert.equal(fullDataAfter.id, fullProductId);
  assert.equal(fullDataAfter.createdBy, CATALOGUE_ADMIN_UID); // immutable even when super_admin updates!
  assert.equal(fullDataAfter.createdAt.toMillis(), originalCreatedAtMillis);
  assert.equal(fullDataAfter.schemaVersion, SCHEMA_VERSION);
  assert.equal(fullDataAfter.categoryId, 'cat_wall_panels');
  assert.equal(fullDataAfter.status, 'published');

  // Invalid category reference on update MUST fail with HTTP 400 invalid_reference
  const badUpdateCat = await apiRequest('PUT', `/api/v1/products/${fullProductId}`, {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-WP-001',
        name: 'Bad Category Transfer',
        categoryId: 'cat_nonexistent_orphan',
        sellingUnit: 'panel',
        status: 'published',
      },
    },
  });
  assert.equal(badUpdateCat.status, 400);
  assert.equal(badUpdateCat.json.error, 'invalid_reference');

  // 6. Variant create & delete atomically increment/decrement parent variantCount and write audit logs
  const varCreate = await apiRequest('POST', `/api/v1/products/${fullProductId}/variants`, {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_var_001' },
    body: {
      variantSku: 'WD99-WP-001-SAND',
      label: 'Sand Beige',
      colour: 'Sand',
      finish: 'Matte',
      sellingPrice: 3000,
      mrp: 3700,
      stockQuantity: 40,
      status: 'draft',
    },
  });
  assert.equal(varCreate.status, 201);
  const variantId = String(varCreate.json.variantId);

  const afterVarCreate = await assertSucceeds(getDoc(doc(adminDb, 'products', fullProductId)));
  assert.equal(afterVarCreate.data()?.variantCount, 1);

  const varDelete = await apiRequest(
    'DELETE',
    `/api/v1/products/${fullProductId}/variants/${variantId}`,
    { token: TOKEN_CATALOGUE_ADMIN },
  );
  assert.equal(varDelete.status, 200);

  const afterVarDelete = await assertSucceeds(getDoc(doc(adminDb, 'products', fullProductId)));
  assert.equal(afterVarDelete.data()?.variantCount, 0);
});

test('6. Maximum 35-field product payload boundaries, invalid middle array elements, embedded newlines, and unsafe URLs', async () => {
  // Seed exact 128-char referenced entities for maximum-ceiling 35-field test
  const maxSubId = 'S'.repeat(128);
  const maxBrandId = 'R'.repeat(128);
  const maxSupId = 'U'.repeat(128);
  const maxCatlgId = 'C'.repeat(128);
  const { db: ownerDb } = createTestClients('owner', NAMED_DATABASE_ID);
  await Promise.all([
    setDoc(doc(ownerDb, 'subcategories', maxSubId), {
      id: maxSubId,
      categoryId: 'cat_wall_panels',
      name: 'Max Sub',
      nameHi: null,
      slug: 'max-sub',
      description: null,
      sortOrder: 99,
      isArchived: false,
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    setDoc(doc(ownerDb, 'brands', maxBrandId), {
      id: maxBrandId,
      name: 'Max Brand',
      code: 'MAX_BRAND',
      originCountry: null,
      website: null,
      defaultSupplierId: null,
      description: null,
      isArchived: false,
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    setDoc(doc(ownerDb, 'suppliers', maxSupId), {
      id: maxSupId,
      name: 'Max Supplier',
      code: 'MAX_SUP',
      contactPerson: null,
      phone: null,
      email: null,
      gstin: null,
      city: null,
      state: null,
      paymentTerms: null,
      notes: null,
      isArchived: false,
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    setDoc(doc(ownerDb, 'catalogues', maxCatlgId), {
      id: maxCatlgId,
      title: 'Max Catalogue',
      code: 'MAX_CATLG',
      supplierId: maxSupId,
      brandId: maxBrandId,
      categoryId: 'cat_wall_panels',
      editionYear: 2026,
      pageCount: 5000,
      sourcePdfStoragePath: null,
      status: 'active',
      notes: null,
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  ]);

  const maxProductPayload = {
    sku: 'A'.repeat(64),
    supplierProductCode: 'B'.repeat(80),
    name: 'N'.repeat(200),
    description: 'D'.repeat(2000),
    categoryId: 'cat_wall_panels',
    subcategoryId: maxSubId,
    brandId: maxBrandId,
    supplierId: maxSupId,
    catalogueId: maxCatlgId,
    sourcePdfPageNumber: 5000,
    primaryImageRef: 'optimized-web/prd_max_valid/hero.webp',
    additionalImageRefs: Array.from(
      { length: 12 },
      (_, i) => `optimized-web/prd_max_valid/alt_${i}.webp`,
    ),
    colour: 'C'.repeat(80),
    designPattern: 'P'.repeat(120),
    material: 'M'.repeat(120),
    width: 100000,
    height: 100000,
    length: 100000,
    thickness: 10000,
    coverageArea: 100000,
    measurementUnit: 'mm',
    sellingUnit: 'panel',
    sellingPrice: 100000000,
    mrp: 100000000,
    gstRate: 28,
    stockQuantity: 10000000,
    minOrderQuantity: 1000000,
    searchTags: Array.from({ length: 20 }, (_, i) => `tag_${String(i).padStart(2, '0')}_${'t'.repeat(33)}`),
    status: 'reviewed',
  };

  // Exact 35-field ceiling CREATE succeeds (201) — zero Firestore rules expression limit ever hit!
  const maxCreate = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: maxProductPayload,
      privatePricing: {
        supplierId: maxSupId,
        purchasePrice: 50000000,
        currency: 'INR',
        supplierDiscountPercent: 100,
        confidentialNotes: 'X'.repeat(1000),
      },
    },
  });
  assert.equal(maxCreate.status, 201);
  const maxProductId = String(maxCreate.json.productId);

  // Exact 35-field ceiling UPDATE (including valid category transfer) succeeds (200)
  const maxUpdate = await apiRequest('PUT', `/api/v1/products/${maxProductId}`, {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        ...maxProductPayload,
        categoryId: 'cat_wallpaper',
        subcategoryId: 'sub_textured_linen',
        sellingPrice: 99999999,
        status: 'published',
      },
    },
  });
  assert.equal(maxUpdate.status, 200);

  // Boundary overflows (+1 over array/string/numeric ceilings) -> 400
  const tooManyTags = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-OVER-TAGS',
        name: 'Tag Overflow',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        searchTags: Array.from({ length: 21 }, (_, i) => `tag_${i}`),
        status: 'draft',
      },
    },
  });
  assert.equal(tooManyTags.status, 400);

  const tooManyImgs = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-OVER-IMGS',
        name: 'Image Overflow',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        additionalImageRefs: Array.from({ length: 13 }, (_, i) => `optimized-web/x/img_${i}.webp`),
        status: 'draft',
      },
    },
  });
  assert.equal(tooManyImgs.status, 400);

  const badNumType = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-BAD-TYPE',
        name: 'Bad Numeric Type',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        width: '53',
        status: 'draft',
      },
    },
  });
  assert.equal(badNumType.status, 400);

  // Invalid MIDDLE elements in additionalImageRefs (index 5 of 10) -> 400
  const middleBadImgs = Array.from({ length: 10 }, (_, i) => `optimized-web/p/img_${i}.webp`);
  middleBadImgs[5] = 'data:image/png;base64,\nevilMiddle';
  const badMiddleImgRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-MID-IMG-1',
        name: 'Middle Image Attack',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        additionalImageRefs: middleBadImgs,
        status: 'draft',
      },
    },
  });
  assert.equal(badMiddleImgRes.status, 400);

  // Invalid MIDDLE element in searchTags (index 7 of 15 with embedded newline) -> 400
  const middleBadTags = Array.from({ length: 15 }, (_, i) => `tag_${i}`);
  middleBadTags[7] = 'bad\ninjected_tag';
  const badMiddleTagRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-MID-TAG-1',
        name: 'Middle Tag Attack',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        searchTags: middleBadTags,
        status: 'draft',
      },
    },
  });
  assert.equal(badMiddleTagRes.status, 400);

  // Invalid MIDDLE element in searchTags (> 40 chars) -> 400
  const middleLongTags = Array.from({ length: 15 }, (_, i) => `tag_${i}`);
  middleLongTags[8] = 'z'.repeat(41);
  const badMiddleLongTagRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-MID-TAG-2',
        name: 'Middle Tag Overflow',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        searchTags: middleLongTags,
        status: 'draft',
      },
    },
  });
  assert.equal(badMiddleLongTagRes.status, 400);

  // Unsafe primaryImageRef schemes & embedded newlines -> 400
  for (const [suffix, badRef] of [
    ['base64', 'data:image/png;base64,iVBORw0KGgo='],
    ['upper_data', 'DATA:image/png;base64,iVBORw0KGgo='],
    ['js_scheme', '  javascript:alert(1)'],
    ['vb_scheme', 'vbscript:msgbox(1)'],
    ['nl_data', 'data:image/png;base64,\niVBORw0KGgo='],
    ['nl_js', 'javascript:alert(1)\nconsole.log(2)'],
    ['nl_path', 'optimized-web/prd/main.webp\nX-Injected: 1'],
  ] as const) {
    const res = await apiRequest('POST', '/api/v1/products', {
      token: TOKEN_SUPER_ADMIN,
      body: {
        product: {
          sku: `WD99-IMG-${suffix.toUpperCase()}`,
          name: `Unsafe Image ${suffix}`,
          categoryId: 'cat_wall_panels',
          sellingUnit: 'panel',
          primaryImageRef: badRef,
          status: 'draft',
        },
      },
    });
    assert.equal(res.status, 400, `Expected 400 for unsafe primaryImageRef (${suffix})`);
  }

  // Embedded newline in SKU or product name -> 400
  const nlSkuRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_SUPER_ADMIN,
    body: {
      product: {
        sku: 'WD99-OK\nINJECTED',
        name: 'Newline SKU',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'draft',
      },
    },
  });
  assert.equal(nlSkuRes.status, 400);
});

test('7. Private purchase pricing protection: ghost field blocked on /products, stored only in isolated subcollection, admin read allowed, viewer/unauth denied, direct client writes denied', async () => {
  const { db: adminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: unauthDb } = createTestClients(undefined);

  // 1. Ghost purchasePrice field on /products rejected with 400 by server API
  const ghostRes = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-GHOST-1',
        name: 'Invalid Ghost Cost',
        categoryId: 'cat_wallpaper',
        sellingUnit: 'roll',
        purchasePrice: 900,
        status: 'draft',
      },
    },
  });
  assert.equal(ghostRes.status, 400);

  // 2. Atomic server creation stores purchasePrice ONLY in /products/{id}/privatePricing/pricing
  const created = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-PR-001',
        name: 'Fluted Walnut Panel',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        sellingPrice: 3200,
        mrp: 4000,
        gstRate: 18,
        status: 'draft',
      },
      privatePricing: {
        supplierId: 'sup_delhi_01',
        purchasePrice: 1650,
        currency: 'INR',
        supplierDiscountPercent: 8,
        confidentialNotes: 'Factory direct slab pricing.',
      },
    },
  });
  assert.equal(created.status, 201);
  const productId = String(created.json.productId);

  const publicDoc = await assertSucceeds(getDoc(doc(adminDb, 'products', productId)));
  assert.equal('purchasePrice' in (publicDoc.data() ?? {}), false);

  const pricingSnap = await assertSucceeds(
    getDoc(doc(adminDb, 'products', productId, 'privatePricing', 'pricing')),
  );
  assert.equal(pricingSnap.exists(), true);
  assert.equal(pricingSnap.data()?.purchasePrice, 1650);

  // 3. Unauthenticated and viewer cannot read privatePricing
  await assertPermissionDenied(
    getDoc(doc(unauthDb, 'products', productId, 'privatePricing', 'pricing')),
    'unauth privatePricing get',
  );
  await assertPermissionDenied(
    getDoc(doc(viewerDb, 'products', productId, 'privatePricing', 'pricing')),
    'viewer privatePricing get',
  );

  // 4. Direct client writes (create, update, delete) to privatePricing are denied EVEN for super_admin
  await assertPermissionDenied(
    updateDoc(doc(superAdminDb, 'products', productId, 'privatePricing', 'pricing'), {
      purchasePrice: 1,
      updatedBy: SUPER_ADMIN_UID,
      updatedAt: serverTimestamp(),
    }),
    'direct client super_admin privatePricing update',
  );
  await assertPermissionDenied(
    deleteDoc(doc(superAdminDb, 'products', productId, 'privatePricing', 'pricing')),
    'direct client super_admin privatePricing delete',
  );

  // 5. Server-side update modifies privatePricing atomically
  const updated = await apiRequest('PUT', `/api/v1/products/${productId}`, {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-PR-001',
        name: 'Fluted Walnut Panel',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        sellingPrice: 3200,
        mrp: 4000,
        gstRate: 18,
        status: 'draft',
      },
      privatePricing: {
        supplierId: 'sup_delhi_01',
        purchasePrice: 1700,
        currency: 'INR',
        supplierDiscountPercent: 8,
        confidentialNotes: 'Revised Q3 slab.',
      },
    },
  });
  assert.equal(updated.status, 200);
  const pricingAfter = await assertSucceeds(
    getDoc(doc(adminDb, 'products', productId, 'privatePricing', 'pricing')),
  );
  assert.equal(pricingAfter.data()?.purchasePrice, 1700);
});

test('8. Audit log immutability and existing 9 categories integrity are enforced', async () => {
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  // All 9 initialized categories are intact and cannot be hard-deleted
  const catSnap = await assertSucceeds(getDocs(collection(superAdminDb, 'categories')));
  assert.equal(catSnap.size, 9);
  await assertFails(deleteDoc(doc(superAdminDb, 'categories', 'cat_wallpaper')));

  // Valid append-only audit log create succeeds
  await assertSucceeds(
    setDoc(doc(superAdminDb, 'auditLogs', 'log_emul_001'), {
      id: 'log_emul_001',
      actorUid: SUPER_ADMIN_UID,
      actorEmail: 'owner@walldecor99.in',
      action: 'category.verify',
      entityType: 'category',
      entityId: 'cat_wallpaper',
      summary: 'Verified 9 starter categories remain intact',
      createdAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Spoofed actorUid fails
  await assertFails(
    setDoc(doc(superAdminDb, 'auditLogs', 'log_emul_spoof'), {
      id: 'log_emul_spoof',
      actorUid: CATALOGUE_ADMIN_UID,
      actorEmail: 'catalogue@walldecor99.in',
      action: 'category.verify',
      entityType: 'category',
      entityId: 'cat_wallpaper',
      summary: 'Spoof attempt',
      createdAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Update and delete on audit logs are permanently denied even for super_admin
  await assertFails(
    updateDoc(doc(superAdminDb, 'auditLogs', 'log_emul_001'), {
      summary: 'Tampered audit summary',
    }),
  );
  await assertFails(deleteDoc(doc(superAdminDb, 'auditLogs', 'log_emul_001')));
});

test('9. Storage permissions: unauth/viewer/unverified/inactive denied, verified admin allowed, and PDF/extracted-image immutability enforced', async () => {
  const { storage: unauthStorage } = createTestClients(undefined);
  const { storage: viewerStorage } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { storage: unverifiedStorage } = authClients(UNVERIFIED_UID, 'unverified@example.com', false);
  const { storage: inactiveStorage } = authClients(INACTIVE_ADMIN_UID, 'revoked@walldecor99.in', true);
  const { storage: adminStorage } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  const uniqueSuffix = Date.now().toString(36);

  // Unauthenticated, viewer, unverified, and inactive admin uploads are denied
  await assertFails(
    uploadString(ref(unauthStorage, `raw-pdfs/sup1/cat1/unauth_${uniqueSuffix}.pdf`), '%PDF-1.7', 'raw', {
      contentType: 'application/pdf',
    }),
  );
  await assertFails(
    uploadString(ref(viewerStorage, `cropped-images/prd1/viewer_${uniqueSuffix}.webp`), 'RIFF-WEBP', 'raw', {
      contentType: 'image/webp',
    }),
  );
  await assertFails(
    uploadString(ref(unverifiedStorage, `cropped-images/prd1/unver_${uniqueSuffix}.webp`), 'RIFF-WEBP', 'raw', {
      contentType: 'image/webp',
    }),
  );
  await assertFails(
    uploadString(ref(inactiveStorage, `cropped-images/prd1/inact_${uniqueSuffix}.webp`), 'RIFF-WEBP', 'raw', {
      contentType: 'image/webp',
    }),
  );

  // Valid admin create on raw-pdfs succeeds, then delete is permanently blocked
  const pdfRef = ref(adminStorage, `raw-pdfs/sup1/cat1/spring_${uniqueSuffix}.pdf`);
  await assertSucceeds(
    uploadString(pdfRef, '%PDF-1.7 sample', 'raw', { contentType: 'application/pdf' }),
  );
  await assertFails(deleteObject(pdfRef));
  await assertFails(getBytes(ref(unauthStorage, `raw-pdfs/sup1/cat1/spring_${uniqueSuffix}.pdf`)));

  // Valid admin create on extracted-images succeeds, then delete is permanently blocked
  const extractedRef = ref(adminStorage, `extracted-images/job1/page1_${uniqueSuffix}.webp`);
  await assertSucceeds(
    uploadString(extractedRef, 'RIFF-WEBP', 'raw', { contentType: 'image/webp' }),
  );
  await assertFails(deleteObject(extractedRef));

  // Valid admin create & delete on mutable cropped-images and exports succeeds
  const croppedRef = ref(adminStorage, `cropped-images/prd1/walnut_${uniqueSuffix}.webp`);
  await assertSucceeds(
    uploadString(croppedRef, 'RIFF-WEBP', 'raw', { contentType: 'image/webp' }),
  );
  await assertSucceeds(deleteObject(croppedRef));

  const exportRef = ref(adminStorage, `exports/exp1/catalogue_${uniqueSuffix}.json`);
  await assertSucceeds(
    uploadString(exportRef, '{"ok":true}', 'raw', { contentType: 'application/json' }),
  );
});

test('10. Invalid uploads: disallowed MIME types, mismatched namespace content types, invalid path segments, and unknown namespaces are rejected', async () => {
  const { storage: adminStorage } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);
  const uniqueSuffix = Date.now().toString(36);

  // Disallowed MIME types (SVG XSS, JS, HTML) denied even for super_admin
  await assertFails(
    uploadString(ref(adminStorage, `cropped-images/prd1/xss_${uniqueSuffix}.svg`), '<svg/>', 'raw', {
      contentType: 'image/svg+xml',
    }),
  );
  await assertFails(
    uploadString(ref(adminStorage, `raw-pdfs/sup1/cat1/script_${uniqueSuffix}.js`), 'alert(1)', 'raw', {
      contentType: 'application/javascript',
    }),
  );
  await assertFails(
    uploadString(ref(adminStorage, `exports/exp1/page_${uniqueSuffix}.html`), '<html/>', 'raw', {
      contentType: 'text/html',
    }),
  );

  // Mismatched content types across namespaces (image in raw-pdfs, PDF in cropped-images) denied
  await assertFails(
    uploadString(ref(adminStorage, `raw-pdfs/sup1/cat1/notpdf_${uniqueSuffix}.webp`), 'RIFF-WEBP', 'raw', {
      contentType: 'image/webp',
    }),
  );
  await assertFails(
    uploadString(ref(adminStorage, `cropped-images/prd1/notimg_${uniqueSuffix}.pdf`), '%PDF-1.7', 'raw', {
      contentType: 'application/pdf',
    }),
  );

  // Invalid segment characters (spaces/special chars) and unknown top-level namespaces denied
  await assertFails(
    uploadString(ref(adminStorage, `cropped-images/prd1/bad name ${uniqueSuffix}.webp`), 'RIFF', 'raw', {
      contentType: 'image/webp',
    }),
  );
  await assertFails(
    uploadString(ref(adminStorage, `public-unlisted/file_${uniqueSuffix}.webp`), 'RIFF', 'raw', {
      contentType: 'image/webp',
    }),
  );
});

test('11. Named database consistency: Firestore client, Storage cross-service rules, and Admin SDK consistently target ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1 (isolated from default DB)', async () => {
  // Seed a decoy admin ONLY in "(default)" database — NOT in NAMED_DATABASE_ID
  const { db: defaultOwnerDb } = createTestClients('owner', '(default)');
  await setDoc(doc(defaultOwnerDb, 'admins', DEFAULT_DB_ONLY_UID), {
    uid: DEFAULT_DB_ONLY_UID,
    email: 'default-only@example.com',
    role: 'super_admin',
    active: true,
    grantedBy: 'test_decoy',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });

  // Decoy admin in "(default)" MUST be denied on the named DB AND denied by storage.rules
  const { db: decoyNamedDb, storage: decoyStorage } = authClients(
    DEFAULT_DB_ONLY_UID,
    'default-only@example.com',
    true,
    NAMED_DATABASE_ID,
  );
  await assertFails(getDocs(collection(decoyNamedDb, 'categories')));
  await assertFails(
    uploadString(ref(decoyStorage, `cropped-images/prd1/decoy_${Date.now()}.webp`), 'RIFF', 'raw', {
      contentType: 'image/webp',
    }),
  );

  // Verified admin in NAMED_DATABASE_ID succeeds on BOTH named Firestore DB and Storage rules
  const { db: namedAdminDb, storage: namedAdminStorage } = authClients(
    SUPER_ADMIN_UID,
    'owner@walldecor99.in',
    true,
    NAMED_DATABASE_ID,
  );
  assert.equal((await assertSucceeds(getDocs(collection(namedAdminDb, 'categories')))).size, 9);
  await assertSucceeds(
    uploadString(
      ref(namedAdminStorage, `optimized-web/prd1/named_db_ok_${Date.now()}.webp`),
      'RIFF-WEBP',
      'raw',
      { contentType: 'image/webp' },
    ),
  );

  // Firebase Admin SDK targeting the exact named database reads the identical /admins/{uid} record
  const adminApp = initializeAdminApp({ projectId: PROJECT_ID }, `wd99_admin_emul_${++appCounter}`);
  try {
    const adminNamedDb = getAdminFirestoreSdk(adminApp, NAMED_DATABASE_ID);
    const snap = await adminNamedDb.collection('admins').doc(SUPER_ADMIN_UID).get();
    assert.equal(snap.exists, true);
    assert.equal(snap.data()?.role, 'super_admin');
    assert.equal(snap.data()?.active, true);

    const decoySnap = await adminNamedDb.collection('admins').doc(DEFAULT_DB_ONLY_UID).get();
    assert.equal(decoySnap.exists, false);
  } finally {
    await deleteAdminApp(adminApp);
  }
});

test('12. Direct Firestore write rejection & role-permission boundaries: client product/pricing/variant writes are denied even for super_admin, and reviewer/unauthorized API roles are strictly enforced', async () => {
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);
  const { db: catAdminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);

  // Create a canonical product + variant via authenticated server API first
  const created = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      product: {
        sku: 'WD99-SEC-01',
        name: 'Security Regression Panel',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'draft',
      },
    },
  });
  assert.equal(created.status, 201);
  const productId = String(created.json.productId);

  const createdVar = await apiRequest('POST', `/api/v1/products/${productId}/variants`, {
    token: TOKEN_CATALOGUE_ADMIN,
    body: {
      variantSku: 'WD99-SEC-01-V1',
      label: 'Charcoal Oak',
      status: 'draft',
    },
  });
  assert.equal(createdVar.status, 201);
  const variantId = String(createdVar.json.variantId);

  // 1. Direct client Firestore writes to /products, /privatePricing, /productVariants, and /idempotencyKeys MUST fail with PERMISSION_DENIED even for super_admin
  await assertPermissionDenied(
    setDoc(doc(superAdminDb, 'products', 'prd_direct_client_blocked'), {
      id: 'prd_direct_client_blocked',
      sku: 'WD99-DIRECT-1',
      name: 'Direct Client Create',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'direct client super_admin product create',
  );
  await assertPermissionDenied(
    updateDoc(doc(superAdminDb, 'products', productId), {
      status: 'published',
      updatedAt: serverTimestamp(),
    }),
    'direct client super_admin product update',
  );
  await assertPermissionDenied(
    deleteDoc(doc(superAdminDb, 'products', productId)),
    'direct client super_admin product delete',
  );
  await assertPermissionDenied(
    setDoc(doc(catAdminDb, 'productVariants', 'var_direct_client_blocked'), {
      id: 'var_direct_client_blocked',
      productId,
      variantSku: 'WD99-DIRECT-V',
      label: 'Direct Variant',
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'direct client variant create',
  );
  await assertPermissionDenied(
    deleteDoc(doc(superAdminDb, 'productVariants', variantId)),
    'direct client variant delete',
  );
  await assertPermissionDenied(
    getDocs(collection(superAdminDb, 'idempotencyKeys')),
    'direct client idempotencyKeys list',
  );

  // 2. Unauthenticated, viewer, unverified, and inactive admins are rejected by server API (401/403)
  const unauthRes = await apiRequest('POST', '/api/v1/products', {
    body: {
      product: {
        sku: 'WD99-UNAUTH',
        name: 'No Auth',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'draft',
      },
    },
  });
  assert.equal(unauthRes.status, 401);

  for (const [label, tok] of [
    ['viewer', TOKEN_VIEWER],
    ['unverified super_admin', TOKEN_UNVERIFIED_ADMIN],
    ['inactive admin', TOKEN_INACTIVE_ADMIN],
  ] as const) {
    const res = await apiRequest('POST', '/api/v1/products', {
      token: tok,
      body: {
        product: {
          sku: `WD99-DENY-${label.replace(/\W+/g, '').toUpperCase()}`,
          name: 'Denied Role',
          categoryId: 'cat_wall_panels',
          sellingUnit: 'panel',
          status: 'draft',
        },
      },
    });
    assert.equal(res.status, 403, `Expected 403 for ${label}`);
  }

  // 3. Reviewer permission boundaries: denied on create/update/variant/bulk_validate, allowed ONLY on status PATCH
  const revCreate = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_REVIEWER,
    body: {
      product: {
        sku: 'WD99-REV-NO',
        name: 'Reviewer Create Blocked',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'draft',
      },
    },
  });
  assert.equal(revCreate.status, 403);
  assert.equal(revCreate.json.error, 'insufficient_role_permission');

  const revUpdate = await apiRequest('PUT', `/api/v1/products/${productId}`, {
    token: TOKEN_REVIEWER,
    body: {
      product: {
        sku: 'WD99-SEC-01',
        name: 'Reviewer Full Update Blocked',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'reviewed',
      },
    },
  });
  assert.equal(revUpdate.status, 403);

  const revVarCreate = await apiRequest('POST', `/api/v1/products/${productId}/variants`, {
    token: TOKEN_REVIEWER,
    body: {
      variantSku: 'WD99-REV-VAR',
      label: 'Blocked Variant',
      status: 'draft',
    },
  });
  assert.equal(revVarCreate.status, 403);

  const revVarDelete = await apiRequest(
    'DELETE',
    `/api/v1/products/${productId}/variants/${variantId}`,
    { token: TOKEN_REVIEWER },
  );
  assert.equal(revVarDelete.status, 403);

  const revStatusOk = await apiRequest('PATCH', `/api/v1/products/${productId}/status`, {
    token: TOKEN_REVIEWER,
    body: { status: 'reviewed' },
  });
  assert.equal(revStatusOk.status, 200);
  assert.equal(revStatusOk.json.status, 'reviewed');
});

test('13. Duplicate requests, idempotency replay/conflict handling, duplicate SKU rejection, and atomic audit log deduplication', async () => {
  const { db: superAdminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  const payload = {
    product: {
      sku: 'WD99-IDEM-100',
      name: 'Idempotent Woven Grasscloth',
      categoryId: 'cat_wallpaper',
      sellingUnit: 'roll',
      sellingPrice: 3100,
      mrp: 3900,
      gstRate: 18,
      status: 'draft',
    },
    privatePricing: {
      supplierId: 'sup_delhi_01',
      purchasePrice: 1550,
      currency: 'INR',
      supplierDiscountPercent: 5,
      confidentialNotes: 'Idempotency test slab',
    },
  };

  // 1. First create with Idempotency-Key returns 201
  const first = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_product_replay_01' },
    body: payload,
  });
  assert.equal(first.status, 201);
  assert.equal(first.json.idempotentReplay, false);
  const firstProductId = String(first.json.productId);

  // 2. Identical retry with same Idempotency-Key returns 200 idempotentReplay:true and the EXACT same productId (no duplicate docs or audit logs)
  const replay = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_product_replay_01' },
    body: payload,
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.json.idempotentReplay, true);
  assert.equal(replay.json.productId, firstProductId);

  const allProducts = await assertSucceeds(getDocs(collection(superAdminDb, 'products')));
  assert.equal(allProducts.size, 1);

  const allAudits = await assertSucceeds(getDocs(collection(superAdminDb, 'auditLogs')));
  assert.equal(allAudits.size, 1);

  // 3. Reusing the same Idempotency-Key with a DIFFERENT payload returns 409 idempotency_conflict
  const conflict = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_product_replay_01' },
    body: {
      ...payload,
      product: {
        ...payload.product,
        name: 'Tampered Replay Name',
      },
    },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error, 'idempotency_conflict');

  // 4. Duplicate SKU with a different Idempotency-Key returns 409 duplicate_sku
  const dupSku = await apiRequest('POST', '/api/v1/products', {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_product_different_02' },
    body: payload,
  });
  assert.equal(dupSku.status, 409);
  assert.equal(dupSku.json.error, 'duplicate_sku');

  // 5. Variant creation retry with identical Idempotency-Key does not double-increment variantCount
  const varBody = {
    variantSku: 'WD99-IDEM-100-IVORY',
    label: 'Warm Ivory',
    status: 'draft',
  };
  const varFirst = await apiRequest('POST', `/api/v1/products/${firstProductId}/variants`, {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_var_replay_01' },
    body: varBody,
  });
  assert.equal(varFirst.status, 201);
  const varReplay = await apiRequest('POST', `/api/v1/products/${firstProductId}/variants`, {
    token: TOKEN_CATALOGUE_ADMIN,
    headers: { 'Idempotency-Key': 'idem_var_replay_01' },
    body: varBody,
  });
  assert.equal(varReplay.status, 200);
  assert.equal(varReplay.json.idempotentReplay, true);
  assert.equal(varReplay.json.variantId, varFirst.json.variantId);

  const productAfterVarReplay = await assertSucceeds(
    getDoc(doc(superAdminDb, 'products', firstProductId)),
  );
  assert.equal(productAfterVarReplay.data()?.variantCount, 1);
});
