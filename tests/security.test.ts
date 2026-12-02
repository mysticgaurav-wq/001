import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  evaluateAdminMigrationReadiness,
  hasPermission,
  resolveUserRole,
  ROLE_PERMISSION_MATRIX,
} from '../src/shared/rbac';
import { SlidingWindowRateLimiter } from '../src/server/rateLimit';
import { createApp } from '../server';
import { parseSafeInt } from '../src/server/apiRouter';
import { loadServerFirebaseConfig } from '../src/server/firebaseAdmin';
import type { AdminRecordLookup, TokenVerifier } from '../src/server/authMiddleware';
import {
  assertExplicitOwnerAuthorization,
  parseBootstrapArgs,
  validateBootstrapPayload,
} from '../scripts/bootstrap-admin';

process.env.NODE_ENV = 'test';

test('Pure UID-based RBAC denies all emails without an active /admins/{uid} record', () => {
  assert.equal(resolveUserRole(null).isAdmin, false);

  // Even a verified email with NO /admins/{uid} record MUST be denied (zero hardcoded email bypass)
  const noAdminRecord = resolveUserRole({
    uid: 'uid_verified_no_record',
    email: 'owner@walldecor99.in',
    emailVerified: true,
  });
  assert.equal(noAdminRecord.isAdmin, false);
  assert.equal(noAdminRecord.role, 'viewer');
  assert.equal(noAdminRecord.reason, 'not_authorized_admin');

  // Unverified email MUST be denied even if an active /admins/{uid} record exists
  const unverifiedWithAdmin = resolveUserRole({
    uid: 'uid_unverified_admin',
    email: 'admin@walldecor99.in',
    emailVerified: false,
    adminRecordRole: 'super_admin',
    adminRecordActive: true,
  });
  assert.equal(unverifiedWithAdmin.isAdmin, false);
  assert.equal(unverifiedWithAdmin.reason, 'email_not_verified');

  // Inactive /admins/{uid} record MUST be denied
  const suspendedAdmin = resolveUserRole({
    uid: 'uid_suspended',
    email: 'former.admin@walldecor99.in',
    emailVerified: true,
    adminRecordRole: 'catalogue_admin',
    adminRecordActive: false,
  });
  assert.equal(suspendedAdmin.isAdmin, false);
  assert.equal(suspendedAdmin.reason, 'not_authorized_admin');

  // Active UID record in /admins/{uid} with verified email is authorized
  const activeSuperAdmin = resolveUserRole({
    uid: 'uid_super_admin_1',
    email: 'owner@walldecor99.in',
    emailVerified: true,
    adminRecordRole: 'super_admin',
    adminRecordActive: true,
  });
  assert.equal(activeSuperAdmin.isAdmin, true);
  assert.equal(activeSuperAdmin.isSuperAdmin, true);
  assert.equal(activeSuperAdmin.role, 'super_admin');
  assert.equal(activeSuperAdmin.reason, 'trusted_admin_uid');

  const activeCatalogueAdmin = resolveUserRole({
    uid: 'uid_cat_admin_1',
    email: 'ops@walldecor99.in',
    emailVerified: true,
    adminRecordRole: 'catalogue_admin',
    adminRecordActive: true,
  });
  assert.equal(activeCatalogueAdmin.isAdmin, true);
  assert.equal(activeCatalogueAdmin.isSuperAdmin, false);
  assert.equal(activeCatalogueAdmin.role, 'catalogue_admin');
});

