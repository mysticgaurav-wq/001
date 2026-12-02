# Walldecor99 Catalogue Studio — Database Schema (Cloud Firestore)

All documents use stable unique string IDs (`^[a-zA-Z0-9_-]{1,128}$`), Firestore `serverTimestamp()` values for `createdAt`/`updatedAt`, and an integer `schemaVersion` (currently `1`) for safe future migrations.

## 1. Collection Inventory (15 Collections)

| Collection Path | Access Scope (Phase 1A) | Purpose |
|---|---|---|
| `/admins/{adminUid}` | Super-admin managed; self-read | Trusted allowlist granting `super_admin`, `catalogue_admin`, or `reviewer` access |
| `/users/{userId}` | Owner or Admin | User profiles (`viewer` / `pending` by default; zero self-escalation) |
| `/categories/{categoryId}` | Admin-only | Configurable top-level categories (`sortOrder`, `defaultSellingUnit`, `isArchived`) |
| `/subcategories/{subcategoryId}` | Admin-only | Subcategories referencing verified existing `categoryId` |
| `/brands/{brandId}` | Admin-only | Interior decor brands optionally linked to `defaultSupplierId` |
| `/suppliers/{supplierId}` | Strictly Admin-only (Private) | Confidential supplier contact, GSTIN, and commercial terms |
| `/catalogues/{catalogueId}` | Admin-only | Supplier PDF/physical catalogue metadata |
| `/products/{productId}` | Admin-only (Future public read for `published`) | Canonical product document **excluding** purchase prices |
| `/products/{productId}/privatePricing/{pricingId}` | Strictly Admin-only (Private) | Isolated confidential purchase price, supplier discount %, and landing cost notes |
| `/productVariants/{variantId}` | Admin-only | Colour/finish/size variants referencing `productId` |
| `/mediaAssets/{assetId}` | Admin-only | Cloud Storage object metadata & SHA-256 deduplication hashes |
| `/importJobs/{jobId}` | Admin-only | Persistent Phase 1B PDF worker job records (9 statuses + checkpoints) |
| `/importItems/{itemId}` | Admin-only | Individual extracted page/product candidates linked to `jobId` |
| `/auditLogs/{logId}` | Admin-only (Append-only) | Immutable audit trail (`update` and `delete` permanently denied) |
| `/appSettings/{settingId}` | Admin-only | Localization defaults, pagination caps, and cost-control quotas |

## 2. Canonical Product Document (`/products/{productId}`)

- **Mandatory fields**: `id`, `sku`, `name`, `categoryId`, `sellingUnit`, `status`, `createdBy`, `createdAt`, `updatedAt`, `schemaVersion`.
- **Nullable optional fields** (remain `null` when missing; never invented by AI):
  `supplierProductCode`, `description`, `subcategoryId`, `brandId`, `supplierId`, `catalogueId`, `sourcePdfPageNumber`, `primaryImageRef`, `colour`, `designPattern`, `material`, `width`, `height`, `length`, `thickness`, `coverageArea`, `measurementUnit`, `sellingPrice`, `mrp`, `gstRate`, `stockQuantity`, `minOrderQuantity`.
- **Bounded arrays**:
  - `additionalImageRefs`: max 12 storage paths (`data:` URIs forbidden)
  - `searchTags`: max 20 lowercase tags (`<= 40` chars each)
- **Selling units**: `roll`, `panel`, `sheet`, `piece`, `sqft`, `rft`
- **Statuses**: `draft`, `reviewed`, `published`, `archived`

## 3. Confidential Pricing Isolation (`/products/{productId}/privatePricing/pricing`)

Stored in a dedicated subcollection so future e-commerce security rules opening `/products/{productId}` (`where status == 'published'`) can never leak `purchasePrice`, `supplierDiscountPercent`, or `confidentialNotes`.

## 4. Private Cloud Storage Namespaces (`storage.rules`)

1. `raw-pdfs/{supplierId}/{catalogueId}/{fileName}` — Original supplier PDFs (`application/pdf`, max 150 MB, **immutable**)
2. `extracted-images/{jobId}/{fileName}` — Original extracted images (`jpeg/png/webp/avif`, max 25 MB, **immutable**)
3. `cropped-images/{productId}/{fileName}` — Cropped product swatches (max 25 MB)
4. `optimized-web/{productId}/{fileName}` — Optimized web images (max 25 MB)
5. `thumbnails/{productId}/{fileName}` — Listing thumbnails (max 25 MB)
6. `exports/{exportId}/{fileName}` — Private export archives (`json/csv/zip`, max 50 MB, create-only)

## 5. Composite Indexes (`firestore.indexes.json`)

Composite indexes are defined for:
- `categories(isArchived ASC, sortOrder ASC)`
- `subcategories(categoryId ASC, sortOrder ASC)` and `(categoryId ASC, isArchived ASC, sortOrder ASC)`
- `products(status ASC, updatedAt DESC)`, `(categoryId ASC, updatedAt DESC)`, `(categoryId ASC, status ASC, updatedAt DESC)`, `(brandId ASC, updatedAt DESC)`, `(supplierId ASC, updatedAt DESC)`, `(catalogueId ASC, sourcePdfPageNumber ASC)`
- `productVariants(productId ASC, createdAt ASC)`
- `importJobs(status ASC, createdAt DESC)`
- `importItems(jobId ASC, pageNumber ASC)`
- `auditLogs(entityType ASC, createdAt DESC)`
