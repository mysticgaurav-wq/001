import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import type { Firestore } from 'firebase-admin/firestore';
import { ZodError } from 'zod';
import {
  brandInputSchema,
  catalogueInputSchema,
  categoryInputSchema,
  privatePricingInputSchema,
  productInputSchema,
  subcategoryInputSchema,
  supplierInputSchema,
  validateAndBuildStoragePath,
  calculateNetMargin,
} from '../shared/validation';
import {
  type AdminRecordLookup,
  type AuthenticatedContext,
  type TokenVerifier,
  createRequireAuthMiddleware,
  createRequirePermissionMiddleware,
} from './authMiddleware';
import {
  getAdminFirestore,
  isCredentialOrIamError,
  lookupTrustedAdminRecord,
} from './firebaseAdmin';
import {
  createProductVariant,
  createProductWithPricing,
  deleteProductVariant,
  ProductServiceError,
  updateProductStatus,
  updateProductWithPricing,
} from './productService';
import { createRateLimitMiddleware } from './rateLimit';
import { SCHEMA_VERSION } from '../types/domain';
import {
  evaluateBulkProductBatch,
  MAX_BULK_BATCH_ITEMS,
  MAX_FIRESTORE_BATCH_OPS,
} from '../shared/bulkImportFoundation';

export interface ApiRouterOptions {
  verifier?: TokenVerifier;
  adminLookup?: AdminRecordLookup;
  firestore?: Firestore;
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
}

function sendValidationError(res: Response, error: unknown): void {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: 'validation_failed',
      message: 'Input payload failed server-side schema validation.',
      issues: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  const message = error instanceof Error ? error.message : 'Invalid request payload';
  res.status(400).json({
    error: 'validation_failed',
    message,
  });
}

