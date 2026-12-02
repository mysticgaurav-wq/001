import React, { useEffect, useState } from 'react';
import { PhaseNotice } from '../common/PhaseNotice';
import { importJobsRepo, mediaAssetsRepo } from '../../services/firestoreRepos';
import { IMPORT_JOB_STATUSES } from '../../shared/validation';
import { type ImportJob, type MediaAsset } from '../../types/domain';

const SWATCH_WALNUT = '/src/assets/images/swatch_fluted_walnut_1796197881987.jpg';
const SWATCH_LINEN = '/src/assets/images/swatch_linen_wallpaper_1796197882904.jpg';

export function PdfImporterView() {
  return (
    <div className="space-y-6">
      <PhaseNotice
        title="Supplier PDF Catalogue Importer"
        summary="Large supplier PDF ingestion is intentionally deferred to Phase 1B so it executes inside an independent Python Cloud Run worker rather than inside browser memory or a single HTTP request. No simulated or fake extraction results are generated in Phase 1A."
        plannedCapabilities={[
          'Resumable multi-PDF uploads directly into private Cloud Storage (raw-pdfs/)',
          'Full-page raster rendering and embedded high-resolution image extraction',
          'Automatic and manual swatch cropping with duplicate SHA-256 / perceptual hash checks',
          'OCR and Gemini AI structured attribute extraction (strictly preserving nulls for missing fields)',
          'Checkpoint-based worker recovery, retry policies, idempotency keys, and bulk review/publish',
        ]}
        architectureNotes={[
          {
            label: 'Firestore Collections Ready',
            detail: '/importJobs and /importItems schemas, indexes, and terminal-state security rules are deployed.',
          },
          {
            label: 'Private Storage Namespace',
            detail: 'raw-pdfs/{supplierId}/{catalogueId}/{file} enforces PDF MIME type, 150 MB cap, and immutability.',
          },
          {
            label: 'Server Upload Planner',
            detail: 'POST /api/v1/storage/plan-upload validates file type, size, and blocks path traversal.',
          },
        ]}
      />

      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6">
        <h3 className="text-base font-semibold text-[#2B211A] mb-1">
          Canonical Import Job State Machine (9 Persistent Statuses)
        </h3>
        <p className="text-xs text-[#8A796B] mb-5">
          Enforced in Firestore security rules, TypeScript domain types, and unit tests.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
          {IMPORT_JOB_STATUSES.map((status, idx) => (
            <div
              key={status}
              className="p-3 rounded-lg bg-[#FAF7F2] border border-[#E5DBCC] font-mono text-[#2B211A]"
            >
              <span className="text-[#9A7944] mr-1.5">{String(idx + 1).padStart(2, '0')}.</span>
              {status}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function BulkImageUploadView() {
  return (
    <div className="space-y-6">
      <PhaseNotice
        title="Bulk Product & Swatch Image Upload"
        summary="Batch image ingestion, automatic WebP/AVIF optimization, thumbnail generation, and SHA-256 deduplication will activate in Phase 1B alongside the Cloud Storage processing pipeline."
        plannedCapabilities={[
          'Multi-file drag-and-drop upload with client-side pre-checks and server-signed path planning',
          'Strict MIME allowlist (image/jpeg, image/png, image/webp, image/avif) and 25 MB size ceiling',
          'Automatic generation of optimized-web/ and thumbnails/ variants without altering originals',
          'Content-hash deduplication to prevent paying for duplicate image storage',
        ]}
        architectureNotes={[
          {
            label: 'No Base64 in Firestore',
            detail: 'Security rules reject data: URIs so Firestore documents stay lightweight and fast.',
          },
          {
            label: 'Immutable Originals',
            detail: 'storage.rules blocks overwrite/delete on raw-pdfs/ and extracted-images/.',
          },
        ]}
      />
    </div>
  );
}

export function MediaLibraryView() {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [imgErr, setImgErr] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void (async () => {
      try {
        setAssets(await mediaAssetsRepo.listRecent(24));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <PhaseNotice
        title="Media Library & Storage Namespaces"
        summary="Full image asset management, cropping, and thumbnail browsing will launch in Phase 1B. Below is the live Firestore mediaAssets index and the studio's private Cloud Storage namespace structure."
        plannedCapabilities={[
          'Searchable media index across extracted, cropped, web-optimized, and thumbnail assets',
          'Per-product image binding and primary swatch ordering',
          'Orphaned storage object auditing for cost optimization',
        ]}
        architectureNotes={[
          {
            label: '6 Private Storage Namespaces',
            detail: 'raw-pdfs/, extracted-images/, cropped-images/, optimized-web/, thumbnails/, exports/',
          },
          {
            label: 'Live Firestore Records',
            detail: loading ? 'Checking mediaAssets…' : `${assets.length} media asset documents currently indexed.`,
          },
        ]}
      />

      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6">
        <h3 className="text-base font-semibold text-[#2B211A] mb-1">
          Reference Material Swatch Photography Standard
        </h3>
        <p className="text-xs text-[#8A796B] mb-5">
          Target visual standard for Phase 1B cropped and web-optimized interior swatches
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[
            {
              key: 'walnut',
              src: SWATCH_WALNUT,
              title: 'Fluted Dark Walnut Wall Panel',
              path: 'optimized-web/sample_walnut/swatch_01.webp',
            },
            {
              key: 'linen',
              src: SWATCH_LINEN,
              title: 'Woven Ivory & Champagne Grasscloth Wallpaper',
              path: 'optimized-web/sample_linen/swatch_01.webp',
            },
          ].map((item) => (
            <figure
              key={item.key}
              className="border border-[#E5DBCC] rounded-xl overflow-hidden bg-[#FAF7F2]"
            >
              <div className="aspect-[4/3] bg-[#EFE6D8]">
                {!imgErr[item.key] ? (
                  <img
                    src={item.src}
                    alt={item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() => setImgErr((prev) => ({ ...prev, [item.key]: true }))}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#8A796B]">
                    {item.title}
                  </div>
                )}
              </div>
              <figcaption className="p-4">
                <p className="text-sm font-medium text-[#2B211A]">{item.title}</p>
                <p className="text-xs font-mono text-[#8A796B] mt-0.5">{item.path}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ImportHistoryView() {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        setJobs(await importJobsRepo.listRecent(25));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <PhaseNotice
        title="Import Job History & Checkpoint Audit"
        summary="Background PDF worker job execution starts in Phase 1B. This table reads directly from the persistent /importJobs Firestore collection and displays real records only."
        plannedCapabilities={[
          'Real-time progress tracking (processedPages / totalPages) and checkpoint resumption',
          'Retry inspection, error diagnostics, and idempotency key verification',
          'Direct drill-down into extracted importItems awaiting administrator review',
        ]}
        architectureNotes={[
          {
            label: 'Terminal State Locking',
            detail: 'Completed, failed, and cancelled jobs are locked in firestore.rules against accidental mutation.',
          },
          {
            label: 'Live Query',
            detail: loading ? 'Querying Firestore…' : `${jobs.length} import job records stored in /importJobs.`,
          },
        ]}
      />

      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-x-auto">
        {loading ? (
          <div className="p-8 text-sm text-[#8A796B]">Loading import jobs…</div>
        ) : jobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8A796B]">
            No PDF import jobs exist in Cloud Firestore yet. Jobs will appear here once the Phase
            1B Python worker begins processing supplier PDFs.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                <th className="py-3 px-4">File</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Progress</th>
                <th className="py-3 px-4 text-right">Retries</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE4D6] text-sm">
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td className="py-3 px-4 font-medium text-[#2B211A]">{job.fileName}</td>
                  <td className="py-3 px-4 font-mono text-xs">{job.status}</td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                    {job.processedPages} / {job.totalPages}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                    {job.retryCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function BackupExportView() {
  return (
    <div className="space-y-6">
      <PhaseNotice
        title="Backup, Disaster Recovery & Catalogue Export"
        summary="Automated scheduled Firestore backups to Cloud Storage and filtered CSV/JSON catalogue exports will launch in Phase 1B using the isolated private exports/ storage namespace."
        plannedCapabilities={[
          'Scheduled Cloud Firestore managed exports to private regional GCS buckets',
          'Public-safe product CSV/JSON exports that strictly omit confidential purchase prices and supplier records',
          'Signed short-lived download URLs gated by server-side admin token verification',
        ]}
        architectureNotes={[
          {
            label: 'Private Export Namespace',
            detail: 'exports/{exportId}/{fileName} allows admin read/create only (max 50 MB, JSON/CSV/ZIP).',
          },
          {
            label: 'Data Separation Guarantee',
            detail: 'Private pricing lives in /products/{id}/privatePricing so public exports cannot leak cost data.',
          },
        ]}
      />
    </div>
  );
}
