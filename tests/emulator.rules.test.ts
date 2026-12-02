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
} from 'firebase-admin/app';
import { getFirestore as getAdminFirestoreSdk } from 'firebase-admin/firestore';
import { INITIAL_CATEGORY_TEMPLATES, SCHEMA_VERSION } from '../src/types/domain';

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

let testEnv: RulesTestEnvironment;
let fsHost: { host: string; port: number };
let stHost: { host: string; port: number };
let appCounter = 0;
const activeClientApps: FirebaseApp[] = [];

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
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await clearNamedDatabase(NAMED_DATABASE_ID);

  // Seed trusted /admins/{uid} records and the 9 configurable categories into the exact named DB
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

test('5. Product CRUD: minimum & fully populated 35-field create/update, status-only update, category integrity on create/update, immutable fields, and delete protection', async () => {
  const { db: adminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);

  // Orphaned product with non-existent categoryId must fail with PERMISSION_DENIED
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_orphan_cat'), {
      id: 'prd_orphan_cat',
      sku: 'WD99-ORPHAN-1',
      name: 'Orphan Category Product',
      categoryId: 'cat_does_not_exist',
      sellingUnit: 'roll',
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'orphan category on product create',
  );

  // Minimum valid product create + status-only update succeeds
  await assertSucceeds(
    setDoc(doc(adminDb, 'products', 'prd_min_001'), {
      id: 'prd_min_001',
      sku: 'WD99-MIN-001',
      name: 'Minimal Linen Roll',
      categoryId: 'cat_wallpaper',
      sellingUnit: 'roll',
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );
  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_min_001'), {
      status: 'reviewed',
      updatedAt: serverTimestamp(),
    }),
  );

  // Fully populated 35-field product (ALL 35 fields non-null) create succeeds well below 1,000 expressions
  await assertSucceeds(
    setDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      id: 'prd_crud_001',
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
      variantCount: 2,
      searchTags: ['linen', 'ivory', 'wallpaper'],
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Read & status-only transitions succeed
  const fetched = await assertSucceeds(getDoc(doc(adminDb, 'products', 'prd_crud_001')));
  assert.equal(fetched.data()?.sku, 'WD99-WP-001');

  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      status: 'reviewed',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      status: 'published',
      updatedAt: serverTimestamp(),
    }),
  );

  // Full product edit + valid category transfer to another existing category succeeds
  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      name: 'Travertine Linen Fluted Panel',
      categoryId: 'cat_wall_panels',
      sellingPrice: 2950,
      searchTags: ['linen', 'ivory', 'panel', 'fluted'],
      updatedAt: serverTimestamp(),
    }),
  );

  // Changing categoryId to a non-existent category MUST fail (prevents orphan category reference on update)
  await assertPermissionDenied(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      categoryId: 'cat_nonexistent_orphan',
      updatedAt: serverTimestamp(),
    }),
    'orphan category on product update',
  );

  // Immutable createdBy, id, schemaVersion tampering and hard delete are blocked
  await assertPermissionDenied(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      createdBy: SUPER_ADMIN_UID,
      updatedAt: serverTimestamp(),
    }),
    'immutable createdBy tamper',
  );
  await assertPermissionDenied(
    updateDoc(doc(adminDb, 'products', 'prd_crud_001'), {
      schemaVersion: 2,
      updatedAt: serverTimestamp(),
    }),
    'immutable schemaVersion tamper',
  );
  await assertPermissionDenied(
    deleteDoc(doc(adminDb, 'products', 'prd_crud_001')),
    'product hard delete',
  );
});