function sendProductRouteError(res: Response, error: unknown): void {
  if (error instanceof ZodError) {
    sendValidationError(res, error);
    return;
  }

  if (error instanceof ProductServiceError) {
    res.status(error.statusCode).json({
      error: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
    return;
  }

  if (isCredentialOrIamError(error)) {
    res.status(503).json({
      error: 'admin_sdk_iam_required',
      message:
        'Server-side Firestore Admin SDK write access requires IAM permissions (roles/datastore.user) or the local Firebase Emulator.',
    });
    return;
  }

  res.status(500).json({
    error: 'internal_server_error',
    message: 'An unexpected error occurred while processing the product operation.',
  });
}

export function parseSafeInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function createApiRouter(options?: ApiRouterOptions): express.Router {
  const router = express.Router();

  const windowMs =
    options?.rateLimitWindowMs ?? parseSafeInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000, 1_000, 3_600_000);
  const maxRequests =
    options?.rateLimitMaxRequests ?? parseSafeInt(process.env.RATE_LIMIT_MAX_REQUESTS, 120, 5, 5_000);

  router.use(createRateLimitMiddleware({ windowMs, maxRequests, keyPrefix: 'v1' }));

  const resolvedAdminLookup: AdminRecordLookup | undefined =
    options?.adminLookup ??
    (options?.firestore
      ? (uid: string, idToken: string) =>
          lookupTrustedAdminRecord(uid, idToken, options.firestore)
      : undefined);

  const getFirestoreInstance = (): Firestore => options?.firestore ?? getAdminFirestore();

  const requireSignedIn = createRequireAuthMiddleware({
    verifier: options?.verifier,
    adminLookup: resolvedAdminLookup,
    requireAdmin: false,
  });

  const requireAdmin = createRequireAuthMiddleware({
    verifier: options?.verifier,
    adminLookup: resolvedAdminLookup,
    requireAdmin: true,
  });

  const requireProductCreate = createRequirePermissionMiddleware('product:create');
  const requireProductUpdate = createRequirePermissionMiddleware('product:update');
  const requireProductStatusChange = createRequirePermissionMiddleware('product:status_change');
  const requireVariantWrite = createRequirePermissionMiddleware('product:variant_write');
  const requireBulkValidate = createRequirePermissionMiddleware('product:bulk_validate');

  // Public Cloud Run liveness & readiness probe
  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'walldecor99-catalogue-studio',
      phase: '1A',
      schemaVersion: SCHEMA_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated caller introspection (verifies Firebase ID token on server)
  router.get('/auth/me', requireSignedIn, (_req: Request, res: Response) => {
    const user = res.locals.authUser as AuthenticatedContext;
    res.json({
      authenticated: true,
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      isAdmin: user.isAdmin,
      isSuperAdmin: user.isSuperAdmin,
      reason: user.reason,
    });
  });

  // =========================================================================
  // Canonical Server-Side Product Write Architecture (Admin SDK Transactions)
  // Direct client writes to /products, /privatePricing, /productVariants are denied in firestore.rules.
  // =========================================================================

  // Create canonical product + isolated privatePricing + audit log atomically
  router.post(
    '/products',
    requireAdmin,
    requireProductCreate,
    async (req: Request, res: Response) => {
      try {
        const actor = res.locals.authUser as AuthenticatedContext;
        const result = await createProductWithPricing(
          getFirestoreInstance(),
          actor,
          req.body,
          req.headers['idempotency-key'],
        );
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (error) {
        sendProductRouteError(res, error);
      }
    },
  );

  // Full product + isolated privatePricing update (preserves immutable id, createdBy, createdAt, schemaVersion)
  router.put(
    '/products/:productId',
    requireAdmin,
    requireProductUpdate,
    async (req: Request, res: Response) => {
      try {
        const actor = res.locals.authUser as AuthenticatedContext;
        const result = await updateProductWithPricing(
          getFirestoreInstance(),
          actor,
          String(req.params.productId ?? ''),
          req.body,
        );
        res.status(200).json(result);
      } catch (error) {
        sendProductRouteError(res, error);
      }
    },
  );

  // Controlled product status transition (permitted for super_admin, catalogue_admin, AND reviewer)
  router.patch(
    '/products/:productId/status',
    requireAdmin,
    requireProductStatusChange,
    async (req: Request, res: Response) => {
      try {
        const actor = res.locals.authUser as AuthenticatedContext;
        const result = await updateProductStatus(
          getFirestoreInstance(),
          actor,
          String(req.params.productId ?? ''),
          req.body,
        );
        res.status(200).json(result);
      } catch (error) {
        sendProductRouteError(res, error);
      }
    },
  );

  // Create product variant + increment parent variantCount + audit log atomically
  router.post(
    '/products/:productId/variants',
    requireAdmin,
    requireVariantWrite,
    async (req: Request, res: Response) => {
      try {
        const actor = res.locals.authUser as AuthenticatedContext;
        const result = await createProductVariant(
          getFirestoreInstance(),
          actor,
          String(req.params.productId ?? ''),
          req.body,
          req.headers['idempotency-key'],
        );
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (error) {
        sendProductRouteError(res, error);
      }
    },
  );

  // Delete product variant + decrement parent variantCount + audit log atomically
  router.delete(
    '/products/:productId/variants/:variantId',
    requireAdmin,
    requireVariantWrite,
    async (req: Request, res: Response) => {
      try {
        const actor = res.locals.authUser as AuthenticatedContext;
        const result = await deleteProductVariant(
          getFirestoreInstance(),
          actor,
          String(req.params.productId ?? ''),
          String(req.params.variantId ?? ''),
        );
        res.status(200).json(result);
      } catch (error) {
        sendProductRouteError(res, error);
      }
    },
  );

  // Server-side validation for Product + Private Pricing (validate-only; strict separation)
  router.post('/validate/product', requireAdmin, (req: Request, res: Response) => {
    try {
      const body = req.body as {
        product?: unknown;
        privatePricing?: unknown;
      };
      if (!body || typeof body !== 'object' || !body.product) {
        res.status(400).json({
          error: 'validation_failed',
          message: 'Request body must include a product object.',
        });
        return;
      }

      const sanitizedProduct = productInputSchema.parse(body.product);
      const sanitizedPrivatePricing = body.privatePricing
        ? privatePricingInputSchema.parse(body.privatePricing)
        : null;

      const margin = calculateNetMargin(
        sanitizedPrivatePricing?.purchasePrice ?? null,
        sanitizedProduct.sellingPrice ?? null,
      );

      res.json({
        valid: true,
        schemaVersion: SCHEMA_VERSION,
        product: sanitizedProduct,
        privatePricing: sanitizedPrivatePricing,
        computed: margin,
        validatedAt: new Date().toISOString(),
      });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  // Phase 1B-ready controlled batch validation (validate-only; performs NO Firestore writes)
  router.post(
    '/validate/product-batch',
    requireAdmin,
    requireBulkValidate,
    (req: Request, res: Response) => {
      try {
        const evaluation = evaluateBulkProductBatch(req.body);
        res.json({
          valid: evaluation.failed.length === 0,
          schemaVersion: SCHEMA_VERSION,
          writeExecuted: false,
          ...evaluation,
          validatedAt: new Date().toISOString(),
        });
      } catch (error) {
        sendValidationError(res, error);
      }
    },
  );

  router.post('/validate/category', requireAdmin, (req: Request, res: Response) => {
    try {
      const sanitized = categoryInputSchema.parse(req.body);
      res.json({ valid: true, schemaVersion: SCHEMA_VERSION, data: sanitized });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  router.post('/validate/subcategory', requireAdmin, (req: Request, res: Response) => {
    try {
      const sanitized = subcategoryInputSchema.parse(req.body);
      res.json({ valid: true, schemaVersion: SCHEMA_VERSION, data: sanitized });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  router.post('/validate/supplier', requireAdmin, (req: Request, res: Response) => {
    try {
      const sanitized = supplierInputSchema.parse(req.body);
      res.json({ valid: true, schemaVersion: SCHEMA_VERSION, data: sanitized });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  router.post('/validate/brand', requireAdmin, (req: Request, res: Response) => {
    try {
      const sanitized = brandInputSchema.parse(req.body);
      res.json({ valid: true, schemaVersion: SCHEMA_VERSION, data: sanitized });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  router.post('/validate/catalogue', requireAdmin, (req: Request, res: Response) => {
    try {
      const sanitized = catalogueInputSchema.parse(req.body);
      res.json({ valid: true, schemaVersion: SCHEMA_VERSION, data: sanitized });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  // Validates file MIME/size/path safety and returns canonical Cloud Storage object path
  router.post('/storage/plan-upload', requireAdmin, (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown>;
      const plan = validateAndBuildStoragePath({
        namespace: body.namespace as never,
        entityId: String(body.entityId ?? ''),
        secondaryId: body.secondaryId ? String(body.secondaryId) : undefined,
        fileName: String(body.fileName ?? ''),
        mimeType: String(body.mimeType ?? ''),
        sizeBytes: Number(body.sizeBytes),
        uniqueSuffix: crypto.randomUUID().slice(0, 12),
      });
      res.json({ valid: true, plan });
    } catch (error) {
      sendValidationError(res, error);
    }
  });

  // Phase 1B Python PDF Worker Contract (Read-only architecture specification, no fake processing)
  router.get('/architecture/phase1b-contract', requireAdmin, (_req: Request, res: Response) => {
    res.json({
      phase: '1B (Planned)',
      activeInPhase1A: false,
      workerRuntime: 'Python 3.12 on Google Cloud Run Jobs / Cloud Tasks',
      supportedStatuses: [
        'queued',
        'uploading',
        'uploaded',
        'processing',
        'paused',
        'review_required',
        'completed',
        'failed',
        'cancelled',
      ],
      storageNamespaces: [
        'raw-pdfs/{supplierId}/{catalogueId}/{file}',
        'extracted-images/{jobId}/{file}',
        'cropped-images/{productId}/{file}',
        'optimized-web/{productId}/{file}',
        'thumbnails/{productId}/{file}',
        'exports/{exportId}/{file}',
      ],
      bulkWriteArchitecture: {
        maxItemsPerControlledBatch: MAX_BULK_BATCH_ITEMS,
        maxFirestoreOpsPerBatch: MAX_FIRESTORE_BATCH_OPS,
        validationEndpoint: '/api/v1/validate/product-batch',
        writePath: 'Server-side Express API + Firebase Admin SDK transactions (direct client writes denied)',
        duplicateDetectionSignals: ['sku_in_catalogue', 'sku_in_batch', 'image_sha256'],
        idempotencyStrategy: 'jobId:catalogueId:page:slot:sku + Idempotency-Key deduplication',
        checkpointField: 'importJobs/{jobId}.checkpointPage',
        partialFailureRecovery: 'Per-item validation quarantine without aborting valid batch items',
      },
    });
  });

  return router;
}
