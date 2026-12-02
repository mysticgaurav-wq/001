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