test('6. Maximum product payload: passes at exact 35-field ceilings (create & update) and rejects oversized arrays, invalid types, unsafe image refs, and embedded newline bypasses', async () => {
  const { db: adminDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', true);

  // Maximum valid 35-field payload (ALL 35 fields non-null at exact schema ceilings) on CREATE
  await assertSucceeds(
    setDoc(doc(adminDb, 'products', 'prd_max_valid'), {
      id: 'prd_max_valid',
      sku: 'A'.repeat(64),
      supplierProductCode: 'B'.repeat(80),
      name: 'N'.repeat(200),
      description: 'D'.repeat(2000),
      categoryId: 'cat_wall_panels',
      subcategoryId: 'S'.repeat(128),
      brandId: 'R'.repeat(128),
      supplierId: 'U'.repeat(128),
      catalogueId: 'C'.repeat(128),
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
      variantCount: 500,
      searchTags: Array.from({ length: 20 }, (_, i) => `tag_${String(i).padStart(2, '0')}_${'t'.repeat(30)}`),
      status: 'reviewed',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Maximum valid 35-field payload on UPDATE (including category transfer + full ceiling arrays)
  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_max_valid'), {
      categoryId: 'cat_wallpaper',
      sellingPrice: 99999999,
      status: 'published',
      updatedAt: serverTimestamp(),
    }),
  );

  // Exceeding 20 searchTags must fail with PERMISSION_DENIED
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_too_many_tags'), {
      id: 'prd_too_many_tags',
      sku: 'WD99-OVER-TAGS',
      name: 'Tag Overflow',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      searchTags: Array.from({ length: 21 }, (_, i) => `tag_${i}`),
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'searchTags > 20',
  );

  // Exceeding 12 additionalImageRefs must fail with PERMISSION_DENIED
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_too_many_imgs'), {
      id: 'prd_too_many_imgs',
      sku: 'WD99-OVER-IMGS',
      name: 'Image Overflow',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      additionalImageRefs: Array.from({ length: 13 }, (_, i) => `optimized-web/x/img_${i}.webp`),
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'additionalImageRefs > 12',
  );

  // Invalid field types (string instead of number, non-list arrays) must fail with PERMISSION_DENIED
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_bad_num_type'), {
      id: 'prd_bad_num_type',
      sku: 'WD99-BAD-TYPE',
      name: 'Bad Numeric Type',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      width: '53',
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'invalid string width',
  );

  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_bad_tags_type'), {
      id: 'prd_bad_tags_type',
      sku: 'WD99-BAD-TAGS',
      name: 'Bad Tags Type',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      searchTags: 'not-a-list',
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'non-list searchTags',
  );

  // Unsafe image refs (data:, uppercase DATA:, javascript:, vbscript:, tail element) must fail
  for (const [suffix, badRef] of [
    ['base64', 'data:image/png;base64,iVBORw0KGgo='],
    ['upper_data', 'DATA:image/png;base64,iVBORw0KGgo='],
    ['js_scheme', '  javascript:alert(1)'],
    ['vb_scheme', 'vbscript:msgbox(1)'],
    ['nl_data', 'data:image/png;base64,\niVBORw0KGgo='],
    ['nl_js', 'javascript:alert(1)\nconsole.log(2)'],
    ['nl_path', 'optimized-web/prd/main.webp\nX-Injected: 1'],
  ] as const) {
    await assertPermissionDenied(
      setDoc(doc(adminDb, 'products', `prd_img_${suffix}`), {
        id: `prd_img_${suffix}`,
        sku: `WD99-IMG-${suffix.toUpperCase()}`,
        name: `Unsafe Image ${suffix}`,
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        primaryImageRef: badRef,
        status: 'draft',
        createdBy: SUPER_ADMIN_UID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      }),
      `unsafe primaryImageRef (${suffix})`,
    );
  }

  // Unsafe tail element in additionalImageRefs must fail
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_bad_tail_img'), {
      id: 'prd_bad_tail_img',
      sku: 'WD99-TAIL-IMG',
      name: 'Tail Unsafe Image',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      additionalImageRefs: [
        'optimized-web/prd/valid.webp',
        'data:image/png;base64,\nevil',
      ],
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'unsafe tail additionalImageRef with newline',
  );

  // Embedded newline bypass attempt in SKU must fail
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', 'prd_nl_sku'), {
      id: 'prd_nl_sku',
      sku: 'WD99-OK\nINJECTED',
      name: 'Newline SKU',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'embedded newline in SKU',
  );

  // Oversized doc ID (> 128 chars) must fail with PERMISSION_DENIED
  const oversizedId = 'p'.repeat(140);
  await assertPermissionDenied(
    setDoc(doc(adminDb, 'products', oversizedId), {
      id: oversizedId,
      sku: 'WD99-BIG-ID',
      name: 'Oversized ID',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      status: 'draft',
      createdBy: SUPER_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
    'oversized product doc ID',
  );
});

