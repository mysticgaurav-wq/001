import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { productInputSchema } from '../src/shared/validation';
import { resolveUserRole } from '../src/shared/rbac';

const ROOT = process.cwd();
const firestoreRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf-8');
const draftFirestoreRules = fs.readFileSync(path.join(ROOT, 'DRAFT_firestore.rules'), 'utf-8');
const storageRules = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf-8');
const firebaseJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf-8')) as {
  firestore: { database: string; rules: string; indexes: string };
  storage: { rules: string };
};
const appletConfig = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf-8'),
) as { projectId: string; firestoreDatabaseId: string; storageBucket: string };
const blueprint = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf-8'),
) as { firestore: Record<string, unknown> };

const NAMED_DB_ID = 'ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1';

test('Zero permanent hardcoded administrator emails exist across rules, RBAC, frontend, and server auth', () => {
  const filesToInspect = [
    'firestore.rules',
    'DRAFT_firestore.rules',
    'storage.rules',
    'src/shared/rbac.ts',
    'src/server/authMiddleware.ts',
    'src/server/apiRouter.ts',
    'src/server/productService.ts',
    'src/server/firebaseAdmin.ts',
    'src/contexts/AuthContext.tsx',
    'src/services/firestoreRepos.ts',
    'src/components/auth/SignInGate.tsx',
  ];

  for (const relPath of filesToInspect) {
    const content = fs.readFileSync(path.join(ROOT, relPath), 'utf-8');
    assert.doesNotMatch(
      content,
      /request\.auth\.token\.email\s*==|@gmail\.com/i,
      `Hardcoded administrator email check found in ${relPath}`,
    );
    assert.doesNotMatch(
      content,
      /isBootstrapSuperAdmin|DEFAULT_BOOTSTRAP_ADMINS|BOOTSTRAP_ADMIN_EMAILS/,
      `Legacy email bootstrap bypass found in ${relPath}`,
    );
    assert.doesNotMatch(
      content,
      /bootstrapOwnSuperAdmin|handleOneTimeOwnerMigration|One-Time UID Migration Recovery/,
      `Temporary one-time migration recovery code still present in ${relPath}`,
    );
  }

  // Ensure DRAFT_firestore.rules and firestore.rules stay strictly synchronized
  assert.equal(firestoreRules, draftFirestoreRules);
});