test('Administrator migration lockout regression: blocks UID-only rules cutover unless an active super_admin UID exists', () => {
  // Empty /admins collection -> MUST block cutover to prevent admin lockout
  const emptyCheck = evaluateAdminMigrationReadiness([]);
  assert.equal(emptyCheck.safeToDeployUidOnlyRules, false);
  assert.equal(emptyCheck.reason, 'no_active_super_admin');

  // Only inactive super_admin -> MUST block cutover
  const inactiveSuperCheck = evaluateAdminMigrationReadiness([
    { uid: 'uid_owner', email: 'owner@walldecor99.in', role: 'super_admin', active: false },
  ]);
  assert.equal(inactiveSuperCheck.safeToDeployUidOnlyRules, false);
  assert.equal(inactiveSuperCheck.reason, 'no_active_super_admin');

  // Only catalogue_admin (no super_admin) -> MUST block cutover (cannot manage /admins)
  const noSuperCheck = evaluateAdminMigrationReadiness([
    { uid: 'uid_ops', email: 'ops@walldecor99.in', role: 'catalogue_admin', active: true },
  ]);
  assert.equal(noSuperCheck.safeToDeployUidOnlyRules, false);
  assert.equal(noSuperCheck.activeAdminCount, 1);
  assert.equal(noSuperCheck.activeSuperAdminCount, 0);

  // Malformed record with empty UID -> MUST block cutover
  const invalidCheck = evaluateAdminMigrationReadiness([
    { uid: '', email: 'owner@walldecor99.in', role: 'super_admin', active: true },
  ]);
  assert.equal(invalidCheck.safeToDeployUidOnlyRules, false);
  assert.equal(invalidCheck.reason, 'invalid_records');

  // Active super_admin UID present -> SAFE to cut over
  const readyCheck = evaluateAdminMigrationReadiness([
    { uid: 'uid_owner_verified', email: 'owner@walldecor99.in', role: 'super_admin', active: true },
  ]);
  assert.equal(readyCheck.safeToDeployUidOnlyRules, true);
  assert.equal(readyCheck.activeSuperAdminCount, 1);
  assert.equal(readyCheck.reason, 'ready');
});

test('Server Firebase configuration consistently targets the verified project, named Firestore DB, and Storage bucket', () => {
  const cfg = loadServerFirebaseConfig();
  assert.equal(cfg.projectId, 'elevated-passkey-5gtt6');
  assert.equal(cfg.firestoreDatabaseId, 'ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1');
  assert.equal(cfg.storageBucket, 'elevated-passkey-5gtt6.firebasestorage.app');
});

test('Future Phase 1B PDF worker and Gemini env vars remain strictly optional for Phase 1A server startup', () => {
  const prevUrl = process.env.PDF_WORKER_SERVICE_URL;
  const prevSecret = process.env.PDF_WORKER_SHARED_SECRET;
  const prevGemini = process.env.GEMINI_API_KEY;
  try {
    delete process.env.PDF_WORKER_SERVICE_URL;
    delete process.env.PDF_WORKER_SHARED_SECRET;
    delete process.env.GEMINI_API_KEY;
    const app = createApp();
    assert.ok(app, 'Express app must initialize cleanly without Phase 1B worker env vars');
  } finally {
    if (prevUrl !== undefined) process.env.PDF_WORKER_SERVICE_URL = prevUrl;
    if (prevSecret !== undefined) process.env.PDF_WORKER_SHARED_SECRET = prevSecret;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
  }
});

test('Rate-limit safe integer parsing enforces defaults (60000ms / 120 reqs) on missing or invalid env values', () => {
  assert.equal(parseSafeInt(undefined, 60_000, 1_000, 3_600_000), 60_000);
  assert.equal(parseSafeInt('', 120, 5, 5_000), 120);
  assert.equal(parseSafeInt('not-a-number', 120, 5, 5_000), 120);
  assert.equal(parseSafeInt('-50', 120, 5, 5_000), 120);
  assert.equal(parseSafeInt('99999999', 120, 5, 5_000), 120);
  assert.equal(parseSafeInt('60000', 60_000, 1_000, 3_600_000), 60_000);
  assert.equal(parseSafeInt('120', 120, 5, 5_000), 120);
});

