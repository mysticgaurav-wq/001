# Walldecor99 Catalogue Studio — Phase 1B PDF Import Architecture Plan

> **Status in Phase 1A**: Architecture, Firestore schemas (`/importJobs`, `/importItems`, `/mediaAssets`), Cloud Storage namespaces (`raw-pdfs/`, `extracted-images/`, `cropped-images/`, `optimized-web/`, `thumbnails/`), security rules, and upload path validation are implemented. Automated PDF processing is **not active** in Phase 1A and no fake extraction engine is simulated.

## 1. Execution Model (Decoupled Background Worker)

Large interior supplier PDFs (50–500 pages, up to 150 MB) must NEVER be processed inside the browser or inside a synchronous HTTP request.

```
Admin Browser
   │ 1. POST /api/v1/storage/plan-upload (validates PDF MIME, <=150MB, returns unique raw-pdfs/ path)
   │ 2. Resumable upload directly to GCS (gs://<bucket>/raw-pdfs/{supplierId}/{catalogueId}/{id}_{file}.pdf)
   │ 3. Creates /importJobs/{jobId} with status="uploaded" & deterministic idempotencyKey
   ▼
Cloud Tasks / PubSub Trigger
   ▼
Independent Python 3.12 Worker (Google Cloud Run Jobs)
   ├── Stage A: Full-page raster rendering (PyMuPDF / 200 DPI)
   ├── Stage B: Native embedded image extraction -> gs://.../extracted-images/{jobId}/
   ├── Stage C: SHA-256 + perceptual hash duplicate detection (skip already-stored images)
   ├── Stage D: Automatic swatch boundary detection + manual crop queue
   ├── Stage E: OCR + Gemini AI structured extraction (strictly NULL for missing fields)
   ├── Stage F: WebP optimization + thumbnail generation -> optimized-web/ & thumbnails/
   └── Stage G: Checkpoint update (/importJobs/{jobId}.checkpointPage) after each batch of 5 pages
   ▼
Admin Bulk Review Queue (/importItems)
   └── Administrator reviews, crops manually if needed, approves, and bulk publishes to /products
```

## 2. Canonical Job State Machine

Persistent `/importJobs/{jobId}` records support 9 states:
1. `queued`
2. `uploading`
3. `uploaded`
4. `processing`
5. `paused`
6. `review_required`
7. `completed` (terminal)
8. `failed` (retryable -> `queued`)
9. `cancelled` (terminal)

## 3. Resiliency, Idempotency & Cost Control

- **Resumable Uploads**: GCS resumable upload sessions handle unstable studio internet connections.
- **Idempotency Keys**: Each job stores a deterministic `idempotencyKey` (`sha256(supplierId + catalogueId + fileSha256)`) preventing accidental duplicate processing runs.
- **Checkpoint Recovery**: Worker writes `checkpointPage` and `processedPages` incrementally; container restarts resume from `checkpointPage + 1`.
- **AI Cost Guardrails**: Gemini AI extraction runs only after OCR and only for pages containing product swatches, capped by `/appSettings/studio_config.dailyAiExtractionQuota`. Missing attributes must remain `null` and must never be fabricated by AI.
