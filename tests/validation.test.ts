import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPaginationMeta,
  calculateNetMargin,
  canTransitionImportJobStatus,
  categoryInputSchema,
  normalizeSearchTags,
  privatePricingInputSchema,
  productInputSchema,
  SELLING_UNITS,
  slugify,
  supplierInputSchema,
  validateAndBuildStoragePath,
} from '../src/shared/validation';
import {
  buildBulkItemIdempotencyKey,
  chunkForControlledBatchWrites,
  deriveDeterministicProductId,
  evaluateBulkProductBatch,
  MAX_BULK_BATCH_ITEMS,
} from '../src/shared/bulkImportFoundation';

test('productInputSchema accepts minimal mandatory fields and preserves nulls for missing attributes', () => {
  const parsed = productInputSchema.parse({
    sku: 'WD99-WP-001',
    name: 'Venetian Linen Roll',
    categoryId: 'cat_wallpaper',
    sellingUnit: 'roll',
    status: 'draft',
  });

  assert.equal(parsed.sku, 'WD99-WP-001');
  assert.equal(parsed.sellingUnit, 'roll');
  assert.equal(parsed.colour, null);
  assert.equal(parsed.material, null);
  assert.equal(parsed.width, null);
  assert.equal(parsed.sellingPrice, null);
  assert.deepEqual(parsed.searchTags, []);
  assert.deepEqual(parsed.additionalImageRefs, []);
});

test('productInputSchema supports all required selling units', () => {
  for (const unit of SELLING_UNITS) {
    const parsed = productInputSchema.parse({
      sku: `WD99-${unit.toUpperCase()}`,
      name: `Test Product ${unit}`,
      categoryId: 'cat_wallpaper',
      sellingUnit: unit,
      status: 'reviewed',
    });
    assert.equal(parsed.sellingUnit, unit);
  }
});

test('productInputSchema strictly rejects confidential purchasePrice on public product document', () => {
  assert.throws(() => {
    productInputSchema.parse({
      sku: 'WD99-LEAK-01',
      name: 'Leaked Cost Item',
      categoryId: 'cat_wall_panels',
      sellingUnit: 'panel',
      status: 'published',
      purchasePrice: 450,
    });
  });
});

test('productInputSchema rejects Base64 data URLs and javascript: schemes in image references', () => {
  assert.throws(() => {
    productInputSchema.parse({
      sku: 'WD99-IMG-01',
      name: 'Base64 Attempt',
      categoryId: 'cat_wallpaper',
      sellingUnit: 'roll',
      status: 'draft',
      primaryImageRef: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA',
    });
  });

  assert.throws(() => {
    productInputSchema.parse({
      sku: 'WD99-IMG-02',
      name: 'XSS Scheme Attempt',
      categoryId: 'cat_wallpaper',
      sellingUnit: 'roll',
      status: 'draft',
      primaryImageRef: 'javascript:alert(1)',
    });
  });

  // Embedded newline and case-insensitive scheme bypasses must also be rejected
  for (const badRef of [
    'data:image/png;base64,\niVBORw0KGgo=',
    'DATA:image/png;base64,abc',
    'vbscript:msgbox(1)',
    'optimized-web/prd/main.webp\nInjected',
  ]) {
    assert.throws(() => {
      productInputSchema.parse({
        sku: 'WD99-IMG-NL',
        name: 'Newline Image Attempt',
        categoryId: 'cat_wallpaper',
        sellingUnit: 'roll',
        status: 'draft',
        primaryImageRef: badRef,
      });
    });
  }
});

test('privatePricingInputSchema validates isolated confidential pricing payload', () => {
  const pricing = privatePricingInputSchema.parse({
    supplierId: 'sup_123',
    purchasePrice: 820.5,
    currency: 'INR',
    supplierDiscountPercent: 12.5,
    confidentialNotes: '10+ roll wholesale slab',
  });

  assert.equal(pricing.purchasePrice, 820.5);
  assert.equal(pricing.currency, 'INR');
  assert.equal(pricing.supplierDiscountPercent, 12.5);
});

test('calculateNetMargin handles valid prices and missing values safely', () => {
  assert.deepEqual(calculateNetMargin(800, 1200), {
    marginAmount: 400,
    marginPercent: 33.33,
  });
  assert.deepEqual(calculateNetMargin(null, 1200), {
    marginAmount: null,
    marginPercent: null,
  });
  assert.deepEqual(calculateNetMargin(800, 0), {
    marginAmount: null,
    marginPercent: null,
  });
});

test('validateAndBuildStoragePath enforces private namespaces, MIME types, sizes, and blocks path traversal', () => {
  const pdfPlan = validateAndBuildStoragePath({
    namespace: 'raw-pdfs',
    entityId: 'sup_delhi_01',
    secondaryId: 'catlg_2026',
    fileName: 'atelier-vol4.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 12 * 1024 * 1024,
    uniqueSuffix: 'abc123',
  });
  assert.equal(pdfPlan.storagePath, 'raw-pdfs/sup_delhi_01/catlg_2026/abc123_atelier-vol4.pdf');
  assert.equal(pdfPlan.isImmutable, true);

  // Reject path traversal
  assert.throws(() => {
    validateAndBuildStoragePath({
      namespace: 'raw-pdfs',
      entityId: 'sup_1',
      fileName: '../../etc/passwd.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      uniqueSuffix: 'x1',
    });
  }, /Path traversal/);

  // Reject wrong MIME type for PDF namespace
  assert.throws(() => {
    validateAndBuildStoragePath({
      namespace: 'raw-pdfs',
      entityId: 'sup_1',
      fileName: 'script.js',
      mimeType: 'application/javascript',
      sizeBytes: 1024,
      uniqueSuffix: 'x2',
    });
  }, /Unsupported MIME type/);

  // Reject oversized image (> 25MB)
  assert.throws(() => {
    validateAndBuildStoragePath({
      namespace: 'optimized-web',
      entityId: 'prd_1',
      fileName: 'huge.webp',
      mimeType: 'image/webp',
      sizeBytes: 30 * 1024 * 1024,
      uniqueSuffix: 'x3',
    });
  }, /exceeds maximum/);
});

