# Walldecor99 Catalogue Studio — Security Architecture

## 1. Zero-Trust Default Posture

- **Firestore (`firestore.rules`)**: Starts with `match /{document=**} { allow read, write: if false; }`. Every collection requires explicit authentication, verified email (`request.auth.token.email_verified == true`), strict schema validation (`isValid[Entity]`), and administrator verification.
- **Cloud Storage (`storage.rules`)**: Global deny-by-default. All 6 namespaces are private and admin-only, enforcing MIME type allowlists, maximum byte ceilings, safe segment regexes, and immutability on original PDFs and extracted images.
- **No Disabled Rules**: Security rules are never relaxed for development convenience and are statically linted using `@firebase/eslint-plugin-security-rules`.

## 2. Authentication & Explicit Admin Bootstrap Procedure

1. Users authenticate via Firebase Authentication (Google Sign-In popup).
2. **No Automatic Admin Privileges**: When a new user signs in for the first time, `/users/{uid}` creation is strictly constrained to `role: "viewer"` and `status: "pending"`. Attempting to self-assign `super_admin`, `catalogue_admin`, or `reviewer` is denied by Firestore rules.
3. **Explicit Bootstrap**: The verified studio owner account (`aravavin@gmail.com`, requiring `email_verified == true`) acts as the initial `super_admin`. Additional administrators are onboarded explicitly by creating an active record in `/admins/{uid}` with `role` set to `super_admin`, `catalogue_admin`, or `reviewer`.
4. **Environment Override**: On the Express API server, `BOOTSTRAP_ADMIN_EMAILS` can be configured via secrets/environment variables without hardcoding credentials in source code.

## 3. Server-Side Enforcement (`server.ts` & `src/server/`)

- **Firebase ID Token Verification**: Every protected `/api/v1/*` route extracts `Authorization: Bearer <token>` and cryptographically verifies it using `firebase-admin/auth` `verifyIdToken(token)`. Missing or invalid tokens receive `401 Unauthorized`; verified non-admins receive `403 Forbidden`.
- **Zod Input Validation**: Product, private pricing, category, subcategory, supplier, brand, catalogue, and upload-plan payloads are strictly validated on the server before Firestore writes.
- **Path Traversal & File Type Guards**: `validateAndBuildStoragePath()` strips/rejects `..`, `/` and `\` in filenames and validates namespace-specific MIME allowlists and byte caps.
- **Rate Limiting**: Sliding-window per-IP / per-UID rate limiter returns standard `X-RateLimit-*` headers and `429 Too Many Requests` upon threshold breach.
- **HTTP Hardening**: `x-powered-by` disabled, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, JSON body limit `256kb`, and zero wildcard CORS on authenticated endpoints.

## 4. Private Commercial Data Separation

- Purchase prices (`purchasePrice`), `supplierDiscountPercent`, and `confidentialNotes` are isolated in `/products/{productId}/privatePricing/pricing`.
- Supplier contacts, GSTIN, and payment terms reside strictly in `/suppliers/{supplierId}`.
- Canonical `/products/{productId}` documents explicitly forbid `purchasePrice` via `.strict()` Zod schema and `data.keys().hasOnly(...)` in `firestore.rules`.

## 5. Immutable Audit Logging

- Administrative mutations append an audit record to `/auditLogs/{logId}` with `actorUid == request.auth.uid` and `createdAt == request.time`.
- `update` and `delete` on `/auditLogs` are permanently denied for all roles, including super admins.

## 6. Separate Development & Production Environments

- Never share Firebase projects, Storage buckets, or service accounts between development and production.
- Configure distinct Cloud Run services with least-privilege IAM roles (`roles/datastore.user`, `roles/storage.objectAdmin` scoped per bucket) when deploying Phase 1B workers.
