# Security Summary

**Reviewed Files**: 22  
**Issues Resolved**: 2

### Issues Resolved

| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Cross-Service Admin Lookup Mismatch | `storage.rules` | 23 | Cloud Storage admin checks looked up `/databases/(default)/documents/admins/...` instead of the provisioned named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`), which would reject valid allowlisted admins on Storage operations. | Medium | Fixed | Updated both `firestore.exists` and `firestore.get` calls in `storage.rules` to target `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/$(request.auth.uid)` and added an automated regression assertion in `tests/firestore.rules.test.ts`. |
| Unbounded Rate-Limit Env Var Parsing | `src/server/apiRouter.ts` | 53 | Raw `Number(process.env.RATE_LIMIT_*)` coercion could produce `NaN` or non-positive limits if an environment variable was misconfigured, disabling or misbehaving rate limiting. | Medium | Fixed | Added `parseSafeInt` with strict lower/upper bounds (`windowMs`: 1s–1h defaulting to `60000` ms; `maxRequests`: 5–5000 defaulting to `120`) so server-side rate limiting always falls back safely. |
| Transitive gRPC Advisory in Firebase SDK | `bun.lock` (`@grpc/grpc-js@1.9.16`) | — | `bun audit` flagged a transitive `@grpc/grpc-js` advisory pulled in by `@firebase/firestore-compat` inside `firebase@13.4.0`. The app does not import `@firebase/firestore-compat` or run a gRPC server (`firebase-admin/auth` verifies tokens over HTTPS JWKS). | Low | Needs Follow-Up | Track upstream `firebase` SDK releases and upgrade `firebase` once `@firebase/firestore` updates `@grpc/grpc-js` to `>=1.13.6`. |

### Safeguards Verified

| Area | File | How It's Protected |
|---|---|---|
| Deny-by-Default Firestore Rules | `firestore.rules` | Starts with a global deny catch-all, enforces verified email (`email_verified == true`), restricts all 15 collections to verified admins (or owner on `/users/{uid}`), validates every write with strict `hasAll`/`hasOnly` blueprints, blocks Base64 `data:` blobs, and locks `/auditLogs` as append-only. Passed `@firebase/eslint-plugin-security-rules` with zero errors. |
| Private Cloud Storage Namespaces | `storage.rules` | Global deny catch-all with 6 admin-only namespaces (`raw-pdfs/`, `extracted-images/`, `cropped-images/`, `optimized-web/`, `thumbnails/`, `exports/`), strict MIME allowlists, byte caps (150 MB PDF / 25 MB image / 50 MB export), and immutability on original PDFs and extracted images. |
| Server-Side Token Verification & RBAC | `src/server/authMiddleware.ts`, `src/shared/rbac.ts` | Protected `/api/v1/*` routes verify `Authorization: Bearer <Firebase ID Token>` using `firebase-admin/auth`, deny missing/invalid tokens with `401`, deny non-admins and unverified emails with `403`, and never grant automatic admin privileges to newly signed-in users. |
| Confidential Data Separation | `src/shared/validation.ts`, `src/services/firestoreRepos.ts`, `firestore.rules` | Purchase prices, supplier discounts, and commercial notes are stored strictly in `/products/{id}/privatePricing/pricing` and `/suppliers/{id}`; canonical `/products/{id}` rejects `purchasePrice` via `.strict()` Zod schema and `hasOnly` Firestore rules. |
| Secrets & Bundle Hygiene | `.env.example`, `.gitignore`, `dist/` | Zero hardcoded private keys or credentials in source code or the compiled `dist/` bundle; `.env*` excluded in `.gitignore` while keeping `.env.example` committed. |
| Safe Rendering & Headers | `server.ts`, `src/components/` | No `dangerouslySetInnerHTML`, `innerHTML`, `eval()`, or wildcard CORS; `x-powered-by` disabled; `X-Content-Type-Options: nosniff` and `Referrer-Policy` enforced; `256kb` JSON body limit active. |

---

## PoC Verification

### 1. Storage Rules Cross-Service Database Lookup Alignment

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Service Database ID Mismatch |
| Impact | Medium |
| Affected File | `storage.rules:23` |
| Test Scenario | Non-bootstrap admin present in `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/{uid}` requesting access to `raw-pdfs/` |

#### How It Was Fixed
Updated `storage.rules` `isAdmin()` helper to query the provisioned named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`) rather than `(default)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Verified admin user requests read/create on `/raw-pdfs/{supplierId}/{catalogueId}/{fileName}` | Enters `isAdmin()` check at `storage.rules:20` |
| 2 | `firestore.exists` and `firestore.get` evaluate `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/$(request.auth.uid)` | Resolves active admin document from the live database |
| 3 | `tests/firestore.rules.test.ts` asserts exact DB ID match and absence of `(default)` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Storage security rules now reference the exact provisioned Firestore database ID for admin allowlist lookups.

### 2. Rate-Limit Environment Variable Resilience

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Configuration Parsing on Rate Limiter |
| Impact | Medium |
| Affected File | `src/server/apiRouter.ts:50-65` |
| Test Scenario | Server booted with invalid `RATE_LIMIT_MAX_REQUESTS="invalid"` or `"-1"` followed by burst requests to `/api/v1/health` |

#### How It Was Fixed
Replaced raw `Number(...)` parsing with `parseSafeInt(raw, fallback, min, max)`, clamping values safely and falling back to `60000` ms / `120` requests per window.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `createApiRouter()` reads `process.env.RATE_LIMIT_WINDOW_MS` and `RATE_LIMIT_MAX_REQUESTS` | Enters `parseSafeInt()` at `src/server/apiRouter.ts:50` |
| 2 | Invalid, empty, or out-of-range values fail `Number.isFinite` / range bounds | Returns safe fallback (`60000` ms / `120` requests) |
| 3 | `SlidingWindowRateLimiter` enforces cap and returns HTTP `429` once exceeded (verified in `tests/security.test.ts`) | **Handled Safely** |

#### Conclusion
**Fix Verified** — Misconfigured rate-limit environment variables can no longer disable server-side throttling.