test('categoryInputSchema, supplierInputSchema, slugify, and normalizeSearchTags behave deterministically', () => {
  const cat = categoryInputSchema.parse({
    name: 'Windows and Frames',
    slug: slugify('Windows and Frames'),
    sortOrder: 9,
    defaultSellingUnit: 'piece',
    isArchived: false,
  });
  assert.equal(cat.slug, 'windows-and-frames');

  const sup = supplierInputSchema.parse({
    name: 'Kirti Interior Distributors',
    code: 'sup-del-09',
    email: 'orders@kirti-example.in',
    isArchived: false,
  });
  assert.equal(sup.code, 'SUP-DEL-09');

  const tags = normalizeSearchTags(' Ivory, FLUTED, ivory, walnut , , matte ');
  assert.deepEqual(tags, ['ivory', 'fluted', 'walnut', 'matte']);
});

test('pagination helper and import job state machine enforce boundaries', () => {
  assert.deepEqual(buildPaginationMeta(16, 15, 1), {
    hasNextPage: true,
    hasPrevPage: false,
    displayRange: '1–15',
  });
  assert.deepEqual(buildPaginationMeta(7, 15, 2), {
    hasNextPage: false,
    hasPrevPage: true,
    displayRange: '16–22',
  });

  assert.equal(canTransitionImportJobStatus('queued', 'uploading'), true);
  assert.equal(canTransitionImportJobStatus('processing', 'review_required'), true);
  assert.equal(canTransitionImportJobStatus('completed', 'processing'), false);
  assert.equal(canTransitionImportJobStatus('cancelled', 'queued'), false);
  assert.equal(canTransitionImportJobStatus('failed', 'queued'), true);
});

test('Phase 1B bulk import foundation handles controlled chunking, duplicate detection, idempotency, checkpoints, and partial-failure recovery', () => {
  // Chunking 550 items caps each chunk at MAX_BULK_BATCH_ITEMS (200) -> 3 chunks
  const chunks = chunkForControlledBatchWrites(Array.from({ length: 550 }, (_, i) => i));
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, MAX_BULK_BATCH_ITEMS);
  assert.equal(chunks[1].length, MAX_BULK_BATCH_ITEMS);
  assert.equal(chunks[2].length, 150);

  // Deterministic idempotency keys & Firestore-safe doc IDs
  const keyA = buildBulkItemIdempotencyKey({
    jobId: 'job_2026_01',
    catalogueId: 'catlg_spring',
    sourcePageNumber: 4,
    sourceItemIndex: 1,
    sku: 'wd99-wp-101',
  });
  const keyB = buildBulkItemIdempotencyKey({
    jobId: 'job_2026_01',
    catalogueId: 'catlg_spring',
    sourcePageNumber: 4,
    sourceItemIndex: 1,
    sku: 'WD99-WP-101',
  });
  assert.equal(keyA, keyB);
  assert.match(deriveDeterministicProductId('catlg_spring', 'WD99-WP-101'), /^[a-zA-Z0-9_-]{1,128}$/);

  const sha = 'a'.repeat(64);
  const result = evaluateBulkProductBatch({
    jobId: 'job_2026_01',
    catalogueId: 'catlg_spring',
    supplierId: 'sup_delhi',
    checkpointPage: 2,
    existingSkus: ['WD99-EXISTING'],
    existingImageHashes: ['b'.repeat(64)],
    items: [
      {
        sourcePageNumber: 3,
        sourceItemIndex: 0,
        imageSha256: sha,
        product: {
          sku: 'WD99-NEW-1',
          name: 'Valid Linen Roll',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
        },
        privatePricing: {
          purchasePrice: 1200,
          currency: 'INR',
        },
      },
      // Duplicate of existing catalogue SKU
      {
        sourcePageNumber: 3,
        sourceItemIndex: 1,
        product: {
          sku: 'wd99-existing',
          name: 'Existing Duplicate',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
        },
      },
      // Duplicate within same batch
      {
        sourcePageNumber: 4,
        sourceItemIndex: 0,
        product: {
          sku: 'WD99-NEW-1',
          name: 'In-Batch Duplicate',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
        },
      },
      // Duplicate image SHA-256 hash
      {
        sourcePageNumber: 4,
        sourceItemIndex: 1,
        imageSha256: 'b'.repeat(64),
        product: {
          sku: 'WD99-IMG-DUP',
          name: 'Duplicate Hash Item',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
        },
      },
      // Recoverable invalid item (leaked purchasePrice on public product) -> quarantined without aborting valid items
      {
        sourcePageNumber: 5,
        sourceItemIndex: 0,
        product: {
          sku: 'WD99-BAD-1',
          name: 'Bad Ghost Cost',
          categoryId: 'cat_wallpaper',
          sellingUnit: 'roll',
          status: 'draft',
          purchasePrice: 500,
        },
      },
    ],
  });

  assert.equal(result.accepted.length, 1);
  assert.equal(result.duplicates.length, 3);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].recoverable, true);
  assert.equal(result.checkpoint.nextCheckpointPage, 4);
  assert.equal(result.checkpoint.estimatedFirestoreBatchOps, 3);
  assert.equal(result.checkpoint.fitsSingleWriteBatch, true);
  assert.equal(result.checkpoint.partialRecoveryRequired, true);
});