test('Server-side bootstrap CLI requires explicit owner authorization before privileged writes and validates schema fields', () => {
  const verifyArgs = parseBootstrapArgs(['--verify-only']);
  assert.equal(verifyArgs.verifyOnly, true);
  assert.equal(verifyArgs.role, 'super_admin');
  assert.doesNotThrow(() => assertExplicitOwnerAuthorization(verifyArgs));

  const dryRunArgs = parseBootstrapArgs([
    '--uid',
    'uid_owner_99',
    '--email',
    'Owner@Walldecor99.in',
    '--role',
    'super_admin',
    '--dry-run',
  ]);
  assert.equal(dryRunArgs.uid, 'uid_owner_99');
  assert.equal(dryRunArgs.email, 'owner@walldecor99.in');
  assert.equal(dryRunArgs.dryRun, true);
  assert.doesNotThrow(() => assertExplicitOwnerAuthorization(dryRunArgs));

  // Privileged write WITHOUT --confirm-owner-authorization MUST be rejected
  const unconfirmedWrite = parseBootstrapArgs([
    '--uid',
    'uid_owner_99',
    '--email',
    'owner@walldecor99.in',
    '--role',
    'super_admin',
  ]);
  assert.throws(() => assertExplicitOwnerAuthorization(unconfirmedWrite));

  // Privileged write WITH --confirm-owner-authorization is accepted
  const confirmedWrite = parseBootstrapArgs([
    '--uid',
    'uid_owner_99',
    '--email',
    'owner@walldecor99.in',
    '--role',
    'super_admin',
    '--confirm-owner-authorization',
  ]);
  assert.doesNotThrow(() => assertExplicitOwnerAuthorization(confirmedWrite));

  const payload = validateBootstrapPayload({
    uid: 'uid_owner_99',
    email: 'Owner@Walldecor99.in',
    role: 'super_admin',
  });
  assert.equal(payload.uid, 'uid_owner_99');
  assert.equal(payload.email, 'owner@walldecor99.in');
  assert.equal(payload.active, true);
  assert.equal(payload.grantedBy, 'server_bootstrap_cli');
  assert.equal(payload.schemaVersion, 1);

  assert.throws(() => parseBootstrapArgs(['--role', 'root_god']));
  assert.throws(() =>
    validateBootstrapPayload({ uid: '../evil', email: 'a@b.com', role: 'super_admin' }),
  );
  assert.throws(() =>
    validateBootstrapPayload({ uid: 'valid_uid', email: 'not-an-email', role: 'super_admin' }),
  );
});

test('SlidingWindowRateLimiter enforces per-key request limits and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 10_000, maxRequests: 3 });
  assert.equal(limiter.check('ip:1', 1000).allowed, true);
  assert.equal(limiter.check('ip:1', 2000).allowed, true);
  assert.equal(limiter.check('ip:1', 3000).allowed, true);

  const blocked = limiter.check('ip:1', 4000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  assert.equal(limiter.check('ip:2', 4000).allowed, true);
  assert.equal(limiter.check('ip:1', 12_000).allowed, true);
});

