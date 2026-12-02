# Walldecor99 Catalogue Studio — Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Zero-Trust Default Deny**: Every unmapped Firestore path and Cloud Storage prefix is denied by default (`allow read, write: if false`).
2. **No Self-Assigned Admin Privileges & Zero Hardcoded Emails**: A newly authenticated user registering their own `/users/{uid}` document can ONLY create `role: "viewer"` and `status: "pending"`. Administrator privileges are granted exclusively via active UID documents in `/admins/{uid}` provisioned through the explicit trusted server-side bootstrap CLI (`scripts/bootstrap-admin.ts`) or an existing active `super_admin`.
3. **Email Verification Mandatory**: Every privileged read/write requires `request.auth != null && request.auth.token.email_verified == true` AND an active `/admins/$(request.auth.uid)` record. Unverified tokens are denied even if the UID exists in `/admins`.
4. **Confidential Pricing & Supplier Isolation**: Purchase prices (`purchasePrice`), supplier discounts, and confidential supplier records live strictly in `/products/{productId}/privatePricing/{pricingId}` and `/suppliers/{supplierId}`. Canonical `/products/{productId}` documents MUST NOT contain `purchasePrice`.
5. **Immutable Audit Trail**: `/auditLogs/{logId}` documents are append-only (`create` allowed for verified admins with `actorUid == request.auth.uid`; `update` and `delete` permanently forbidden).
6. **Temporal & Structural Integrity**: All `createdAt` timestamps must equal `request.time` on creation and remain immutable on update. All `updatedAt` timestamps must equal `request.time`. Every string and list enforces strict `.size()` caps to prevent resource poisoning and Denial-of-Wallet attacks.
7. **No Base64 Blobs in Firestore**: Image references (`primaryImageRef`, `additionalImageRefs`) must be bounded storage path strings (`<= 500` chars) and must never carry inline `data:` URLs.
8. **Relational Consistency**: Subcategories require a valid existing parent `categoryId`; `privatePricing` requires an existing parent `productId`; `productVariants` require an existing parent `productId`; `importItems` require an existing parent `jobId`.
9. **Terminal State Protection**: `importJobs` reaching terminal statuses (`completed`, `failed`, `cancelled`) cannot transition back unless explicitly overridden by a verified admin action.

---

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Collection | Malicious Payload / Operation | Expected Result |
|---|---|---|---|---|
| 1 | **Privilege Escalation (Self-Admin)** | `/users/{uid}` (create) | `{ uid, email, role: "super_admin", status: "active", ... }` by non-admin user | `PERMISSION_DENIED` |
| 2 | **Role Tampering on Update** | `/users/{uid}` (update) | Owner updates own profile adding `role: "catalogue_admin"` | `PERMISSION_DENIED` |
| 3 | **Unverified Token / Email Bypass Attempt** | `/products/{id}` (create) | Auth token has `email_verified: false` OR verified email with no active `/admins/{uid}` document | `PERMISSION_DENIED` |
| 4 | **Shadow / Ghost Field Injection** | `/products/{id}` (create) | Valid product payload + ghost key `purchasePrice: 500` or `isApprovedBySystem: true` | `PERMISSION_DENIED` |
| 5 | **Identity Spoofing (`createdBy`)** | `/categories/{id}` (create) | Admin sends `createdBy: "different-uid-999"` instead of `request.auth.uid` | `PERMISSION_DENIED` |
| 6 | **Resource Poisoning (Oversized ID)** | `/products/{1500-char-id}` (create) | Document ID length > 128 or contains path-traversal chars `../` | `PERMISSION_DENIED` |
| 7 | **Unbounded Array / Tag Bomb** | `/products/{id}` (create) | `searchTags` array with 25 items (> 20 limit) or `additionalImageRefs` with 20 items (> 12 limit) | `PERMISSION_DENIED` |
| 8 | **Base64 Image Blob in Firestore** | `/products/{id}` (create) | `primaryImageRef: "data:image/png;base64,iVBORw0..."` | `PERMISSION_DENIED` |
| 9 | **Immutable Field Tampering** | `/products/{id}` (update) | Changing `createdAt`, `createdBy`, or `id` on an existing product | `PERMISSION_DENIED` |
| 10 | **Audit Log Deletion / Tampering** | `/auditLogs/{logId}` (update/delete) | Even a verified super admin attempts to edit or delete an audit log | `PERMISSION_DENIED` |
| 11 | **Orphaned Subcategory Creation** | `/subcategories/{id}` (create) | `categoryId: "non-existent-category"` when parent category doc does not exist | `PERMISSION_DENIED` |
| 12 | **PII Blanket Read (Non-Owner)** | `/users/{otherUid}` (get) or `/suppliers/{id}` (get) | Signed-in `viewer` attempts to read another user's profile or any supplier record | `PERMISSION_DENIED` |