test('7. Private purchase prices: ghost field blocked on /products, orphan pricing blocked, viewer denied, atomic batch allowed for admin', async () => {
  const { db: adminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: unauthDb } = createTestClients(undefined);

  // Ghost purchasePrice field on /products/{id} must fail
  await assertFails(
    setDoc(doc(adminDb, 'products', 'prd_ghost_cost'), {
      id: 'prd_ghost_cost',
      sku: 'WD99-GHOST-1',
      name: 'Invalid Ghost Cost',
      categoryId: 'cat_wallpaper',
      sellingUnit: 'roll',
      purchasePrice: 900,
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Orphaned privatePricing without parent product must fail (existsAfter)
  await assertFails(
    setDoc(doc(adminDb, 'products', 'prd_nonexistent', 'privatePricing', 'pricing'), {
      productId: 'prd_nonexistent',
      supplierId: null,
      purchasePrice: 1200,
      currency: 'INR',
      supplierDiscountPercent: 5,
      confidentialNotes: null,
      updatedBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Atomic batch creation of product + isolated privatePricing must succeed
  const batch = writeBatch(adminDb);
  batch.set(doc(adminDb, 'products', 'prd_priced_001'), {
    id: 'prd_priced_001',
    sku: 'WD99-PR-001',
    name: 'Fluted Walnut Panel',
    categoryId: 'cat_wall_panels',
    sellingUnit: 'panel',
    sellingPrice: 3200,
    mrp: 4000,
    gstRate: 18,
    status: 'draft',
    createdBy: CATALOGUE_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  batch.set(doc(adminDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing'), {
    productId: 'prd_priced_001',
    supplierId: null,
    purchasePrice: 1650,
    currency: 'INR',
    supplierDiscountPercent: 8,
    confidentialNotes: 'Factory direct slab pricing.',
    updatedBy: CATALOGUE_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    schemaVersion: SCHEMA_VERSION,
  });
  await assertSucceeds(batch.commit());

  // Unauthenticated and non-admin viewer cannot read or mutate private pricing
  await assertFails(getDoc(doc(unauthDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing')));
  await assertFails(getDoc(doc(viewerDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing')));
  await assertFails(
    updateDoc(doc(viewerDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing'), {
      purchasePrice: 1,
      updatedBy: VIEWER_UID,
      updatedAt: serverTimestamp(),
    }),
  );

  // Admin can read and update private pricing, but cannot hard-delete it
  const pricingSnap = await assertSucceeds(
    getDoc(doc(adminDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing')),
  );
  assert.equal(pricingSnap.data()?.purchasePrice, 1650);
  await assertSucceeds(
    updateDoc(doc(adminDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing'), {
      purchasePrice: 1700,
      updatedBy: CATALOGUE_ADMIN_UID,
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    deleteDoc(doc(adminDb, 'products', 'prd_priced_001', 'privatePricing', 'pricing')),
  );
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

test('12. Product write security regression: unauthorized roles and shadow purchasePrice updates fail strictly with PERMISSION_DENIED', async () => {
  const { db: unauthDb } = createTestClients(undefined);
  const { db: viewerDb } = authClients(VIEWER_UID, 'viewer@example.com', true);
  const { db: unverifiedDb } = authClients(SUPER_ADMIN_UID, 'owner@walldecor99.in', false);
  const { db: inactiveDb } = authClients(INACTIVE_ADMIN_UID, 'revoked@walldecor99.in', true);
  const { db: adminDb } = authClients(CATALOGUE_ADMIN_UID, 'catalogue@walldecor99.in', true);

  // Create a valid product first as active admin
  await assertSucceeds(
    setDoc(doc(adminDb, 'products', 'prd_sec_reg_1'), {
      id: 'prd_sec_reg_1',
      sku: 'WD99-SEC-01',
      name: 'Security Regression Panel',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      status: 'draft',
      createdBy: CATALOGUE_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    }),
  );

  // Unauthorized create attempts fail strictly with PERMISSION_DENIED
  for (const [label, dbClient, actorUid] of [
    ['unauthenticated create', unauthDb, 'anon'],
    ['viewer create', viewerDb, VIEWER_UID],
    ['unverified admin create', unverifiedDb, SUPER_ADMIN_UID],
    ['inactive admin create', inactiveDb, INACTIVE_ADMIN_UID],
  ] as const) {
    await assertPermissionDenied(
      setDoc(doc(dbClient, 'products', `prd_unauth_${actorUid}`), {
        id: `prd_unauth_${actorUid}`,
        sku: 'WD99-UNAUTH-1',
        name: 'Unauthorized Product',
        categoryId: 'cat_wall_panels',
        sellingUnit: 'panel',
        status: 'draft',
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      }),
      label,
    );
  }

  // Unauthorized update attempts and shadow purchasePrice injection on update fail with PERMISSION_DENIED
  await assertPermissionDenied(
    updateDoc(doc(viewerDb, 'products', 'prd_sec_reg_1'), {
      status: 'published',
      updatedAt: serverTimestamp(),
    }),
    'viewer product status update',
  );
  await assertPermissionDenied(
    updateDoc(doc(adminDb, 'products', 'prd_sec_reg_1'), {
      purchasePrice: 950,
      updatedAt: serverTimestamp(),
    }),
    'shadow purchasePrice injection on product update',
  );
});
