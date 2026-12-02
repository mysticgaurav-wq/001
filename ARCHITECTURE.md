# Walldecor99 Catalogue Studio — System Architecture

## 1. High-Level Topology

```
┌──────────────────────────────────────────────────────────────────────┐
│  Browser (React 19 + TypeScript + Tailwind CSS v4)                   │
│  • Firebase Web SDK (Auth Popup, Cloud Firestore, Cloud Storage)     │
│  • Cursor-paginated queries (never loads full product collection)    │
│  • Calls /api/v1/* with Authorization: Bearer <Firebase ID Token>    │
└───────────────────┬───────────────────────────────┬──────────────────┘
                    │ HTTPS (Bearer ID Token)       │ Direct SDK (Rules-Enforced)
                    ▼                               ▼
┌────────────────────────────────────┐   ┌─────────────────────────────┐
│  Node.js / Express Server (Port 3000│   │  Firebase Platform          │
│  or Cloud Run PORT)                │   │  • Firebase Auth (Google)   │
│  • Firebase ID Token Verification  │   │  • Cloud Firestore          │
│  • Sliding-Window Rate Limiter     │   │    (Deny-by-default rules)  │
│  • Zod Schema Validation Endpoints │   │  • Cloud Storage            │
│  • Safe GCS Path & MIME Planner    │   │    (6 private namespaces)   │
└───────────────────┬────────────────┘   └──────────────▲──────────────┘
                    │ (Phase 1B: Cloud Tasks / PubSub)  │
                    ▼                                   │
┌───────────────────────────────────────────────────────┴──────────────┐
│  Phase 1B Independent Python PDF Worker (Google Cloud Run Jobs)      │
│  • PyMuPDF / pdf2image full-page render & embedded image extraction  │
│  • Auto/manual crop, SHA-256 deduplication, WebP/thumbnail build     │
│  • OCR + Gemini AI structured attribute extraction (server-only)     │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. Folder Structure

```
/
├── server.ts                          # Cloud Run compatible Express + Vite server
├── firebase-applet-config.json        # Provisioned Firebase project config
├── firebase-blueprint.json            # Canonical schema blueprint IR
├── firestore.rules                    # Hardened deny-by-default Firestore rules
├── firestore.indexes.json             # Composite pagination indexes
├── storage.rules                      # Hardened Cloud Storage namespace rules
├── eslint.config.mjs                  # @firebase/eslint-plugin-security-rules config
├── src/
│   ├── firebase.ts                    # Firebase SDK init, testConnection(), error handler
│   ├── types/domain.ts                # Canonical TypeScript domain contracts
│   ├── shared/
│   │   ├── validation.ts              # Shared Zod schemas, margin math, storage path builder
│   │   ├── rbac.ts                    # Pure RBAC & admin bootstrap evaluation
│   │   └── i18n.ts                    # English & Hindi localization dictionaries
│   ├── server/
│   │   ├── authMiddleware.ts          # Server-side Firebase ID token verification
│   │   ├── rateLimit.ts               # Sliding-window per-IP / per-UID rate limiter
│   │   └── apiRouter.ts               # /api/v1/* validation & security endpoints
│   ├── services/
│   │   ├── apiClient.ts               # Authenticated fetch wrapper
│   │   └── firestoreRepos.ts          # Paginated Firestore repositories & audit logger
│   ├── contexts/                      # AuthContext, LocaleContext
│   └── components/                    # Modular UI shell, SignInGate, 11 admin modules
└── tests/                             # node:test unit, API security, and rules tests
```

## 3. Scalability & Performance Principles (1,000 to 100,000+ Products)

1. **Cursor-Only Pagination**: `productsRepo.listPaginated` fetches strictly `limit(pageSize + 1)` with `startAfter(lastVisible)`. The full catalogue is never loaded into browser memory.
2. **Server-Side Aggregation Counts**: Dashboard KPIs use `getCountFromServer()` rather than downloading documents to count them.
3. **Bounded Documents**: No unbounded arrays in Firestore documents (`searchTags <= 20`, `additionalImageRefs <= 12`). Variants live in `/productVariants`, confidential pricing in `/products/{id}/privatePricing/pricing`, and extracted PDF pages in `/importItems`.
4. **Media Offloaded to Cloud Storage**: Firestore stores only compact storage object paths (`<= 500` chars). Base64 blobs are blocked in both Zod validation and Firestore security rules.

## 4. Future E-Commerce Compatibility Boundaries

Every future module connects to the exact same canonical `/products/{productId}`, `/productVariants/{variantId}`, `/categories/{categoryId}`, and `/mediaAssets/{assetId}` collections without re-uploading products:

- **Public Storefront & Mobile Apps (Android/iOS)**: Will read published `/products` and `/optimized-web/` assets while `/suppliers` and `/products/{id}/privatePricing` remain strictly inaccessible.
- **WhatsApp Ordering, Cart, Quotations & Material Calculators**: Consume `sellingUnit` (`roll`, `panel`, `sheet`, `piece`, `sqft`, `rft`), `width`, `height`, `length`, `coverageArea`, `sellingPrice`, `mrp`, `gstRate`, and `minOrderQuantity`.
- **GST Invoicing & Inventory**: Leverage `gstRate`, `stockQuantity`, `sku`, and immutable audit trails.
- **AI Wall Visualizer**: Consumes high-resolution cropped swatches from `cropped-images/` and `optimized-web/` without touching confidential supplier records.
