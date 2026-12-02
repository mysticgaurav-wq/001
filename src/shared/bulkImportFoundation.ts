import { z } from 'zod';
import {
  ID_REGEX,
  privatePricingInputSchema,
  productInputSchema,
} from './validation';

/**
 * Walldecor99 — Phase 1B Bulk PDF Import Architecture Foundation
 *
 * Pure, deterministic batch-validation, duplicate-detection, idempotency,
 * checkpointing, and partial-failure recovery primitives designed for future
 * Cloud Run Python PDF workers importing thousands of products safely.
 *
 * NOTE: Does NOT execute PDF parsing or perform Firestore writes in Phase 1A.
 */

/**
 * Each imported product writes up to 2 Firestore documents (product + privatePricing)
 * plus 1 checkpoint update per chunk. Capping chunks at 200 items guarantees
 * <= 401 operations per Firestore writeBatch (safely below Firestore's 500-op ceiling).
 */
export const MAX_BULK_BATCH_ITEMS = 200;
export const MAX_FIRESTORE_BATCH_OPS = 500;

export const bulkImportItemSchema = z
  .object({
    sourcePageNumber: z.number().int().min(1).max(5000),
    sourceItemIndex: z.number().int().min(0).max(500),
    imageSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, 'imageSha256 must be a 64-character hex SHA-256 digest')
      .nullish()
      .transform((v) => (v ? v.toLowerCase() : null)),
    product: productInputSchema,
    privatePricing: privatePricingInputSchema.nullish().transform((v) => v ?? null),
  })
  .strict();

export const bulkProductBatchRequestSchema = z
  .object({
    jobId: z.string().trim().regex(ID_REGEX, 'Valid import jobId is required'),
    catalogueId: z.string().trim().regex(ID_REGEX, 'Valid catalogueId is required'),
    supplierId: z.string().trim().regex(ID_REGEX, 'Valid supplierId is required').optional(),
    checkpointPage: z.number().int().min(0).max(5000).default(0),
    existingSkus: z.array(z.string().trim().min(1).max(64)).max(5000).default([]),
    existingImageHashes: z.array(z.string().trim().min(1).max(128)).max(5000).default([]),
    items: z
      .array(z.unknown())
      .min(1, 'Batch must contain at least 1 item')
      .max(MAX_BULK_BATCH_ITEMS, `Maximum ${MAX_BULK_BATCH_ITEMS} items per controlled batch`),
  })
  .strict();

export type ValidatedBulkImportItem = z.infer<typeof bulkImportItemSchema>;

export interface BulkAcceptedItem {
  index: number;
  idempotencyKey: string;
  deterministicDocId: string;
  duplicateFingerprint: string;
  sourcePageNumber: number;
  sourceItemIndex: number;
  product: ValidatedBulkImportItem['product'];
  privatePricing: ValidatedBulkImportItem['privatePricing'];
}

export interface BulkDuplicateItem {
  index: number;
  reason: 'duplicate_sku_in_catalogue' | 'duplicate_sku_in_batch' | 'duplicate_image_hash';
  sku: string | null;
  imageSha256: string | null;
  idempotencyKey: string;
}

export interface BulkFailedItem {
  index: number;
  recoverable: boolean;
  issues: Array<{ path: string; message: string }>;
}

export interface BulkCheckpointSummary {
  jobId: string;
  previousCheckpointPage: number;
  nextCheckpointPage: number;
  totalReceived: number;
  acceptedCount: number;
  duplicateCount: number;
  failedCount: number;
  estimatedFirestoreBatchOps: number;
  fitsSingleWriteBatch: boolean;
  partialRecoveryRequired: boolean;
}

export interface BulkBatchEvaluationResult {
  accepted: BulkAcceptedItem[];
  duplicates: BulkDuplicateItem[];
  failed: BulkFailedItem[];
  checkpoint: BulkCheckpointSummary;
}

/**
 * Deterministic idempotency key for a single extracted catalogue item.
 * Retrying the same job/page/slot or SKU produces the identical key so retries never duplicate rows.
 */
export function buildBulkItemIdempotencyKey(params: {
  jobId: string;
  catalogueId: string;
  sourcePageNumber: number;
  sourceItemIndex: number;
  sku: string;
}): string {
  const safeSku = params.sku.trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '_');
  return `${params.jobId}:${params.catalogueId}:p${params.sourcePageNumber}:i${params.sourceItemIndex}:${safeSku}`.slice(
    0,
    128,
  );
}

/**
 * Deterministic Firestore-safe document ID derived from catalogue + normalized SKU.
 * Strictly matches `^[a-zA-Z0-9_-]{1,128}$` enforced by `isValidId()` in `firestore.rules`.
 */
export function deriveDeterministicProductId(catalogueId: string, sku: string): string {
  const catPart = catalogueId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'cat';
  const skuPart = sku
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `prd_${catPart}_${skuPart}`.slice(0, 128);
}

