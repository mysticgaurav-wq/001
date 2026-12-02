import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { resolveUserRole, parseBootstrapAdminEmails } from '../src/shared/rbac';
import { SlidingWindowRateLimiter } from '../src/server/rateLimit';
import { createApp } from '../server';
import type { TokenVerifier } from '../src/server/authMiddleware';

process.env.NODE_ENV = 'test';

test('RBAC denies unauthenticated, unverified, and newly registered non-admin users', () => {
  assert.equal(resolveUserRole(null).isAdmin, false);

  // Email spoofing with emailVerified = false must be denied
  const spoof = resolveUserRole({
    uid: 'uid_spoof',
    email: 'aravavin@gmail.com',
    emailVerified: false,
  });
  assert.equal(spoof.isAdmin, false);
  assert.equal(spoof.reason, 'email_not_verified');

  // Newly signed-in verified user gets viewer only (no automatic admin privilege)
  const newUser = resolveUserRole({
    uid: 'uid_new',
    email: 'random.new.user@example.com',
    emailVerified: true,
  });
  assert.equal(newUser.isAdmin, false);
  assert.equal(newUser.role, 'viewer');

  // Inactive /admins record must be denied
  const suspendedAdmin = resolveUserRole({
    uid: 'uid_suspended',
    email: 'former.admin@example.com',
    emailVerified: true,
    adminRecordRole: 'catalogue_admin',
    adminRecordActive: false,
  });
  assert.equal(suspendedAdmin.isAdmin, false);

  // Verified bootstrap super admin is granted access
  const superAdmin = resolveUserRole({
    uid: 'uid_owner',
    email: 'aravavin@gmail.com',
    emailVerified: true,
  });
  assert.equal(superAdmin.isAdmin, true);
  assert.equal(superAdmin.isSuperAdmin, true);
  assert.equal(superAdmin.role, 'super_admin');

  // Env bootstrap allowlist parsing
  const emails = parseBootstrapAdminEmails('ops@walldecor99.in, INVALID, OPS@WALLDECOR99.IN');
  assert.ok(emails.includes('aravavin@gmail.com'));
  assert.ok(emails.includes('ops@walldecor99.in'));
});

test('SlidingWindowRateLimiter enforces per-key request limits and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 10_000, maxRequests: 3 });
  assert.equal(limiter.check('ip:1', 1000).allowed, true);
  assert.equal(limiter.check('ip:1', 2000).allowed, true);
  assert.equal(limiter.check('ip:1', 3000).allowed, true);

  const blocked = limiter.check('ip:1', 4000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  // Different key unaffected
  assert.equal(limiter.check('ip:2', 4000).allowed, true);

  // After window expires, requests are allowed again
  assert.equal(limiter.check('ip:1', 12_000).allowed, true);
});

async function startTestServer(options?: {
  verifier?: TokenVerifier;
  rateLimitMaxRequests?: number;
}) {
  const app = createApp({
    verifier: options?.verifier,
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

test('Express /api/v1 enforces 401 unauthorized, 403 non-admin, 400 schema validation, and 429 rate limiting', async () => {
  const mockVerifier: TokenVerifier = async (token: string) => {
    if (token === 'valid-super-admin-token-1234567890') {
      return { uid: 'uid_admin', email: 'aravavin@gmail.com', email_verified: true };
    }
    if (token === 'valid-viewer-non-admin-token-12345') {
      return { uid: 'uid_viewer', email: 'viewer@example.com', email_verified: true };
    }
    if (token === 'unverified-admin-email-token-12345') {
      return { uid: 'uid_unverified', email: 'aravavin@gmail.com', email_verified: false };
    }
    throw new Error('Invalid token');
  };

  const srv = await startTestServer({ verifier: mockVerifier, rateLimitMaxRequests: 25 });
  try {
    // 1. Health endpoint is public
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

    // 4. Verified non-admin viewer -> /auth/me returns 200 with isAdmin:false, but admin route returns 403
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

    // 5. Unverified email spoofing admin email -> 403
    const unverifiedBlocked = await fetch(`${srv.baseUrl}/api/v1/validate/category`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer unverified-admin-email-token-12345',
      },
      body: JSON.stringify({}),
    });
    assert.equal(unverifiedBlocked.status, 403);

    // 6. Verified super admin -> valid product & privatePricing passes with margin calculation
    const adminValid = await fetch(`${srv.baseUrl}/api/v1/validate/product`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-admin-token-1234567890',
      },
      body: JSON.stringify({
        product: {
          sku: 'WD99-WP-900',
          name: 'Champagne Linen Wallpaper',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          sellingPrice: 2400,
          status: 'draft',
        },
        privatePricing: {
          purchasePrice: 1500,
          currency: 'INR',
        },
      }),
    });
    assert.equal(adminValid.status, 200);
    const adminValidJson = (await adminValid.json()) as {
      valid: boolean;
      computed: { marginAmount: number; marginPercent: number };
    };
    assert.equal(adminValidJson.valid, true);
    assert.equal(adminValidJson.computed.marginAmount, 900);
    assert.equal(adminValidJson.computed.marginPercent, 37.5);

    // 7. Verified super admin attempting to inject purchasePrice into public product -> 400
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

    // 8. Storage upload plan rejects path traversal -> 400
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
  } finally {
    await srv.close();
  }

  // 9. Rate limit HTTP 429 enforcement test
  const tightSrv = await startTestServer({ verifier: mockVerifier, rateLimitMaxRequests: 2 });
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
