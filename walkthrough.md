# Security Summary

**Reviewed Files**: 28  
**Issues Resolved**: 4

### Issues Resolved

| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Administrator Email Authorization | `firestore.rules`, `storage.rules`, `src/shared/rbac.ts`, `src/server/authMiddleware.ts` | 24, 16, 11, 85 | Permanent hardcoded administrator email authorization (`isBootstrapSuperAdmin()` / `DEFAULT_BOOTSTRAP_ADMINS` / `BOOTSTRAP_ADMIN_EMAILS`) bypassed the trusted `/admins/{uid}` allowlist across rules, client RBAC, and server middleware. | High | Fixed | Removed all permanent hardcoded email checks across Firestore rules, Storage rules, frontend RBAC, and Express auth middleware; enforced strict UID-based lookup against `/admins/{uid}` (`active == true` + valid role) and added an explicit operator-run server bootstrap CLI (`scripts/bootstrap-admin.ts`) with `--verify-only` lockout safety checks. |
| Named Firestore Database Alignment for Admin SDK & Storage | `src/server/firebaseAdmin.ts`, `storage.rules`, `firebase.json` | 73, 18, 3 | Server-side Admin SDK needed explicit binding to the named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`), and Storage rules needed role verification alongside active-status checks against that exact named database. | Medium | Fixed | Created `src/server/firebaseAdmin.ts` explicitly binding `getFirestore(app, firestoreDatabaseId)`, updated `storage.rules` to verify both `active == true` and valid role on `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/$(request.auth.uid)`, and added `firebase.json` aligned to the same named database. |
| Unbounded Rate-Limit Env Var Parsing | `src/server/apiRouter.ts` | 48 | Raw numeric coercion on `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX_REQUESTS` could yield `NaN` or non-positive values when misconfigured. | Medium | Fixed | Enforced `parseSafeInt()` with safe defaults (`60000` ms / `120` requests) and upper/lower bounds, covered by unit tests in `tests/security.test.ts`. |
| Transitive gRPC Advisory in Firebase SDK | `package.json`, `package-lock.json` (`@grpc/grpc-js`) | 50 | `@firebase/firestore` pinned `@grpc/grpc-js@~1.9.0` (`1.9.16`), flagging high-severity advisories (`GHSA-m9gg-hp2v-232j`, `GHSA-f596-whhp-79r4`). | Low | Fixed | Pinned compatible Firebase SDK (`12.19.0`) + `@firebase/rules-unit-testing@5.0.2` for Node 22 and added an npm `overrides` entry pinning `@grpc/grpc-js` to patched `1.14.7` (matching `firebase-admin` / `google-gax`), achieving `0 vulnerabilities` in `npm audit`. |

### Safeguards Verified

| Area | File | How It's Protected |
|---|---|---|
| Pure UID-Based Access Control | `firestore.rules`, `storage.rules`, `src/shared/rbac.ts`, `src/server/authMiddleware.ts` | Every privileged read/write requires a verified Firebase Auth token (`email_verified == true`) AND an active UID document in `/admins/{uid}` with role in `['super_admin', 'catalogue_admin', 'reviewer']`. Zero hardcoded emails remain in runtime code or rules. |
| Explicit Server-Side Bootstrap & Temporary Migration Removal | `scripts/bootstrap-admin.ts`, `src/components/auth/SignInGate.tsx`, `src/services/firestoreRepos.ts`, `src/components/modules/SettingsView.tsx` | One-time in-app UID migration helper has been permanently removed after owner verification; ongoing admin grants occur strictly via verified `super_admin` Settings UI or the operator CLI (`--confirm-owner-authorization`). |
| Confidential Commercial Data Isolation | `firestore.rules`, `src/shared/validation.ts`, `src/services/firestoreRepos.ts` | Purchase prices and commercial notes live strictly in `/products/{id}/privatePricing/pricing`; supplier contacts live in `/suppliers/{id}`; public `/products/{id}` rejects `purchasePrice` via `.strict()` Zod schema and `hasOnly` Firestore rules. |
| Append-Only Audit Trail | `firestore.rules`, `src/services/firestoreRepos.ts` | `/auditLogs/{logId}` requires `actorUid == request.auth.uid` and `createdAt == request.time` on create; `update` and `delete` are permanently denied for all roles. |
| Secrets & Bundle Hygiene | `.env.example`, `.gitignore`, `dist/` | Zero private keys, service account JSON files, or server secrets exist in source code or the compiled `dist/` bundle. Phase 1B variables (`PDF_WORKER_SERVICE_URL`, `PDF_WORKER_SHARED_SECRET`, `GEMINI_API_KEY`) remain optional placeholders. |
| Real Emulator Integration Coverage & CI | `tests/emulator.rules.test.ts`, `.github/workflows/phase1a-security-ci.yml`, `firebase.json` | GitHub Actions CI (Node.js 22 + Java 21 + Firebase CLI) executes 11 real Firestore & Storage emulator integration test groups on isolated project `demo-walldecor99-phase1a` targeting named DB `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`. |

---

## PoC Verification

### 1. Removal of Hardcoded Admin Email Authorization

#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Email Bypass in Authorization Layer |
| Impact | High |
| Affected File | `firestore.rules:24`, `storage.rules:16`, `src/shared/rbac.ts:11`, `src/server/authMiddleware.ts:85` |
| Test Scenario | Authenticated user with a verified email matching the former hardcoded address (or any email) but **no** active document in `/admins/{uid}` attempts to access `/api/v1/validate/product`, Firestore `/categories`, or Storage `raw-pdfs/` |

#### How It Was Fixed
Removed `isBootstrapSuperAdmin()`, `DEFAULT_BOOTSTRAP_ADMINS`, and `BOOTSTRAP_ADMIN_EMAILS` from all rules, client RBAC, and server middleware. All layers now require a verified Firebase UID with an active `/admins/{uid}` record in named database `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller sends a valid Bearer ID token with `email_verified: true` and no `/admins/{uid}` record to `POST /api/v1/validate/product` | Enters `createRequireAuthMiddleware` at `src/server/authMiddleware.ts:62` |
| 2 | `lookupTrustedAdminRecord(decoded.uid, token)` queries `/admins/{uid}` in `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1` and finds no active record (`null`) | `resolveUserRole()` returns `{ role: 'viewer', isAdmin: false, reason: 'not_authorized_admin' }` |
| 3 | Middleware returns HTTP `403 Forbidden`; Firestore & Storage rules independently reject the UID via `exists(.../admins/$(request.auth.uid))` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Administrator authorization now depends exclusively on active UID records in the trusted `/admins` collection with zero hardcoded email bypasses.

