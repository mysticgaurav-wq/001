import { z } from 'zod';
import {
  ImportJobStatus,
  MeasurementUnit,
  ProductStatus,
  SellingUnit,
  StorageNamespace,
} from '../types/domain';

export const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const SLUG_REGEX = /^[a-z0-9-]{1,100}$/;
export const CODE_REGEX = /^[A-Z0-9_-]{1,50}$/;
export const SKU_REGEX = /^[A-Za-z0-9_.-]{1,64}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export const SELLING_UNITS: SellingUnit[] = ['roll', 'panel', 'sheet', 'piece', 'sqft', 'rft'];
export const MEASUREMENT_UNITS: MeasurementUnit[] = ['mm', 'cm', 'm', 'inch', 'ft'];
export const PRODUCT_STATUSES: ProductStatus[] = ['draft', 'reviewed', 'published', 'archived'];
export const IMPORT_JOB_STATUSES: ImportJobStatus[] = [
  'queued',
  'uploading',
  'uploaded',
  'processing',
  'paused',
  'review_required',
  'completed',
  'failed',
  'cancelled',
];

export const STORAGE_NAMESPACES: StorageNamespace[] = [
  'raw-pdfs',
  'extracted-images',
  'cropped-images',
  'optimized-web',
  'thumbnails',
  'exports',
];

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export const ALLOWED_PDF_MIME_TYPES = ['application/pdf'] as const;
export const ALLOWED_EXPORT_MIME_TYPES = [
  'application/json',
  'text/csv',
  'application/zip',
] as const;

export const MAX_PDF_BYTES = 150 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_EXPORT_BYTES = 50 * 1024 * 1024;

const optionalTrimmedString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null));

const optionalSingleLineString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .refine((val) => !/[\r\n]/.test(val), {
      message: 'Value must not contain line breaks',
    })
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null));

const optionalIdString = () =>
  z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || ID_REGEX.test(v), {
      message: 'Reference ID must be 1–128 alphanumeric, underscore, or hyphen characters',
    });

const optionalNumber = (minVal: number, maxVal: number) =>
  z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? n : Number.NaN;
    })
    .refine((v) => v === null || (!Number.isNaN(v) && v >= minVal && v <= maxVal), {
      message: `Must be a number between ${minVal} and ${maxVal}`,
    });

const optionalStrictNumber = (minVal: number, maxVal: number) =>
  z
    .number({ message: `Must be a number between ${minVal} and ${maxVal}` })
    .finite()
    .min(minVal)
    .max(maxVal)
    .nullish()
    .transform((v) => (v === undefined ? null : v));

const nonEmptySafeImageRefSchema = z
  .string()
  .trim()
  .min(1, 'Image reference cannot be empty')
  .max(500, 'Image reference cannot exceed 500 characters')
  .refine(
    (val) => !/[\r\n]/.test(val) && !/^\s*(data|javascript|vbscript):/i.test(val),
    {
      message:
        'Image references must not contain line breaks or data:/javascript:/vbscript: schemes',
    },
  );

const safeImageRefSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) =>
      val.length === 0 ||
      (!/[\r\n]/.test(val) && !/^\s*(data|javascript|vbscript):/i.test(val)),
    {
      message:
        'Image references must not contain line breaks or data:/javascript:/vbscript: schemes',
    },
  );

const safeSearchTagSchema = z
  .string()
  .trim()
  .min(1, 'Search tag cannot be empty')
  .max(40, 'Search tag cannot exceed 40 characters')
  .refine((val) => !/[\r\n]/.test(val), {
    message: 'Search tags must not contain line breaks',
  });

export const idParamSchema = z
  .string()
  .trim()
  .regex(ID_REGEX, 'Identifier must be 1–128 alphanumeric, underscore, or hyphen characters');

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency key cannot be empty')
  .max(128, 'Idempotency key cannot exceed 128 characters')
  .regex(ID_REGEX, 'Idempotency key must contain only letters, numbers, underscores, and hyphens');

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(100),
  nameHi: optionalTrimmedString(120),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required')
    .max(100)
    .regex(SLUG_REGEX, 'Slug must use lowercase letters, numbers, and hyphens only'),
  description: optionalTrimmedString(500),
  sortOrder: z.number().int().min(0).max(10000),
  defaultSellingUnit: z.enum(['roll', 'panel', 'sheet', 'piece', 'sqft', 'rft']),
  isArchived: z.boolean().default(false),
});

