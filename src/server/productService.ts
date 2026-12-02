import crypto from 'crypto';
import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import {
  calculateNetMargin,
  idempotencyKeySchema,
  idParamSchema,
  productCreateRequestSchema,
  productStatusUpdateSchema,
  productUpdateRequestSchema,
  productVariantCreateRequestSchema,
} from '../shared/validation';
import { SCHEMA_VERSION } from '../types/domain';
import type { AuthenticatedContext } from './authMiddleware';

export class ProductServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ProductServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function generateServerId(prefix: string): string {
  const randomHex = crypto.randomBytes(8).toString('hex');
  return `${prefix}_${Date.now().toString(36)}_${randomHex}`;
}

function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeForHash((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function computePayloadHash(payload: unknown): string {
  const json = JSON.stringify(canonicalizeForHash(payload));
  return crypto.createHash('sha256').update(json).digest('hex');
}

function resolveIdempotencyKey(
  headerValue: string | string[] | undefined,
  bodyValue: string | undefined,
): string | null {
  const rawHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const trimmedHeader = rawHeader?.trim() || undefined;
  const trimmedBody = bodyValue?.trim() || undefined;

  if (trimmedHeader && trimmedBody && trimmedHeader !== trimmedBody) {
    throw new ProductServiceError(
      400,
      'idempotency_key_mismatch',
      'Idempotency-Key header does not match idempotencyKey in request body.',
    );
  }

  const chosen = trimmedHeader ?? trimmedBody;
  if (!chosen) return null;
  return idempotencyKeySchema.parse(chosen);
}

interface RelatedRefInput {
  categoryId: string;
  subcategoryId: string | null;
  brandId: string | null;
  supplierId: string | null;
  catalogueId: string | null;
  privatePricingSupplierId: string | null;
}

/**
 * Reads and validates all referenced master-data documents inside a Firestore transaction.
 * Must be called BEFORE any transaction write operations.
 */
async function readAndVerifyRelatedReferences(
  tx: Transaction,
  db: Firestore,
  refs: RelatedRefInput,
): Promise<void> {
  const categoryRef = db.collection('categories').doc(refs.categoryId);
  const subcategoryRef = refs.subcategoryId
    ? db.collection('subcategories').doc(refs.subcategoryId)
    : null;
  const brandRef = refs.brandId ? db.collection('brands').doc(refs.brandId) : null;
  const supplierRef = refs.supplierId ? db.collection('suppliers').doc(refs.supplierId) : null;
  const pricingSupplierRef =
    refs.privatePricingSupplierId && refs.privatePricingSupplierId !== refs.supplierId
      ? db.collection('suppliers').doc(refs.privatePricingSupplierId)
      : null;
  const catalogueRef = refs.catalogueId ? db.collection('catalogues').doc(refs.catalogueId) : null;

  const [
    categorySnap,
    subcategorySnap,
    brandSnap,
    supplierSnap,
    pricingSupplierSnap,
    catalogueSnap,
  ] = await Promise.all([
    tx.get(categoryRef),
    subcategoryRef ? tx.get(subcategoryRef) : Promise.resolve(null),
    brandRef ? tx.get(brandRef) : Promise.resolve(null),
    supplierRef ? tx.get(supplierRef) : Promise.resolve(null),
    pricingSupplierRef ? tx.get(pricingSupplierRef) : Promise.resolve(null),
    catalogueRef ? tx.get(catalogueRef) : Promise.resolve(null),
  ]);

  if (!categorySnap.exists) {
    throw new ProductServiceError(
      400,
      'invalid_reference',
      `Referenced category "${refs.categoryId}" does not exist.`,
      { field: 'product.categoryId', value: refs.categoryId },
    );
  }

  if (subcategorySnap) {
    if (!subcategorySnap.exists) {
      throw new ProductServiceError(
        400,
        'invalid_reference',
        `Referenced subcategory "${refs.subcategoryId}" does not exist.`,
        { field: 'product.subcategoryId', value: refs.subcategoryId },
      );
    }
    const subData = subcategorySnap.data() as { categoryId?: string } | undefined;
    if (subData?.categoryId && subData.categoryId !== refs.categoryId) {
      throw new ProductServiceError(
        400,
        'invalid_reference',
        `Subcategory "${refs.subcategoryId}" does not belong to category "${refs.categoryId}".`,
        { field: 'product.subcategoryId', expectedCategoryId: refs.categoryId },
      );
    }
  }

  if (brandSnap && !brandSnap.exists) {
    throw new ProductServiceError(
      400,
      'invalid_reference',
      `Referenced brand "${refs.brandId}" does not exist.`,
      { field: 'product.brandId', value: refs.brandId },
    );
  }

  if (supplierSnap && !supplierSnap.exists) {
    throw new ProductServiceError(
      400,
      'invalid_reference',
      `Referenced supplier "${refs.supplierId}" does not exist.`,
      { field: 'product.supplierId', value: refs.supplierId },
    );
  }

  if (pricingSupplierSnap && !pricingSupplierSnap.exists) {
    throw new ProductServiceError(
      400,
      'invalid_reference',
      `Referenced private pricing supplier "${refs.privatePricingSupplierId}" does not exist.`,
      { field: 'privatePricing.supplierId', value: refs.privatePricingSupplierId },
    );
  }

  if (catalogueSnap && !catalogueSnap.exists) {
    throw new ProductServiceError(
      400,
      'invalid_reference',
      `Referenced catalogue "${refs.catalogueId}" does not exist.`,
      { field: 'product.catalogueId', value: refs.catalogueId },
    );
  }
}

export interface CreateProductResult {
  productId: string;
  auditLogId: string | null;
  idempotentReplay: boolean;
  schemaVersion: number;
  computed: { marginAmount: number | null; marginPercent: number | null };
}

export async function createProductWithPricing(
  db: Firestore,
  actor: AuthenticatedContext,
  rawBody: unknown,
  headerIdempotencyKey?: string | string[],
): Promise<CreateProductResult> {
  const parsed = productCreateRequestSchema.parse(rawBody);
  const idempotencyKey = resolveIdempotencyKey(headerIdempotencyKey, parsed.idempotencyKey);
  const product = parsed.product;
  const pricing = parsed.privatePricing ?? {
    supplierId: product.supplierId ?? null,
    purchasePrice: null,
    currency: 'INR' as const,
    supplierDiscountPercent: null,
    confidentialNotes: null,
  };
  const resolvedPricingSupplierId = pricing.supplierId ?? product.supplierId ?? null;
  const computed = calculateNetMargin(pricing.purchasePrice, product.sellingPrice);
  const requestHash = computePayloadHash({
    product,
    privatePricing: {
      ...pricing,
      supplierId: resolvedPricingSupplierId,
    },
  });

  return db.runTransaction(async (tx) => {
    const idempotencyRef = idempotencyKey
      ? db.collection('idempotencyKeys').doc(`product_create_${idempotencyKey}`)
      : null;

    // 1. Check idempotency key first (read before any write)
    if (idempotencyRef) {
      const idemSnap = await tx.get(idempotencyRef);
      if (idemSnap.exists) {
        const existingIdem = idemSnap.data() as {
          requestHash?: string;
          resourceId?: string;
          auditLogId?: string;
        };
        if (existingIdem.requestHash !== requestHash) {
          throw new ProductServiceError(
            409,
            'idempotency_conflict',
            'The supplied Idempotency-Key was already used with a different product payload.',
          );
        }
        return {
          productId: String(existingIdem.resourceId),
          auditLogId: existingIdem.auditLogId ?? null,
          idempotentReplay: true,
          schemaVersion: SCHEMA_VERSION,
          computed,
        };
      }
    }

    // 2. Verify referenced entities and SKU uniqueness (all reads before writes)
    const skuQuery = db.collection('products').where('sku', '==', product.sku).limit(1);
    const [, dupSkuSnap] = await Promise.all([
      readAndVerifyRelatedReferences(tx, db, {
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId,
        brandId: product.brandId,
        supplierId: product.supplierId,
        catalogueId: product.catalogueId,
        privatePricingSupplierId: resolvedPricingSupplierId,
      }),
      tx.get(skuQuery),
    ]);

    if (!dupSkuSnap.empty) {
      throw new ProductServiceError(
        409,
        'duplicate_sku',
        `A product with SKU "${product.sku}" already exists.`,
        { existingProductId: dupSkuSnap.docs[0].id },
      );
    }

    // 3. Atomic writes: canonical product + isolated privatePricing + append-only auditLog + idempotencyKey
    const productId = generateServerId('prd');
    const logId = generateServerId('log');
    const now = FieldValue.serverTimestamp();

    const productRef = db.collection('products').doc(productId);
    const pricingRef = productRef.collection('privatePricing').doc('pricing');
    const auditRef = db.collection('auditLogs').doc(logId);

    tx.set(productRef, {
      id: productId,
      sku: product.sku,
      supplierProductCode: product.supplierProductCode,
      name: product.name,
      description: product.description,
      categoryId: product.categoryId,
      subcategoryId: product.subcategoryId,
      brandId: product.brandId,
      supplierId: product.supplierId,
      catalogueId: product.catalogueId,
      sourcePdfPageNumber: product.sourcePdfPageNumber,
      primaryImageRef: product.primaryImageRef,
      additionalImageRefs: product.additionalImageRefs,
      colour: product.colour,
      designPattern: product.designPattern,
      material: product.material,
      width: product.width,
      height: product.height,
      length: product.length,
      thickness: product.thickness,
      coverageArea: product.coverageArea,
      measurementUnit: product.measurementUnit,
      sellingUnit: product.sellingUnit,
      sellingPrice: product.sellingPrice,
      mrp: product.mrp,
      gstRate: product.gstRate,
      stockQuantity: product.stockQuantity,
      minOrderQuantity: product.minOrderQuantity,
      variantCount: 0,
      searchTags: product.searchTags,
      status: product.status,
      createdBy: actor.uid,
      createdAt: now,
      updatedAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    tx.set(pricingRef, {
      productId,
      supplierId: resolvedPricingSupplierId,
      purchasePrice: pricing.purchasePrice,
      currency: pricing.currency,
      supplierDiscountPercent: pricing.supplierDiscountPercent,
      confidentialNotes: pricing.confidentialNotes,
      updatedBy: actor.uid,
      createdAt: now,
      updatedAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    tx.set(auditRef, {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email || actor.uid,
      action: 'product.create',
      entityType: 'product',
      entityId: productId,
      summary: `Created product ${product.sku} — ${product.name} (${product.status})`.slice(0, 400),
      createdAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    if (idempotencyRef && idempotencyKey) {
      tx.set(idempotencyRef, {
        key: idempotencyKey,
        operation: 'product.create',
        resourceId: productId,
        auditLogId: logId,
        requestHash,
        actorUid: actor.uid,
        createdAt: now,
        schemaVersion: SCHEMA_VERSION,
      });
    }

    return {
      productId,
      auditLogId: logId,
      idempotentReplay: false,
      schemaVersion: SCHEMA_VERSION,
      computed,
    };
  });
}

export interface UpdateProductResult {
  productId: string;
  auditLogId: string;
  schemaVersion: number;
  computed: { marginAmount: number | null; marginPercent: number | null };
}

export async function updateProductWithPricing(
  db: Firestore,
  actor: AuthenticatedContext,
  rawProductId: string,
  rawBody: unknown,
): Promise<UpdateProductResult> {
  const productId = idParamSchema.parse(rawProductId);
  const parsed = productUpdateRequestSchema.parse(rawBody);
  const product = parsed.product;
  const pricing = parsed.privatePricing ?? null;
  const resolvedPricingSupplierId = pricing ? pricing.supplierId ?? product.supplierId ?? null : null;

  return db.runTransaction(async (tx) => {
    const productRef = db.collection('products').doc(productId);
    const pricingRef = productRef.collection('privatePricing').doc('pricing');

    const [existingProductSnap, existingPricingSnap] = await Promise.all([
      tx.get(productRef),
      tx.get(pricingRef),
    ]);

    if (!existingProductSnap.exists) {
      throw new ProductServiceError(
        404,
        'not_found',
        `Product "${productId}" does not exist.`,
      );
    }

    const existingData = existingProductSnap.data() as {
      sku?: string;
      createdBy?: string;
      createdAt?: unknown;
      schemaVersion?: number;
      variantCount?: number;
    };

    const skuChanged = existingData.sku !== product.sku;
    const skuQuery = skuChanged
      ? db.collection('products').where('sku', '==', product.sku).limit(1)
      : null;

    const [, dupSkuSnap] = await Promise.all([
      readAndVerifyRelatedReferences(tx, db, {
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId,
        brandId: product.brandId,
        supplierId: product.supplierId,
        catalogueId: product.catalogueId,
        privatePricingSupplierId: resolvedPricingSupplierId,
      }),
      skuQuery ? tx.get(skuQuery) : Promise.resolve(null),
    ]);

    if (dupSkuSnap && !dupSkuSnap.empty && dupSkuSnap.docs[0].id !== productId) {
      throw new ProductServiceError(
        409,
        'duplicate_sku',
        `Another product already uses SKU "${product.sku}".`,
        { existingProductId: dupSkuSnap.docs[0].id },
      );
    }

    const now = FieldValue.serverTimestamp();
    const logId = generateServerId('log');
    const auditRef = db.collection('auditLogs').doc(logId);

    // Strictly preserve immutable identifiers & metadata: id, createdBy, createdAt, schemaVersion, variantCount
    tx.update(productRef, {
      sku: product.sku,
      supplierProductCode: product.supplierProductCode,
      name: product.name,
      description: product.description,
      categoryId: product.categoryId,
      subcategoryId: product.subcategoryId,
      brandId: product.brandId,
      supplierId: product.supplierId,
      catalogueId: product.catalogueId,
      sourcePdfPageNumber: product.sourcePdfPageNumber,
      primaryImageRef: product.primaryImageRef,
      additionalImageRefs: product.additionalImageRefs,
      colour: product.colour,
      designPattern: product.designPattern,
      material: product.material,
      width: product.width,
      height: product.height,
      length: product.length,
      thickness: product.thickness,
      coverageArea: product.coverageArea,
      measurementUnit: product.measurementUnit,
      sellingUnit: product.sellingUnit,
      sellingPrice: product.sellingPrice,
      mrp: product.mrp,
      gstRate: product.gstRate,
      stockQuantity: product.stockQuantity,
      minOrderQuantity: product.minOrderQuantity,
      searchTags: product.searchTags,
      status: product.status,
      updatedAt: now,
    });

    let effectivePurchasePrice: number | null =
      (existingPricingSnap.data() as { purchasePrice?: number | null } | undefined)?.purchasePrice ??
      null;

    if (pricing !== null) {
      effectivePurchasePrice = pricing.purchasePrice;
      if (existingPricingSnap.exists) {
        tx.update(pricingRef, {
          supplierId: resolvedPricingSupplierId,
          purchasePrice: pricing.purchasePrice,
          currency: pricing.currency,
          supplierDiscountPercent: pricing.supplierDiscountPercent,
          confidentialNotes: pricing.confidentialNotes,
          updatedBy: actor.uid,
          updatedAt: now,
        });
      } else {
        tx.set(pricingRef, {
          productId,
          supplierId: resolvedPricingSupplierId,
          purchasePrice: pricing.purchasePrice,
          currency: pricing.currency,
          supplierDiscountPercent: pricing.supplierDiscountPercent,
          confidentialNotes: pricing.confidentialNotes,
          updatedBy: actor.uid,
          createdAt: now,
          updatedAt: now,
          schemaVersion: SCHEMA_VERSION,
        });
      }
    }

    tx.set(auditRef, {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email || actor.uid,
      action: 'product.update',
      entityType: 'product',
      entityId: productId,
      summary: `Updated product ${product.sku} — ${product.name} (${product.status})`.slice(0, 400),
      createdAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    return {
      productId,
      auditLogId: logId,
      schemaVersion: SCHEMA_VERSION,
      computed: calculateNetMargin(effectivePurchasePrice, product.sellingPrice),
    };
  });
}

export interface UpdateProductStatusResult {
  productId: string;
  previousStatus: string;
  status: string;
  auditLogId: string;
  schemaVersion: number;
}

export async function updateProductStatus(
  db: Firestore,
  actor: AuthenticatedContext,
  rawProductId: string,
  rawBody: unknown,
): Promise<UpdateProductStatusResult> {
  const productId = idParamSchema.parse(rawProductId);
  const parsed = productStatusUpdateSchema.parse(rawBody);

  return db.runTransaction(async (tx) => {
    const productRef = db.collection('products').doc(productId);
    const snap = await tx.get(productRef);
    if (!snap.exists) {
      throw new ProductServiceError(
        404,
        'not_found',
        `Product "${productId}" does not exist.`,
      );
    }

    const existingData = snap.data() as { sku?: string; status?: string };
    const previousStatus = String(existingData.status ?? 'draft');
    const sku = String(existingData.sku ?? productId);
    const now = FieldValue.serverTimestamp();
    const logId = generateServerId('log');
    const auditRef = db.collection('auditLogs').doc(logId);

    // Strictly touch ONLY `status` and `updatedAt` so reviewers cannot mutate any other attribute
    tx.update(productRef, {
      status: parsed.status,
      updatedAt: now,
    });

    const reasonSuffix = parsed.reason ? ` — ${parsed.reason}` : '';
    tx.set(auditRef, {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email || actor.uid,
      action: 'product.status_change',
      entityType: 'product',
      entityId: productId,
      summary: `Changed status of ${sku} from ${previousStatus} to ${parsed.status}${reasonSuffix}`.slice(
        0,
        400,
      ),
      createdAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    return {
      productId,
      previousStatus,
      status: parsed.status,
      auditLogId: logId,
      schemaVersion: SCHEMA_VERSION,
    };
  });
}

export interface CreateVariantResult {
  variantId: string;
  productId: string;
  auditLogId: string | null;
  idempotentReplay: boolean;
  schemaVersion: number;
}

export async function createProductVariant(
  db: Firestore,
  actor: AuthenticatedContext,
  rawProductId: string,
  rawBody: unknown,
  headerIdempotencyKey?: string | string[],
): Promise<CreateVariantResult> {
  const productId = idParamSchema.parse(rawProductId);
  const parsed = productVariantCreateRequestSchema.parse(rawBody);

  if (parsed.productId && parsed.productId !== productId) {
    throw new ProductServiceError(
      400,
      'product_id_mismatch',
      'Variant body productId must match the URL productId parameter.',
    );
  }

  const idempotencyKey = resolveIdempotencyKey(headerIdempotencyKey, parsed.idempotencyKey);
  const { idempotencyKey: _ignoredKey, productId: _ignoredPid, ...variantFields } = parsed;
  const requestHash = computePayloadHash({ productId, ...variantFields });

  return db.runTransaction(async (tx) => {
    const idempotencyRef = idempotencyKey
      ? db.collection('idempotencyKeys').doc(`variant_create_${productId}_${idempotencyKey}`)
      : null;

    if (idempotencyRef) {
      const idemSnap = await tx.get(idempotencyRef);
      if (idemSnap.exists) {
        const existingIdem = idemSnap.data() as {
          requestHash?: string;
          resourceId?: string;
          auditLogId?: string;
        };
        if (existingIdem.requestHash !== requestHash) {
          throw new ProductServiceError(
            409,
            'idempotency_conflict',
            'The supplied Idempotency-Key was already used with a different variant payload.',
          );
        }
        return {
          variantId: String(existingIdem.resourceId),
          productId,
          auditLogId: existingIdem.auditLogId ?? null,
          idempotentReplay: true,
          schemaVersion: SCHEMA_VERSION,
        };
      }
    }

    const productRef = db.collection('products').doc(productId);
    const dupVarQuery = db
      .collection('productVariants')
      .where('productId', '==', productId)
      .where('variantSku', '==', variantFields.variantSku)
      .limit(1);

    const [productSnap, dupVarSnap] = await Promise.all([tx.get(productRef), tx.get(dupVarQuery)]);

    if (!productSnap.exists) {
      throw new ProductServiceError(
        404,
        'not_found',
        `Parent product "${productId}" does not exist.`,
      );
    }

    if (!dupVarSnap.empty) {
      throw new ProductServiceError(
        409,
        'duplicate_variant_sku',
        `Variant SKU "${variantFields.variantSku}" already exists on product "${productId}".`,
      );
    }

    const currentCount = Number(
      (productSnap.data() as { variantCount?: number } | undefined)?.variantCount ?? 0,
    );
    if (currentCount >= 500) {
      throw new ProductServiceError(
        400,
        'variant_limit_exceeded',
        'A product cannot have more than 500 variants.',
      );
    }

    const variantId = generateServerId('var');
    const logId = generateServerId('log');
    const now = FieldValue.serverTimestamp();

    tx.set(db.collection('productVariants').doc(variantId), {
      id: variantId,
      productId,
      ...variantFields,
      createdBy: actor.uid,
      createdAt: now,
      updatedAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    tx.update(productRef, {
      variantCount: currentCount + 1,
      updatedAt: now,
    });

    tx.set(db.collection('auditLogs').doc(logId), {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email || actor.uid,
      action: 'variant.create',
      entityType: 'productVariant',
      entityId: variantId,
      summary: `Added variant ${variantFields.variantSku} (${variantFields.label}) to ${productId}`.slice(
        0,
        400,
      ),
      createdAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    if (idempotencyRef && idempotencyKey) {
      tx.set(idempotencyRef, {
        key: idempotencyKey,
        operation: 'variant.create',
        resourceId: variantId,
        auditLogId: logId,
        requestHash,
        actorUid: actor.uid,
        createdAt: now,
        schemaVersion: SCHEMA_VERSION,
      });
    }

    return {
      variantId,
      productId,
      auditLogId: logId,
      idempotentReplay: false,
      schemaVersion: SCHEMA_VERSION,
    };
  });
}

export async function deleteProductVariant(
  db: Firestore,
  actor: AuthenticatedContext,
  rawProductId: string,
  rawVariantId: string,
): Promise<{ variantId: string; productId: string; auditLogId: string }> {
  const productId = idParamSchema.parse(rawProductId);
  const variantId = idParamSchema.parse(rawVariantId);

  return db.runTransaction(async (tx) => {
    const productRef = db.collection('products').doc(productId);
    const variantRef = db.collection('productVariants').doc(variantId);

    const [productSnap, variantSnap] = await Promise.all([tx.get(productRef), tx.get(variantRef)]);

    if (!productSnap.exists) {
      throw new ProductServiceError(
        404,
        'not_found',
        `Parent product "${productId}" does not exist.`,
      );
    }

    if (!variantSnap.exists || (variantSnap.data() as { productId?: string })?.productId !== productId) {
      throw new ProductServiceError(
        404,
        'not_found',
        `Variant "${variantId}" was not found under product "${productId}".`,
      );
    }

    const currentCount = Number(
      (productSnap.data() as { variantCount?: number } | undefined)?.variantCount ?? 0,
    );
    const variantSku = String(
      (variantSnap.data() as { variantSku?: string } | undefined)?.variantSku ?? variantId,
    );

    const now = FieldValue.serverTimestamp();
    const logId = generateServerId('log');

    tx.delete(variantRef);
    tx.update(productRef, {
      variantCount: Math.max(0, currentCount - 1),
      updatedAt: now,
    });

    tx.set(db.collection('auditLogs').doc(logId), {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email || actor.uid,
      action: 'variant.delete',
      entityType: 'productVariant',
      entityId: variantId,
      summary: `Removed variant ${variantSku} (${variantId}) from ${productId}`.slice(0, 400),
      createdAt: now,
      schemaVersion: SCHEMA_VERSION,
    });

    return { variantId, productId, auditLogId: logId };
  });
}