### 2. Named Firestore Database Consistency Across Admin SDK, Client SDK, and Storage Rules

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Service Database ID Alignment |
| Impact | Medium |
| Affected File | `src/server/firebaseAdmin.ts:73`, `storage.rules:18`, `src/firebase.ts:8` |
| Test Scenario | Active UID admin in named database `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1` triggers server API validation and Storage upload |

#### How It Was Fixed
Centralized named database configuration in `src/server/firebaseAdmin.ts` (`getFirestore(app, firestoreDatabaseId)`), synchronized `storage.rules` cross-service lookups to `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/$(request.auth.uid)` with `active == true` and role validation, and aligned `firebase.json`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Server loads `loadServerFirebaseConfig()` from `firebase-applet-config.json` / env | Resolves `elevated-passkey-5gtt6` and `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1` |
| 2 | `getAdminFirestore()` binds `getFirestore(app, firestoreDatabaseId)`; `src/firebase.ts` binds client `getFirestore(app, firebaseConfig.firestoreDatabaseId)`; `storage.rules` queries the exact same DB path | All three surfaces target the identical named database |
| 3 | Verified by automated assertions in `tests/security.test.ts` and `tests/firestore.rules.test.ts` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Firebase Admin SDK, frontend Firestore client, Storage rules, and `firebase.json` consistently target `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`.