export const subcategoryInputSchema = z.object({
  categoryId: z.string().trim().regex(ID_REGEX, 'Valid parent category ID is required'),
  name: z.string().trim().min(1, 'Subcategory name is required').max(100),
  nameHi: optionalTrimmedString(120),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required')
    .max(100)
    .regex(SLUG_REGEX, 'Slug must use lowercase letters, numbers, and hyphens only'),
  description: optionalTrimmedString(500),
  sortOrder: z.number().int().min(0).max(10000),
  isArchived: z.boolean().default(false),
});

export const brandInputSchema = z.object({
  name: z.string().trim().min(1, 'Brand name is required').max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, 'Brand code is required')
    .max(40)
    .regex(CODE_REGEX, 'Brand code must be uppercase alphanumeric, underscores, or hyphens'),
  originCountry: optionalTrimmedString(80),
  website: optionalTrimmedString(300).refine(
    (val) => !val || val.startsWith('https://') || val.startsWith('http://'),
    { message: 'Website must begin with http:// or https://' },
  ),
  defaultSupplierId: optionalTrimmedString(128),
  description: optionalTrimmedString(500),
  isArchived: z.boolean().default(false),
});

export const supplierInputSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(140),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, 'Supplier code is required')
    .max(40)
    .regex(CODE_REGEX, 'Supplier code must be uppercase alphanumeric, underscores, or hyphens'),
  contactPerson: optionalTrimmedString(120),
  phone: optionalTrimmedString(32),
  email: optionalTrimmedString(254).refine(
    (val) => !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    { message: 'Enter a valid email address' },
  ),
  gstin: optionalTrimmedString(20).transform((v) => (v ? v.toUpperCase() : null)),
  city: optionalTrimmedString(100),
  state: optionalTrimmedString(100),
  paymentTerms: optionalTrimmedString(200),
  notes: optionalTrimmedString(1000),
  isArchived: z.boolean().default(false),
});

export const catalogueInputSchema = z.object({
  title: z.string().trim().min(1, 'Catalogue title is required').max(160),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, 'Catalogue code is required')
    .max(50)
    .regex(CODE_REGEX, 'Catalogue code must be uppercase alphanumeric, underscores, or hyphens'),
  supplierId: optionalTrimmedString(128),
  brandId: optionalTrimmedString(128),
  categoryId: optionalTrimmedString(128),
  editionYear: optionalNumber(1990, 2100),
  pageCount: optionalNumber(0, 5000),
  sourcePdfStoragePath: optionalTrimmedString(500),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
  notes: optionalTrimmedString(1000),
});

/**
 * Strict public/catalogue product schema.
 * Rejects confidential keys like `purchasePrice` via `.strict()`, enforces every numeric bound,
 * and validates EVERY element of `additionalImageRefs` and `searchTags`.
 */
export const productInputSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .min(1, 'SKU is required')
      .max(64)
      .regex(SKU_REGEX, 'SKU may contain letters, numbers, dots, underscores, and hyphens'),
    supplierProductCode: optionalSingleLineString(80),
    name: z
      .string()
      .trim()
      .min(1, 'Product name is required')
      .max(200)
      .refine((val) => !/[\r\n]/.test(val), { message: 'Product name must not contain line breaks' }),
    description: optionalTrimmedString(2000),
    categoryId: z.string().trim().regex(ID_REGEX, 'Category is required'),
    subcategoryId: optionalIdString(),
    brandId: optionalIdString(),
    supplierId: optionalIdString(),
    catalogueId: optionalIdString(),
    sourcePdfPageNumber: optionalStrictNumber(1, 5000),
    primaryImageRef: safeImageRefSchema
      .nullish()
      .transform((v) => (v && v.length > 0 ? v : null)),
    additionalImageRefs: z
      .array(nonEmptySafeImageRefSchema)
      .max(12, 'Maximum 12 additional image references per product')
      .default([]),
    colour: optionalSingleLineString(80),
    designPattern: optionalSingleLineString(120),
    material: optionalSingleLineString(120),
    width: optionalStrictNumber(0, 100000),
    height: optionalStrictNumber(0, 100000),
    length: optionalStrictNumber(0, 100000),
    thickness: optionalStrictNumber(0, 10000),
    coverageArea: optionalStrictNumber(0, 100000),
    measurementUnit: z
      .enum(['mm', 'cm', 'm', 'inch', 'ft'])
      .nullish()
      .transform((v) => v ?? null),
    sellingUnit: z.enum(['roll', 'panel', 'sheet', 'piece', 'sqft', 'rft']),
    sellingPrice: optionalStrictNumber(0, 100000000),
    mrp: optionalStrictNumber(0, 100000000),
    gstRate: optionalStrictNumber(0, 28),
    stockQuantity: optionalStrictNumber(0, 10000000),
    minOrderQuantity: optionalStrictNumber(1, 1000000),
    searchTags: z
      .array(safeSearchTagSchema)
      .max(20, 'Maximum 20 search tags per product')
      .default([]),
    status: z.enum(['draft', 'reviewed', 'published', 'archived']).default('draft'),
  })
  .strict();

