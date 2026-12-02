# Walldecor99 Catalogue Studio — Phase 1A

**Walldecor99 Catalogue Studio** is a production-oriented interior design catalogue administration system built on React, TypeScript, Tailwind CSS, Node.js/Express, Firebase Authentication, Cloud Firestore, and Cloud Storage.

Phase 1A establishes the secure, scalable foundation for managing categories, subcategories, suppliers, brands, catalogues, and e-commerce-ready product records before automated PDF ingestion (Phase 1B) and public e-commerce channels (Phase 2+).

---

## Verified Firebase Configuration

- **Firebase Project ID**: `elevated-passkey-5gtt6`
- **Firestore Database ID**: `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1`
- **Cloud Storage Bucket**: `elevated-passkey-5gtt6.firebasestorage.app`
- **GitHub Repository**: `mysticgaurav-wq/001`

---

## Core Capabilities Implemented in Phase 1A

- **Firebase Authentication & UID-Based Admin Access**: Google Sign-In (`signInWithPopup`), pure UID-based authorization via the trusted Firestore `/admins/{uid}` collection (zero hardcoded administrator emails in rules or runtime code), explicit server-side bootstrap CLI (`scripts/bootstrap-admin.ts`), and zero automatic admin privileges for newly signed-in accounts.
- **Server-Side Security API (`/api/v1/*`)**: Express server verifying Firebase ID tokens (`firebase-admin/auth`), checking active `/admins/{uid}` records in the named Firestore database, enforcing bounded rate limiting (`60000` ms / `120` reqs default), validating complex product/entity payloads via Zod, and planning safe private Cloud Storage paths.
- **Real Cloud Firestore CRUD & Cursor Pagination**:
  - **Dashboard**: Real `getCountFromServer` aggregations and immutable audit trail.
  - **Product Manager**: Cursor-paginated (`startAfter` + `limit`) catalogue grid with full e-commerce product model, isolated confidential purchase pricing (`/products/{id}/privatePricing/pricing`), and product variants (`/productVariants`).
  - **Category & Subcategory Manager**: Configurable taxonomy with create, edit, archive/restore, atomic reordering, and one-click initialization for the 9 starter interior categories.
  - **Suppliers & Brands Manager**: Private admin-only supplier directory and public-compatible brand registry.
  - **Catalogue Manager**: Supplier catalogue metadata linked to suppliers, brands, and future PDF object paths.
  - **Settings**: Firestore-backed cost-control quotas, trusted `/admins` UID management (super admin only), localization default (English / Hindi), registered user overview, and immutable audit log stream.
- **Explicit Phase 1B Placeholders**: PDF Importer, Bulk Image Upload, Media Library, Import History, and Backup & Export display explicit `"Coming in Phase 1B"` architectural views with zero fabricated extraction results.

---

## Environment Configuration

Copy `.env.example` to `.env` (never commit `.env` or service account keys):

| Variable | Default / Value | Required in Phase 1A |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` (`production` on Cloud Run) | Optional |
| `PORT` | `3000` (`8080` injected by Cloud Run) | Optional |
| `APP_URL` | `http://localhost:3000` | Optional |
| `FIREBASE_PROJECT_ID` | `elevated-passkey-5gtt6` (fallback: `firebase-applet-config.json`) | Optional |
| `FIREBASE_DATABASE_ID` | `ai-studio-2d760d50-f8ec-442f-b3af-1502ab9880e1` (fallback: `firebase-applet-config.json`) | Optional |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Optional (safe default enforced) |
| `RATE_LIMIT_MAX_REQUESTS` | `120` | Optional (safe default enforced) |
| `GEMINI_API_KEY` | `""` | Optional (Phase 1B+) |
| `PDF_WORKER_SERVICE_URL` | `""` | Optional (Phase 1B+) |
| `PDF_WORKER_SHARED_SECRET` | `""` | Optional (Phase 1B+) |

---

## Quick Start & Verification Commands

```bash
# Install dependencies & prepare env template
npm install
cp .env.example .env

# Run development server (Port 3000)
npm run dev

# TypeScript type-check
npm run lint

# Firestore security rules lint
npm run lint:rules

# Unit, API security, and static rules invariant tests
npm test

# Firebase Local Emulator integration tests (Java 21 & Firebase CLI; runs automatically in .github/workflows/phase1a-security-ci.yml)
firebase emulators:exec --project demo-walldecor99-phase1a --only firestore,storage "npm run test:emulator"

# Trusted server-side admin bootstrap / lockout verification CLI
npm run bootstrap:admin -- --verify-only

# Production build
npm run build
```

---

## Documentation Index

- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System boundaries, named Firestore DB alignment, and future e-commerce seams.
- [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) — Complete schema for all 15 Firestore collections and composite indexes.
- [`SECURITY.md`](./SECURITY.md) — Zero-trust UID-based RBAC, explicit server-side bootstrap & cutover guide, and rules architecture.
- [`PDF_IMPORT_PLAN.md`](./PDF_IMPORT_PLAN.md) — Phase 1B Python Cloud Run worker architecture, resumable uploads, and checkpointing.
- [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) — Phased delivery roadmap from Phase 1A through e-commerce, WhatsApp, and mobile apps.