/**
 * Splits large arrays of thousands of products into controlled chunks safely below
 * Firestore's 500-operation `writeBatch` ceiling.
 */
export function chunkForControlledBatchWrites<T>(
  items: readonly T[],
  chunkSize: number = MAX_BULK_BATCH_ITEMS,
): T[][] {
  const safeSize = Math.max(1, Math.min(chunkSize, MAX_BULK_BATCH_ITEMS));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Evaluates a controlled batch of candidate product imports with:
 * - Full Zod schema validation per item (partial-failure isolation: bad items do not abort valid ones)
 * - Duplicate detection (existing SKUs, within-batch duplicate SKUs, duplicate image SHA-256 hashes)
 * - Deterministic idempotency keys & document IDs
 * - Checkpoint advancement & Firestore writeBatch operation budgeting
 */
export function evaluateBulkProductBatch(rawRequest: unknown): BulkBatchEvaluationResult {
  const req = bulkProductBatchRequestSchema.parse(rawRequest);

  const knownSkus = new Set(req.existingSkus.map((s) => s.trim().toUpperCase()));
  const batchSkus = new Set<string>();
  const knownHashes = new Set(req.existingImageHashes.map((h) => h.trim().toLowerCase()));

  const accepted: BulkAcceptedItem[] = [];
  const duplicates: BulkDuplicateItem[] = [];
  const failed: BulkFailedItem[] = [];

  let highestValidatedPage = req.checkpointPage;

  req.items.forEach((rawItem, index) => {
    const parsed = bulkImportItemSchema.safeParse(rawItem);
    if (!parsed.success) {
      failed.push({
        index,
        recoverable: true,
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    const item = parsed.data;
    const normalizedSku = item.product.sku.trim().toUpperCase();
    const idempotencyKey = buildBulkItemIdempotencyKey({
      jobId: req.jobId,
      catalogueId: req.catalogueId,
      sourcePageNumber: item.sourcePageNumber,
      sourceItemIndex: item.sourceItemIndex,
      sku: normalizedSku,
    });

    if (knownSkus.has(normalizedSku)) {
      duplicates.push({
        index,
        reason: 'duplicate_sku_in_catalogue',
        sku: normalizedSku,
        imageSha256: item.imageSha256,
        idempotencyKey,
      });
      highestValidatedPage = Math.max(highestValidatedPage, item.sourcePageNumber);
      return;
    }

    if (batchSkus.has(normalizedSku)) {
      duplicates.push({
        index,
        reason: 'duplicate_sku_in_batch',
        sku: normalizedSku,
        imageSha256: item.imageSha256,
        idempotencyKey,
      });
      highestValidatedPage = Math.max(highestValidatedPage, item.sourcePageNumber);
      return;
    }

    if (item.imageSha256 && knownHashes.has(item.imageSha256)) {
      duplicates.push({
        index,
        reason: 'duplicate_image_hash',
        sku: normalizedSku,
        imageSha256: item.imageSha256,
        idempotencyKey,
      });
      highestValidatedPage = Math.max(highestValidatedPage, item.sourcePageNumber);
      return;
    }

    batchSkus.add(normalizedSku);
    if (item.imageSha256) {
      knownHashes.add(item.imageSha256);
    }

    const duplicateFingerprint = `${req.supplierId ?? item.product.supplierId ?? 'any'}:${normalizedSku}:${item.imageSha256 ?? 'nohash'}`;

    accepted.push({
      index,
      idempotencyKey,
      deterministicDocId: deriveDeterministicProductId(req.catalogueId, normalizedSku),
      duplicateFingerprint,
      sourcePageNumber: item.sourcePageNumber,
      sourceItemIndex: item.sourceItemIndex,
      product: item.product,
      privatePricing: item.privatePricing,
    });
    highestValidatedPage = Math.max(highestValidatedPage, item.sourcePageNumber);
  });

  // 1 op per product + 1 op per paired privatePricing + 1 op for job checkpoint doc
  const estimatedFirestoreBatchOps =
    accepted.reduce((sum, item) => sum + (item.privatePricing ? 2 : 1), 0) +
    (accepted.length > 0 ? 1 : 0);

  return {
    accepted,
    duplicates,
    failed,
    checkpoint: {
      jobId: req.jobId,
      previousCheckpointPage: req.checkpointPage,
      nextCheckpointPage: highestValidatedPage,
      totalReceived: req.items.length,
      acceptedCount: accepted.length,
      duplicateCount: duplicates.length,
      failedCount: failed.length,
      estimatedFirestoreBatchOps,
      fitsSingleWriteBatch: estimatedFirestoreBatchOps <= MAX_FIRESTORE_BATCH_OPS,
      partialRecoveryRequired: failed.length > 0,
    },
  };
}
