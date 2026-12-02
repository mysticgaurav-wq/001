import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { productInputSchema } from '../src/shared/validation';
import { resolveUserRole } from '../src/shared/rbac';

const ROOT = process.cwd();
const firestoreRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf-8');
const storageRules = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf-8');
const blueprint = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf-8'),
) as { firestore: Record<string, unknown> };

test('firestore.rules enforces global deny-by-default safety net and maps all 15 blueprint collections', () => {
  assert.match(firestoreRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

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

  // #3: Email verification required for bootstrap admin (blocks unverified email spoofing)
  assert.match(firestoreRules, /request\.auth\.token\.email_verified == true/);
  assert.equal(
    resolveUserRole({ uid: 'x', email: 'aravavin@gmail.com', emailVerified: false }).isAdmin,
    false,
  );

  // #4: Shadow field injection (purchasePrice forbidden in /products)
  assert.ok(!firestoreRules.includes("'purchasePrice',\n          'sellingPrice'"));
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

  // #7: Bounded arrays (searchTags <= 20, additionalImageRefs <= 12)
  assert.match(firestoreRules, /data\.searchTags\.size\(\) <= 20/);
  assert.match(firestoreRules, /data\.additionalImageRefs\.size\(\) <= 12/);

  // #8: Base64 data: URL blocked in Firestore rules
  assert.match(firestoreRules, /!val\.matches\('\^data:\.\*'\)/);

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

test('storage.rules enforces deny-by-default, 6 private namespaces, and immutability on originals', () => {
  assert.match(storageRules, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;/);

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

  // Cross-service admin lookup must target the provisioned named Firestore database
  assert.match(
    storageRules,
    /\/databases\/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1\/documents\/admins\//,
  );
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