test('GitHub Actions CI workflow configures Java 21, Node 22 + npm 10.9.9, npm ci with cross-platform lockfile, Firebase CLI, and real emulator tests on isolated demo project', () => {
  const workflowPath = path.join(ROOT, '.github/workflows/phase1a-security-ci.yml');
  assert.ok(fs.existsSync(workflowPath), 'Missing .github/workflows/phase1a-security-ci.yml');
  const workflow = fs.readFileSync(workflowPath, 'utf-8');
  assert.match(workflow, /java-version:\s*['"]?21['"]?/);
  assert.match(workflow, /node-version:\s*['"]?22['"]?/);
  assert.match(workflow, /npm@10\.9\.9/);
  assert.match(workflow, /npm ci/);
  assert.doesNotMatch(workflow, /--force|--legacy-peer-deps/);
  assert.match(workflow, /firebase-tools/);
  assert.match(workflow, /firebase emulators:exec/);
  assert.match(workflow, /demo-walldecor99-phase1a/);
  assert.match(workflow, /--only firestore,storage/);
  assert.match(workflow, /npm run test:emulator/);

  const lockPath = path.join(ROOT, 'package-lock.json');
  assert.ok(fs.existsSync(lockPath), 'Missing package-lock.json for reproducible npm ci');
  const lockJson = JSON.parse(fs.readFileSync(lockPath, 'utf-8')) as {
    lockfileVersion?: number;
    packages?: Record<string, { version?: string }>;
  };
  const pkgKeys = Object.keys(lockJson.packages ?? {});
  assert.equal(lockJson.lockfileVersion, 3);
  assert.equal(lockJson.packages?.['node_modules/vite']?.version, '8.4.1');
  assert.match(lockJson.packages?.['node_modules/esbuild']?.version ?? '', /^0\.28\./);
  assert.equal(lockJson.packages?.['node_modules/typescript']?.version, '5.9.3');
  assert.equal(lockJson.packages?.['node_modules/firebase']?.version, '12.19.0');
  assert.equal(lockJson.packages?.['node_modules/firebase-admin']?.version, '14.5.1');
  assert.equal(lockJson.packages?.['node_modules/@firebase/rules-unit-testing']?.version, '5.0.2');

  // Verify cross-platform optional native packages exist in lockfile to prevent npm ci EUSAGE on Linux CI
  const oxidePkgs = pkgKeys.filter((k) => k.includes('@tailwindcss/oxide-'));
  const lightningPkgs = pkgKeys.filter((k) => k.includes('lightningcss-'));
  const rolldownPkgs = pkgKeys.filter((k) => k.includes('@rolldown/binding-'));
  assert.ok(oxidePkgs.length >= 4, `Expected cross-platform @tailwindcss/oxide-* entries, got ${oxidePkgs.length}`);
  assert.ok(lightningPkgs.length >= 4, `Expected cross-platform lightningcss-* entries, got ${lightningPkgs.length}`);
  assert.ok(rolldownPkgs.length >= 4, `Expected cross-platform @rolldown/binding-* entries, got ${rolldownPkgs.length}`);
  assert.ok(pkgKeys.some((k) => k.endsWith('@tailwindcss/oxide-linux-x64-gnu')));
  assert.ok(pkgKeys.some((k) => k.endsWith('lightningcss-linux-x64-gnu')));
  assert.ok(pkgKeys.some((k) => k.endsWith('@rolldown/binding-linux-x64-gnu')));
});

test('firestore.rules enforces global deny-by-default, UID-only /admins auth, server-only product writes, and maps all 15 blueprint collections', () => {
  assert.match(firestoreRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

  // Pure UID-based lookup on /admins/$(request.auth.uid) using single cached path variable
  assert.match(
    firestoreRules,
    /let p = \/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\);/,
  );
  assert.match(firestoreRules, /exists\(p\) && isActiveAdminDoc\(get\(p\)\.data\)/);
  assert.match(firestoreRules, /d\.active == true && d\.role in \['super_admin', 'catalogue_admin', 'reviewer'\]/);
  assert.doesNotMatch(firestoreRules, /request\.auth\.token\.email\s*==/);

  // Direct client-side writes to /products, /privatePricing, and /productVariants are strictly denied
  assert.match(
    firestoreRules,
    /match \/products\/\{productId\}\s*\{[\s\S]*?allow get: if isAdmin\(\) && isValidId\(productId\);[\s\S]*?allow list: if isAdmin\(\);[\s\S]*?allow create, update, delete: if false;/,
  );
  assert.match(
    firestoreRules,
    /match \/privatePricing\/\{pricingId\}\s*\{[\s\S]*?allow get: if isAdmin\(\) && isValidId\(productId\) && isValidId\(pricingId\);[\s\S]*?allow list: if isAdmin\(\) && isValidId\(productId\);[\s\S]*?allow create, update, delete: if false;/,
  );
  assert.match(
    firestoreRules,
    /match \/productVariants\/\{variantId\}\s*\{[\s\S]*?allow get: if isAdmin\(\) && isValidId\(variantId\);[\s\S]*?allow list: if isAdmin\(\);[\s\S]*?allow create, update, delete: if false;/,
  );

  // Verify every function in firestore.rules stays strictly within Firestore's max 10 let-bindings limit
  const fnBodies = firestoreRules.split(/function\s+\w+\([^)]*\)\s*\{/).slice(1);
  for (const body of fnBodies) {
    const fnSection = body.split(/\n    \}/)[0] ?? '';
    const letCount = (fnSection.match(/\blet\s+\w+\s*=/g) ?? []).length;
    assert.ok(letCount <= 10, `Firestore Rules function exceeded 10 let bindings (found ${letCount})`);
  }

  const requiredMatches = [
    'match /admins/{adminUid}',
    'match /users/{userId}',
    'match /categories/{categoryId}',
    'match /subcategories/{subcategoryId}',
    'match /brands/{brandId}',
    'match /suppliers/{supplierId}',
    'match /catalogues/{catalogueId}',
    'match /products/{productId}',
    'match /privatePricing/{pricingId}',
    'match /productVariants/{variantId}',
    'match /mediaAssets/{assetId}',
    'match /importJobs/{jobId}',
    'match /importItems/{itemId}',
    'match /auditLogs/{logId}',
    'match /appSettings/{settingId}',
  ];

  assert.equal(Object.keys(blueprint.firestore).length, 15);
  for (const matcher of requiredMatches) {
    assert.ok(firestoreRules.includes(matcher), `Missing security rule block: ${matcher}`);
  }
});

test('Dirty Dozen Invariants: rules and schemas block all 12 adversarial vectors', () => {
  // #1 & #2: Self-assigned admin on user create & role tampering on update
  assert.match(
    firestoreRules,
    /request\.auth\.uid == userId && incoming\(\)\.role == 'viewer' && incoming\(\)\.status == 'pending'/,
  );
  assert.match(firestoreRules, /incoming\(\)\.role == existing\(\)\.role/);

  // #3: Email verification required even when /admins/{uid} exists
  assert.match(firestoreRules, /request\.auth\.token\.email_verified == true/);
  assert.equal(
    resolveUserRole({
      uid: 'uid_x',
      email: 'someone@example.com',
      emailVerified: false,
      adminRecordRole: 'super_admin',
      adminRecordActive: true,
    }).isAdmin,
    false,
  );

  // #4: Shadow field injection (purchasePrice forbidden in /products schema & client writes blocked)
  assert.throws(() =>
    productInputSchema.parse({
      sku: 'SKU-GHOST',
      name: 'Ghost Test',
      categoryId: 'cat_1',
      sellingUnit: 'roll',
      status: 'draft',
      isApprovedBySystem: true,
    }),
  );

  // #5: Identity spoofing (createdBy == request.auth.uid)
  assert.match(firestoreRules, /incoming\(\)\.createdBy == request\.auth\.uid/);

  // #6: Resource poisoning via oversized ID (isValidId <= 128 + regex)
  assert.match(firestoreRules, /function isValidId\(id\)/);
  assert.match(firestoreRules, /id\.size\(\) <= 128/);

  // #7: Bounded arrays & full element validation (searchTags <= 20, additionalImageRefs <= 12)
  assert.throws(() =>
    productInputSchema.parse({
      sku: 'SKU-TAGS-21',
      name: 'Too Many Tags',
      categoryId: 'cat_1',
      sellingUnit: 'roll',
      status: 'draft',
      searchTags: Array.from({ length: 21 }, (_, i) => `tag_${i}`),
    }),
  );
  assert.throws(() =>
    productInputSchema.parse({
      sku: 'SKU-IMGS-13',
      name: 'Too Many Images',
      categoryId: 'cat_1',
      sellingUnit: 'roll',
      status: 'draft',
      additionalImageRefs: Array.from({ length: 13 }, (_, i) => `optimized-web/p/img_${i}.webp`),
    }),
  );

  // #8: Base64 data:/javascript:/vbscript: schemes & embedded CR/LF newlines blocked in Firestore rules
  assert.match(firestoreRules, /val\.matches\('\^\[\^\\\\r\\\\n\]\+\$'\)/);
  assert.match(
    firestoreRules,
    /!val\.lower\(\)\.matches\('\^\\\\s\*\(data\|javascript\|vbscript\):\[\\\\s\\\\S\]\*'\)/,
  );

  // #9: Immutable timestamps & creator fields
  assert.match(firestoreRules, /data\.createdAt == prev\.createdAt && data\.updatedAt == request\.time/);

  // #10: Audit logs permanently append-only (update/delete forbidden)
  assert.match(firestoreRules, /match \/auditLogs\/\{logId\}[\s\S]*allow update, delete: if false;/);

  // #11: Orphaned subcategory blocked via parent exists()
  assert.match(
    firestoreRules,
    /exists\(\/databases\/\$\(database\)\/documents\/categories\/\$\(incoming\(\)\.categoryId\)\)/,
  );

  // #12: PII blanket read blocked (no `allow list: if isSignedIn();` anywhere)
  assert.doesNotMatch(firestoreRules, /allow (read|list|get): if isSignedIn\(\);/);
});

test('storage.rules & firebase.json consistently target the named Firestore database and enforce UID-only Storage security', () => {
  assert.equal(appletConfig.projectId, 'elevated-passkey-5gtt6');
  assert.equal(appletConfig.firestoreDatabaseId, NAMED_DB_ID);
  assert.equal(appletConfig.storageBucket, 'elevated-passkey-5gtt6.firebasestorage.app');
  assert.equal(firebaseJson.firestore.database, NAMED_DB_ID);

  assert.match(storageRules, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.doesNotMatch(storageRules, /request\.auth\.token\.email\s*==/);

  for (const prefix of [
    'match /raw-pdfs/{supplierId}/{catalogueId}/{fileName}',
    'match /extracted-images/{jobId}/{fileName}',
    'match /cropped-images/{productId}/{fileName}',
    'match /optimized-web/{productId}/{fileName}',
    'match /thumbnails/{productId}/{fileName}',
    'match /exports/{exportId}/{fileName}',
  ]) {
    assert.ok(storageRules.includes(prefix), `Missing storage namespace rule: ${prefix}`);
  }

  // Cross-service admin lookup must target the exact named Firestore DB & validate active + role
  assert.match(
    storageRules,
    new RegExp(`/databases/${NAMED_DB_ID}/documents/admins/\\$\\(request\\.auth\\.uid\\)`),
  );
  assert.match(storageRules, /\.data\.active == true/);
  assert.match(storageRules, /\.data\.role in \['super_admin', 'catalogue_admin', 'reviewer'\]/);
  assert.doesNotMatch(storageRules, /\/databases\/\(default\)\//);

  // Raw PDFs and extracted images must disallow update & delete
  assert.match(
    storageRules,
    /match \/raw-pdfs\/\{supplierId\}\/\{catalogueId\}\/\{fileName\}[\s\S]*allow update, delete: if false;/,
  );
  assert.match(
    storageRules,
    /match \/extracted-images\/\{jobId\}\/\{fileName\}[\s\S]*allow update, delete: if false;/,
  );
});
