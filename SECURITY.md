# Walldecor99 Catalogue Studio — Security Architecture

## 1. Zero-Trust Default Posture

- **Firestore (`firestore.rules`)**: Starts with `match /{document=**} { allow read, write: if false; }`. Every collection requires explicit authentication, verified email (`request.auth.token.email_verified == true`), strict schema validation (`isValid[Entity]`), and pure UID-based administrator verification against `/admins/$(request.auth.uid)`.
- **Cloud Storage (`storage.rules`)**: Global deny-by-default. All 6 namespaces are private and admin-only, enforcing MIME type allowlists, maximum byte ceilings, safe segment regexes, immutability on original PDFs and extracted images, and cross-service UID-based admin verification targeting the exact named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`).
- **No Hardcoded Admin Emails**: No permanent administrator email addresses exist in `firestore.rules`, `storage.rules`, `src/shared/rbac.ts`, `src/server/authMiddleware.ts`, or `src/contexts/AuthContext.tsx`.
- **No Disabled Rules**: Security rules are never relaxed for development convenience and are linted using `@firebase/eslint-plugin-security-rules`.

---

## 2. Pure UID-Based Administrator Authorization

1. Users authenticate via Firebase Authentication (Google Sign-In popup).
2. **No Automatic Admin Privileges**: When a new user signs in for the first time, `/users/{uid}` creation is strictly constrained to `role: "viewer"` and `status: "pending"`. Self-assigning `super_admin`, `catalogue_admin`, or `reviewer` is denied by Firestore rules.
3. **Trusted `/admins/{uid}` Source of Truth**:
   - Every privileged Firestore operation checks:
     - `request.auth != null && request.auth.token.email_verified == true`
     - `exists(/databases/$(database)/documents/admins/$(request.auth.uid))`
     - `active == true`
     - `role in ['super_admin', 'catalogue_admin', 'reviewer']` (or `role == 'super_admin'` for admin management)
   - Every Cloud Storage operation performs the same UID-based check against `/databases/ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1/documents/admins/$(request.auth.uid)`.
   - Every protected Express `/api/v1/*` route cryptographically verifies the Firebase ID token (`firebase-admin/auth`) and looks up `/admins/{uid}` in the named Firestore database (`ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`).

---

## 3. Explicit Server-Side Bootstrap & Safe Cutover Procedure (Preventing Admin Lockout)

Before deploying the UID-only `firestore.rules` and `storage.rules` to production, verify that the legitimate studio owner already has an active `super_admin` record in `/admins/{uid}` inside database `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`:

### Option A — Trusted Server-Side CLI (`scripts/bootstrap-admin.ts`)
Run from a trusted operator environment with Application Default Credentials (`gcloud auth application-default login` on a user-owned GCP project with `roles/datastore.user`, or against the local Firebase Emulator). Privileged writes require the explicit `--confirm-owner-authorization` flag:

```bash
# Step 1: Preview the exact named database & document path without writing
npm run bootstrap:admin -- --uid "<LEGITIMATE_ADMIN_UID>" --email "<VERIFIED_EMAIL>" --role super_admin --dry-run

# Step 2: Explicitly authorize and create/upsert /admins/{uid} + immutable audit log
npm run bootstrap:admin -- --uid "<LEGITIMATE_ADMIN_UID>" --email "<VERIFIED_EMAIL>" --role super_admin --confirm-owner-authorization

# Step 3: Verify at least one active super_admin exists AND all 9 categories remain intact
npm run bootstrap:admin -- --verify-only
```

### Option B — Ongoing Super-Admin Management & Firebase Console (Starter Tier Projects)
The temporary one-time in-app UID migration helper has been permanently removed after owner verification. Ongoing administrator provisioning is restricted strictly to:
1. **Active Super Administrator UI**: Settings -> **Trusted Administrator UIDs (`/admins`)** inside the authenticated dashboard.
2. **Firebase Console** (emergency owner administration on Starter Tier projects): Firestore Database `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1` -> `/admins/{uid}` with:
   - Document ID: `<verified-firebase-uid>`
   - `uid` (string): `<verified-firebase-uid>`
   - `email` (string): `<verified-owner-email>`
   - `role` (string): `"super_admin"` | `"catalogue_admin"` | `"reviewer"`
   - `active` (boolean): `true`
   - `grantedBy` (string): `<verified-granting-admin-uid>`
   - `createdAt` (timestamp): server timestamp
   - `updatedAt` (timestamp): server timestamp
   - `schemaVersion` (number): `1`

### Production Rules Deployment Commands (Execute Only After Explicit Owner Approval)
```bash
firebase use elevated-passkey-5gtt6
firebase deploy --only firestore:rules
firebase deploy --only firestore:indexes
firebase deploy --only storage
```

---

## 4. Server-Side Enforcement (`server.ts` & `src/server/`)

- **Consistent Named Database Targeting**: `src/server/firebaseAdmin.ts` initializes `firebase-admin` with `projectId: "elevated-passkey-5gtt6"` and binds `getFirestore(app, "ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1")`.
- **Firebase ID Token + UID Admin Verification**: Every protected `/api/v1/*` route verifies `Authorization: Bearer <token>` using `firebase-admin/auth`, then resolves `/admins/{uid}` in the named database. Missing/invalid tokens receive `401`; non-admins, inactive admins, and unverified emails receive `403`.
- **Zod Input Validation**: Product, private pricing, category, subcategory, supplier, brand, catalogue, and upload-plan payloads are strictly validated on the server before Firestore writes.
- **Path Traversal & File Type Guards**: `validateAndBuildStoragePath()` rejects `..`, `/`, and `\` in filenames and validates namespace-specific MIME allowlists and byte caps.
- **Rate Limiting**: Safe bounded defaults (`RATE_LIMIT_WINDOW_MS=60000`, `RATE_LIMIT_MAX_REQUESTS=120`) with `X-RateLimit-*` headers and `429 Too Many Requests`.
- **HTTP Hardening**: `x-powered-by` disabled, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, JSON body limit `256kb`, and zero wildcard CORS on authenticated endpoints.

---

## 5. Private Commercial Data & Immutable Audit Logging

- Purchase prices (`purchasePrice`), `supplierDiscountPercent`, and `confidentialNotes` are isolated in `/products/{productId}/privatePricing/pricing`.
- Supplier contacts, GSTIN, and payment terms reside strictly in `/suppliers/{supplierId}`.
- Canonical `/products/{productId}` documents forbid `purchasePrice` via `.strict()` Zod schema and `data.keys().hasOnly(...)` in `firestore.rules`.
- `/auditLogs/{logId}` documents are append-only (`update` and `delete` permanently denied for all roles, including super admins).

---

## 6. Real Firebase Emulator Suite Testing & GitHub Actions CI

Run the full `@firebase/rules-unit-testing` + named-database emulator integration suite locally or via `.github/workflows/phase1a-security-ci.yml` (Node.js 22 + Java 21 + Firebase CLI 15):

```bash
firebase emulators:exec \
  --project demo-walldecor99-phase1a \
  --only firestore,storage \
  "npm run test:emulator"
```