async function startTestServer(options?: {
  verifier?: TokenVerifier;
  adminLookup?: AdminRecordLookup;
  rateLimitMaxRequests?: number;
}) {
  const app = createApp({
    verifier: options?.verifier,
    adminLookup: options?.adminLookup,
    rateLimitMaxRequests: options?.rateLimitMaxRequests ?? 50,
    rateLimitWindowMs: 60_000,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Express /api/v1 enforces UID-based /admins auth (401/403), maximum payload bounds (400/200), and 429 rate limiting', async () => {
  const mockVerifier: TokenVerifier = async (token: string) => {
    if (token === 'valid-super-admin-token-1234567890') {
      return { uid: 'uid_trusted_admin', email: 'admin@walldecor99.in', email_verified: true };
    }
    if (token === 'valid-reviewer-role-token-12345678') {
      return { uid: 'uid_reviewer_admin', email: 'reviewer@walldecor99.in', email_verified: true };
    }
    if (token === 'valid-inactive-admin-token-1234567') {
      return { uid: 'uid_inactive_admin', email: 'old@walldecor99.in', email_verified: true };
    }
    if (token === 'valid-viewer-non-admin-token-12345') {
      return { uid: 'uid_viewer', email: 'viewer@example.com', email_verified: true };
    }
    if (token === 'unverified-admin-uid-token-1234567') {
      return { uid: 'uid_trusted_admin', email: 'admin@walldecor99.in', email_verified: false };
    }
    throw new Error('Invalid token');
  };

  const mockAdminLookup: AdminRecordLookup = async (uid: string) => {
    if (uid === 'uid_trusted_admin') {
      return { uid, role: 'super_admin', active: true };
    }
    if (uid === 'uid_reviewer_admin') {
      return { uid, role: 'reviewer', active: true };
    }
    if (uid === 'uid_inactive_admin') {
      return { uid, role: 'catalogue_admin', active: false };
    }
    return null;
  };

  const srv = await startTestServer({
    verifier: mockVerifier,
    adminLookup: mockAdminLookup,
    rateLimitMaxRequests: 40,
  });

  try {
    // 1. Public health endpoint
    const health = await fetch(`${srv.baseUrl}/api/v1/health`);
    assert.equal(health.status, 200);
    const healthJson = (await health.json()) as { status: string; phase: string };
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.phase, '1A');

    // 2. Missing Authorization header -> 401
    const noAuth = await fetch(`${srv.baseUrl}/api/v1/validate/product`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(noAuth.status, 401);

    // 3. Invalid token -> 401
    const badToken = await fetch(`${srv.baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: 'Bearer totally-invalid-token-0000000000' },
    });
    assert.equal(badToken.status, 401);

    // 4. Verified non-admin viewer -> /auth/me 200 with isAdmin:false, admin endpoint -> 403
    const viewerMe = await fetch(`${srv.baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: 'Bearer valid-viewer-non-admin-token-12345' },
    });
    assert.equal(viewerMe.status, 200);
    const viewerJson = (await viewerMe.json()) as { isAdmin: boolean; role: string };
    assert.equal(viewerJson.isAdmin, false);
    assert.equal(viewerJson.role, 'viewer');

    const viewerBlocked = await fetch(`${srv.baseUrl}/api/v1/validate/product`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-viewer-non-admin-token-12345',
      },
      body: JSON.stringify({
        product: {
          sku: 'SKU-1',
          name: 'Test',
          categoryId: 'cat_1',
          sellingUnit: 'roll',
          status: 'draft',
        },
      }),
    });
    assert.equal(viewerBlocked.status, 403);

    // 5. Inactive /admins/{uid} record -> 403
    const inactiveBlocked = await fetch(`${srv.baseUrl}/api/v1/validate/category`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-inactive-admin-token-1234567',
      },
      body: JSON.stringify({}),
    });
    assert.equal(inactiveBlocked.status, 403);

    // 6. Unverified email even with active admin UID -> 403
    const unverifiedBlocked = await fetch(`${srv.baseUrl}/api/v1/validate/category`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer unverified-admin-uid-token-1234567',
      },
      body: JSON.stringify({}),
    });
    assert.equal(unverifiedBlocked.status, 403);

    // 7. Verified active UID admin -> valid maximum-boundary product + privatePricing passes
    const maxProductRes = await fetch(`${srv.baseUrl}/api/v1/validate/product`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        product: {
          sku: 'W'.repeat(64),
          supplierProductCode: 'S'.repeat(80),
          name: 'N'.repeat(200),
          description: 'D'.repeat(2000),
          categoryId: 'cat_wallpaper',
          subcategoryId: 'sub_textured',
          brandId: 'brd_atelier',
          supplierId: 'sup_delhi',
          catalogueId: 'catlg_2026',
          sourcePdfPageNumber: 5000,
          primaryImageRef: 'optimized-web/prd_max/hero.webp',
          additionalImageRefs: Array.from(
            { length: 12 },
            (_, idx) => `optimized-web/prd_max/img_${idx}.webp`,
          ),
          colour: 'Warm Walnut',
          designPattern: 'Fluted Vertical',
          material: 'Non-Woven Linen',
          width: 100000,
          height: 100000,
          length: 100000,
          thickness: 10000,
          coverageArea: 100000,
          measurementUnit: 'mm',
          sellingUnit: 'roll',
          sellingPrice: 2400,
          mrp: 3200,
          gstRate: 18,
          stockQuantity: 10000000,
          minOrderQuantity: 1,
          searchTags: Array.from({ length: 20 }, (_, idx) => `tag_${idx}`),
          status: 'draft',
        },
        privatePricing: {
          purchasePrice: 1500,
          currency: 'INR',
          supplierDiscountPercent: 10,
          confidentialNotes: 'C'.repeat(1000),
        },
      }),
    });
    assert.equal(maxProductRes.status, 200);
    const maxJson = (await maxProductRes.json()) as {
      valid: boolean;
      computed: { marginAmount: number; marginPercent: number };
    };
    assert.equal(maxJson.valid, true);
    assert.equal(maxJson.computed.marginAmount, 900);
    assert.equal(maxJson.computed.marginPercent, 37.5);

    // 8. Ghost field purchasePrice injected into public product -> 400
    const ghostField = await fetch(`${srv.baseUrl}/api/v1/validate/product`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        product: {
          sku: 'WD99-WP-901',
          name: 'Ghost Cost',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
          purchasePrice: 999,
        },
      }),
    });
    assert.equal(ghostField.status, 400);

    // 9. Storage upload plan rejects path traversal -> 400
    const traversal = await fetch(`${srv.baseUrl}/api/v1/storage/plan-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        namespace: 'raw-pdfs',
        entityId: 'sup_1',
        fileName: '../secret.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      }),
    });
    assert.equal(traversal.status, 400);

    // 10. Phase 1B bulk batch validation endpoint requires admin auth and executes NO DB writes
    const viewerBatchBlocked = await fetch(`${srv.baseUrl}/api/v1/validate/product-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-viewer-non-admin-token-12345',
      },
      body: JSON.stringify({}),
    });
    assert.equal(viewerBatchBlocked.status, 403);

    const adminBatchRes = await fetch(`${srv.baseUrl}/api/v1/validate/product-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        jobId: 'job_phase1b_test',
        catalogueId: 'catlg_2026',
        checkpointPage: 1,
        items: [
          {
            sourcePageNumber: 2,
            sourceItemIndex: 0,
            product: {
              sku: 'WD99-BATCH-01',
              name: 'Batch Validated Wallpaper',
              categoryId: 'cat_wallpaper',
              sellingUnit: 'roll',
              status: 'draft',
            },
          },
          {
            sourcePageNumber: 2,
            sourceItemIndex: 1,
            product: {
              sku: 'WD99-BATCH-02',
              name: 'Batch Newline Image Blocked',
              categoryId: 'cat_wallpaper',
              sellingUnit: 'roll',
              primaryImageRef: 'data:image/png;base64,\nblocked',
              status: 'draft',
            },
          },
        ],
      }),
    });
    assert.equal(adminBatchRes.status, 200);
    const batchJson = (await adminBatchRes.json()) as {
      valid: boolean;
      writeExecuted: boolean;
      accepted: unknown[];
      failed: unknown[];
      checkpoint: { fitsSingleWriteBatch: boolean; partialRecoveryRequired: boolean };
    };
    assert.equal(batchJson.writeExecuted, false);
    assert.equal(batchJson.valid, false);
    assert.equal(batchJson.accepted.length, 1);
    assert.equal(batchJson.failed.length, 1);
    assert.equal(batchJson.checkpoint.fitsSingleWriteBatch, true);
    assert.equal(batchJson.checkpoint.partialRecoveryRequired, true);

    // 11. Explicit role-permission matrix: reviewer is denied product create/update/variant/bulk_validate with 403
    const reviewerCreate = await fetch(`${srv.baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-reviewer-role-token-12345678',
      },
      body: JSON.stringify({
        product: {
          sku: 'WD99-REV-BLOCK',
          name: 'Reviewer Create Blocked',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
        },
      }),
    });
    assert.equal(reviewerCreate.status, 403);
    const revCreateJson = (await reviewerCreate.json()) as { error: string; requiredPermission: string };
    assert.equal(revCreateJson.error, 'insufficient_role_permission');
    assert.equal(revCreateJson.requiredPermission, 'product:create');

    const reviewerUpdate = await fetch(`${srv.baseUrl}/api/v1/products/prd_test_1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-reviewer-role-token-12345678',
      },
      body: JSON.stringify({
        product: {
          sku: 'WD99-REV-BLOCK',
          name: 'Reviewer Update Blocked',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'reviewed',
        },
      }),
    });
    assert.equal(reviewerUpdate.status, 403);

    const reviewerVariant = await fetch(`${srv.baseUrl}/api/v1/products/prd_test_1/variants`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-reviewer-role-token-12345678',
      },
      body: JSON.stringify({
        variantSku: 'WD99-REV-VAR',
        label: 'Blocked Variant',
        status: 'draft',
      }),
    });
    assert.equal(reviewerVariant.status, 403);

    const reviewerBatch = await fetch(`${srv.baseUrl}/api/v1/validate/product-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-reviewer-role-token-12345678',
      },
      body: JSON.stringify({}),
    });
    assert.equal(reviewerBatch.status, 403);

    // 12. Server-side product write endpoints reject unauthenticated (401) and viewer (403)
    const unauthCreate = await fetch(`${srv.baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthCreate.status, 401);

    const viewerStatusPatch = await fetch(`${srv.baseUrl}/api/v1/products/prd_test_1/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-viewer-non-admin-token-12345',
      },
      body: JSON.stringify({ status: 'published' }),
    });
    assert.equal(viewerStatusPatch.status, 403);

    // 13. Middle-element array attack rejected by server-side Zod before touching Firestore -> 400
    const badMiddleImages = Array.from({ length: 8 }, (_, i) => `optimized-web/p/img_${i}.webp`);
    badMiddleImages[4] = 'javascript:alert(1)';
    const badMiddleRes = await fetch(`${srv.baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        product: {
          sku: 'WD99-MID-HTTP',
          name: 'Middle Element HTTP Reject',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          additionalImageRefs: badMiddleImages,
          status: 'draft',
        },
      }),
    });
    assert.equal(badMiddleRes.status, 400);
  } finally {
    await srv.close();
  }

  // 14. Rate limit HTTP 429 enforcement test
  const tightSrv = await startTestServer({
    verifier: mockVerifier,
    adminLookup: mockAdminLookup,
    rateLimitMaxRequests: 2,
  });
  try {
    const r1 = await fetch(`${tightSrv.baseUrl}/api/v1/health`);
    const r2 = await fetch(`${tightSrv.baseUrl}/api/v1/health`);
    const r3 = await fetch(`${tightSrv.baseUrl}/api/v1/health`);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
  } finally {
    await tightSrv.close();
  }
});

test('Explicit ROLE_PERMISSION_MATRIX enforces least privilege across super_admin, catalogue_admin, reviewer, and viewer', () => {
  assert.equal(Object.keys(ROLE_PERMISSION_MATRIX).length, 4);

  assert.equal(hasPermission('super_admin', 'admin:manage'), true);
  assert.equal(hasPermission('super_admin', 'product:create'), true);
  assert.equal(hasPermission('super_admin', 'product:update'), true);
  assert.equal(hasPermission('super_admin', 'product:status_change'), true);
  assert.equal(hasPermission('super_admin', 'product:private_pricing_write'), true);
  assert.equal(hasPermission('super_admin', 'product:variant_write'), true);

  assert.equal(hasPermission('catalogue_admin', 'admin:manage'), false);
  assert.equal(hasPermission('catalogue_admin', 'product:create'), true);
  assert.equal(hasPermission('catalogue_admin', 'product:update'), true);
  assert.equal(hasPermission('catalogue_admin', 'product:status_change'), true);
  assert.equal(hasPermission('catalogue_admin', 'product:variant_write'), true);

  assert.equal(hasPermission('reviewer', 'product:read'), true);
  assert.equal(hasPermission('reviewer', 'product:status_change'), true);
  assert.equal(hasPermission('reviewer', 'product:create'), false);
  assert.equal(hasPermission('reviewer', 'product:update'), false);
  assert.equal(hasPermission('reviewer', 'product:private_pricing_write'), false);
  assert.equal(hasPermission('reviewer', 'product:variant_write'), false);
  assert.equal(hasPermission('reviewer', 'product:bulk_validate'), false);
  assert.equal(hasPermission('reviewer', 'admin:manage'), false);

  assert.equal(hasPermission('viewer', 'product:read'), false);
  assert.equal(hasPermission('viewer', 'product:status_change'), false);
  assert.equal(hasPermission('viewer', 'product:create'), false);
});