export const privatePricingInputSchema = z
  .object({
    supplierId: optionalIdString(),
    purchasePrice: optionalStrictNumber(0, 100000000),
    currency: z.enum(['INR', 'USD', 'EUR']).default('INR'),
    supplierDiscountPercent: optionalStrictNumber(0, 100),
    confidentialNotes: optionalTrimmedString(1000),
  })
  .strict();

export const productCreateRequestSchema = z
  .object({
    product: productInputSchema,
    privatePricing: privatePricingInputSchema.nullish(),
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .strict();

export const productUpdateRequestSchema = z
  .object({
    product: productInputSchema,
    privatePricing: privatePricingInputSchema.nullish(),
  })
  .strict();

export const productStatusUpdateSchema = z
  .object({
    status: z.enum(['draft', 'reviewed', 'published', 'archived']),
    reason: optionalSingleLineString(240),
  })
  .strict();

export const productVariantInputSchema = z
  .object({
    productId: z.string().trim().regex(ID_REGEX, 'Valid parent product ID required'),
    variantSku: z.string().trim().min(1).max(64).regex(SKU_REGEX, 'Invalid variant SKU'),
    label: z
      .string()
      .trim()
      .min(1, 'Variant label is required')
      .max(120)
      .refine((val) => !/[\r\n]/.test(val), { message: 'Variant label must not contain line breaks' }),
    colour: optionalSingleLineString(80),
    finish: optionalSingleLineString(80),
    imageRef: safeImageRefSchema
      .nullish()
      .transform((v) => (v && v.length > 0 ? v : null)),
    sellingPrice: optionalStrictNumber(0, 100000000),
    mrp: optionalStrictNumber(0, 100000000),
    stockQuantity: optionalStrictNumber(0, 10000000),
    status: z.enum(['draft', 'reviewed', 'published', 'archived']).default('draft'),
  })
  .strict();

export const productVariantCreateRequestSchema = productVariantInputSchema
  .omit({ productId: true })
  .extend({
    productId: z.string().trim().regex(ID_REGEX, 'Valid parent product ID required').optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .strict();

export const appSettingsInputSchema = z.object({
  defaultLocale: z.enum(['en', 'hi']),
  defaultPageSize: z.number().int().min(5).max(100),
  maxPdfSizeMb: z.number().int().min(1).max(500),
  maxImageSizeMb: z.number().int().min(1).max(50),
  dailyAiExtractionQuota: z.number().int().min(0).max(100000),
  dailyReadAlertThreshold: z.number().int().min(100).max(10000000),
  enableDuplicateHashCheck: z.boolean(),
});

export const uploadPlanRequestSchema = z.object({
  namespace: z.enum([
    'raw-pdfs',
    'extracted-images',
    'cropped-images',
    'optimized-web',
    'thumbnails',
    'exports',
  ]),
  entityId: z.string().trim().regex(ID_REGEX, 'Valid entity ID is required'),
  secondaryId: z.string().trim().regex(ID_REGEX).optional(),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().positive(),
});

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

export function normalizeSearchTags(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(',');
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of list) {
    const clean = item.trim().toLowerCase().slice(0, 40);
    if (clean.length > 0 && !seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
      if (normalized.length >= 20) break;
    }
  }
  return normalized;
}

export function calculateNetMargin(
  purchasePrice: number | null | undefined,
  sellingPrice: number | null | undefined,
): { marginAmount: number | null; marginPercent: number | null } {
  if (
    purchasePrice === null ||
    purchasePrice === undefined ||
    sellingPrice === null ||
    sellingPrice === undefined ||
    sellingPrice <= 0
  ) {
    return { marginAmount: null, marginPercent: null };
  }
  const marginAmount = Number((sellingPrice - purchasePrice).toFixed(2));
  const marginPercent = Number(((marginAmount / sellingPrice) * 100).toFixed(2));
  return { marginAmount, marginPercent };
}

export function sanitizeStorageSegment(segment: string): string {
  const cleaned = segment
    .replace(/\.\./g, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid storage path segment');
  }
  return cleaned;
}

export interface UploadPlanResult {
  storagePath: string;
  namespace: StorageNamespace;
  isImmutable: boolean;
  maxAllowedBytes: number;
}

export function validateAndBuildStoragePath(input: {
  namespace: StorageNamespace;
  entityId: string;
  secondaryId?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uniqueSuffix: string;
}): UploadPlanResult {
  const parsed = uploadPlanRequestSchema.parse(input);

  if (parsed.fileName.includes('..') || parsed.fileName.includes('/') || parsed.fileName.includes('\\')) {
    throw new Error('Path traversal sequences are forbidden in file names');
  }

  let maxAllowedBytes = MAX_IMAGE_BYTES;
  let allowedMimes: readonly string[] = ALLOWED_IMAGE_MIME_TYPES;
  let isImmutable = false;

  if (parsed.namespace === 'raw-pdfs') {
    maxAllowedBytes = MAX_PDF_BYTES;
    allowedMimes = ALLOWED_PDF_MIME_TYPES;
    isImmutable = true;
  } else if (parsed.namespace === 'extracted-images') {
    maxAllowedBytes = MAX_IMAGE_BYTES;
    allowedMimes = ALLOWED_IMAGE_MIME_TYPES;
    isImmutable = true;
  } else if (parsed.namespace === 'exports') {
    maxAllowedBytes = MAX_EXPORT_BYTES;
    allowedMimes = ALLOWED_EXPORT_MIME_TYPES;
    isImmutable = true;
  }

  if (!allowedMimes.includes(parsed.mimeType)) {
    throw new Error(`Unsupported MIME type "${parsed.mimeType}" for namespace "${parsed.namespace}"`);
  }
  if (parsed.sizeBytes > maxAllowedBytes) {
    throw new Error(
      `File size ${parsed.sizeBytes} bytes exceeds maximum allowed ${maxAllowedBytes} bytes for "${parsed.namespace}"`,
    );
  }

  const safeEntity = sanitizeStorageSegment(parsed.entityId);
  const safeFile = sanitizeStorageSegment(parsed.fileName);
  const safeSuffix = sanitizeStorageSegment(input.uniqueSuffix);

  if (parsed.namespace === 'raw-pdfs') {
    const safeCatalogue = sanitizeStorageSegment(parsed.secondaryId || 'general');
    return {
      storagePath: `raw-pdfs/${safeEntity}/${safeCatalogue}/${safeSuffix}_${safeFile}`,
      namespace: parsed.namespace,
      isImmutable,
      maxAllowedBytes,
    };
  }

  return {
    storagePath: `${parsed.namespace}/${safeEntity}/${safeSuffix}_${safeFile}`,
    namespace: parsed.namespace,
    isImmutable,
    maxAllowedBytes,
  };
}

const VALID_IMPORT_TRANSITIONS: Record<ImportJobStatus, ImportJobStatus[]> = {
  queued: ['uploading', 'processing', 'cancelled', 'failed'],
  uploading: ['uploaded', 'paused', 'failed', 'cancelled'],
  uploaded: ['processing', 'paused', 'cancelled', 'failed'],
  processing: ['paused', 'review_required', 'completed', 'failed', 'cancelled'],
  paused: ['uploading', 'processing', 'cancelled'],
  review_required: ['completed', 'cancelled', 'failed'],
  completed: [],
  failed: ['queued'],
  cancelled: [],
};

export function canTransitionImportJobStatus(
  from: ImportJobStatus,
  to: ImportJobStatus,
): boolean {
  return VALID_IMPORT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function buildPaginationMeta(
  itemsCount: number,
  pageSize: number,
  currentPage: number,
): {
  hasNextPage: boolean;
  hasPrevPage: boolean;
  displayRange: string;
} {
  const hasNextPage = itemsCount > pageSize;
  const visibleCount = hasNextPage ? pageSize : itemsCount;
  const hasPrevPage = currentPage > 1;
  if (visibleCount === 0) {
    return { hasNextPage: false, hasPrevPage, displayRange: '0 items' };
  }
  const start = (currentPage - 1) * pageSize + 1;
  const end = start + visibleCount - 1;
  return {
    hasNextPage,
    hasPrevPage,
    displayRange: `${start}–${end}`,
  };
}
