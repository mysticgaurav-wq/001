import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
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
} from './authMiddleware';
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

  const requireSignedIn = createRequireAuthMiddleware({
    verifier: options?.verifier,
    adminLookup: options?.adminLookup,
    requireAdmin: false,
  });

  const requireAdmin = createRequireAuthMiddleware({
    verifier: options?.verifier,
    adminLookup: options?.adminLookup,
    requireAdmin: true,
  });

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

  // Server-side validation for Product + Private Pricing (strict separation)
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
  router.post('/validate/product-batch', requireAdmin, (req: Request, res: Response) => {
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
  });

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
        duplicateDetectionSignals: ['sku_in_catalogue', 'sku_in_batch', 'image_sha256'],
        idempotencyStrategy: 'jobId:catalogueId:page:slot:sku + deterministic product ID',
        checkpointField: 'importJobs/{jobId}.checkpointPage',
        partialFailureRecovery: 'Per-item validation quarantine without aborting valid batch items',
      },
    });
  });

  return router;
}
