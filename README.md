# Walldecor99 Catalogue Studio — Phase 1A

**Walldecor99 Catalogue Studio** is a production-oriented interior design catalogue administration system built on React, TypeScript, Tailwind CSS, Node.js/Express, Firebase Authentication, Cloud Firestore, and Cloud Storage.

Phase 1A establishes the secure, scalable foundation for managing categories, subcategories, suppliers, brands, catalogues, and e-commerce-ready product records before automated PDF ingestion (Phase 1B) and public e-commerce channels (Phase 2+).

---

## Core Capabilities Implemented in Phase 1A

- **Firebase Authentication & Admin-Only Access**: Google Sign-In (`signInWithPopup`), explicit verified-email super-admin bootstrap, trusted `/admins` allowlist collection, and zero automatic admin privileges for newly signed-in accounts.
- **Server-Side Security API (`/api/v1/*`)**: Express server verifying Firebase ID tokens (`firebase-admin/auth`), enforcing sliding-window rate limiting, validating complex product/entity payloads via Zod, and planning safe private Cloud Storage paths.
- **Real Cloud Firestore CRUD & Cursor Pagination**:
  - **Dashboard**: Real `getCountFromServer` aggregations and immutable audit trail.
  - **Product Manager**: Cursor-paginated (`startAfter` + `limit`) catalogue grid with full e-commerce product model, isolated confidential purchase pricing (`/products/{id}/privatePricing/pricing`), and product variants (`/productVariants`).
  - **Category & Subcategory Manager**: Configurable taxonomy with create, edit, archive/restore, atomic reordering, and one-click bootstrap for the 9 starter interior categories.
  - **Suppliers & Brands Manager**: Private admin-only supplier directory and public-compatible brand registry.
  - **Catalogue Manager**: Supplier catalogue metadata linked to suppliers, brands, and future PDF object paths.
  - **Settings**: Firestore-backed cost-control quotas, localization default (English / Hindi), registered user overview, and audit log stream.
- **Explicit Phase 1B Placeholders**: PDF Importer, Bulk Image Upload, Media Library, Import History, and Backup & Export display honest `"Coming in Phase 1B"` architectural views with zero fabricated extraction results.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js 20+
- Configured `firebase-applet-config.json` (provisioned via Firebase)

### Setup
```bash
npm install
cp .env.example .env
```

### Run Development Server (Port 3000)
```bash
npm run dev
```

### Run Verification Suite
```bash
# TypeScript type-check
npm run lint

# Firestore security rules lint
npm run lint:rules

# Unit, API security, and Dirty Dozen rules tests
npm test

# Production build
npm run build
```

---

## Documentation Index

- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System boundaries, Cloud Run compatibility, and future e-commerce seams.
- [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) — Complete schema for all 15 Firestore collections and composite indexes.
- [`SECURITY.md`](./SECURITY.md) — Threat model, RBAC bootstrap, Firestore/Storage rules, and API token verification.
- [`PDF_IMPORT_PLAN.md`](./PDF_IMPORT_PLAN.md) — Phase 1B Python Cloud Run worker architecture, resumable uploads, and checkpointing.
- [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) — Phased delivery roadmap from Phase 1A through e-commerce, WhatsApp, and mobile apps.
