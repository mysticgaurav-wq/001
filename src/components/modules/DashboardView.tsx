import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  auditLogsRepo,
  categoriesRepo,
  dashboardRepo,
} from '../../services/firestoreRepos';
import {
  type AdminModuleId,
  type AuditLog,
  type DashboardMetrics,
} from '../../types/domain';

interface DashboardViewProps {
  onNavigate: (moduleId: AdminModuleId) => void;
}

function formatTimestamp(ts?: { seconds?: number; toDate?: () => Date } | null): string {
  if (!ts) return '—';
  const date = typeof ts.toDate === 'function' ? ts.toDate() : ts.seconds ? new Date(ts.seconds * 1000) : null;
  if (!date) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const { firebaseUser } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [m, recentLogs] = await Promise.all([
        dashboardRepo.getMetrics(),
        auditLogsRepo.listRecent(10),
      ]);
      setMetrics(m);
      setLogs(recentLogs);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSeedCategories = async () => {
    if (!firebaseUser?.email) return;
    setSeeding(true);
    setStatusMessage(null);
    try {
      const created = await categoriesRepo.initializeDefaults({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
      });
      setStatusMessage(
        created > 0
          ? `Created ${created} configurable interior categories in Cloud Firestore.`
          : 'All 9 default categories are already present in Firestore.',
      );
      await loadData();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9A7944] mb-1">
            Phase 1A · Centralized Product Database
          </p>
          <h2 className="text-3xl font-semibold text-[#2B211A]">Studio Overview</h2>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#635347] bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg hover:bg-[#F3ECE1] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Counts</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('products')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#D9BE8F]" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-4 rounded-xl bg-[#F6EFE2] border border-[#DFCEB2] text-sm text-[#2B211A]">
          {statusMessage}
        </div>
      )}

      {!loading && metrics && metrics.categoriesCount === 0 && (
        <section className="p-6 rounded-xl bg-[#F3ECE1] border border-[#DFCEB2] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#2B211A]">
              Initialize Configurable Interior Categories
            </h3>
            <p className="text-sm text-[#635347] mt-1">
              Categories are stored in Cloud Firestore rather than hardcoded. Populate the 9 starter
              categories (Wallpaper, Wall Panels, Flooring, Blinds, Glass Film, UV Sheets,
              Artificial Grass, Artificial Plants, Windows and Frames) to begin cataloguing products.
            </p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeedCategories()}
            className="px-4 py-2.5 text-xs font-medium rounded-lg bg-[#2B211A] text-[#FAF7F2] hover:bg-[#3F3127] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {seeding ? 'Initializing…' : 'Initialize 9 Categories'}
          </button>
        </section>
      )}

      {/* Primary KPI Grid — Real Cloud Firestore Aggregation Counts */}
      <section aria-label="Database counts">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Total Products',
              value: metrics?.totalProducts ?? 0,
              sub: `${metrics?.publishedProducts ?? 0} published · ${metrics?.draftProducts ?? 0} draft`,
              target: 'products' as AdminModuleId,
            },
            {
              label: 'Categories',
              value: metrics?.categoriesCount ?? 0,
              sub: `${metrics?.subcategoriesCount ?? 0} subcategories`,
              target: 'categories' as AdminModuleId,
            },
            {
              label: 'Suppliers & Brands',
              value: (metrics?.suppliersCount ?? 0) + (metrics?.brandsCount ?? 0),
              sub: `${metrics?.suppliersCount ?? 0} suppliers · ${metrics?.brandsCount ?? 0} brands`,
              target: 'suppliers-brands' as AdminModuleId,
            },
            {
              label: 'Catalogues',
              value: metrics?.cataloguesCount ?? 0,
              sub: `${metrics?.importJobsCount ?? 0} import jobs · ${metrics?.mediaAssetsCount ?? 0} media`,
              target: 'catalogues' as AdminModuleId,
            },
          ].map((stat) => (
            <button
              key={stat.label}
              type="button"
              onClick={() => onNavigate(stat.target)}
              className="text-left p-5 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl hover:border-[#B8965E] transition-colors cursor-pointer"
            >
              <p className="text-xs font-medium text-[#8A796B]">{stat.label}</p>
              <p className="mt-2 text-3xl font-semibold text-[#2B211A] font-mono tabular-nums">
                {loading ? '—' : stat.value}
              </p>
              <p className="mt-2 text-xs text-[#635347] tabular-nums">{stat.sub}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Two-column Operational Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6">
          <h3 className="text-lg font-semibold text-[#2B211A] mb-1">
            Product Pipeline Breakdown
          </h3>
          <p className="text-xs text-[#8A796B] mb-5">
            Live counts aggregated via Firestore server count queries
          </p>

          <dl className="divide-y divide-[#EDE4D6] text-sm">
            {[
              { label: 'Draft', count: metrics?.draftProducts ?? 0, tone: 'text-[#635347]' },
              { label: 'Reviewed', count: metrics?.reviewedProducts ?? 0, tone: 'text-[#A16207]' },
              { label: 'Published', count: metrics?.publishedProducts ?? 0, tone: 'text-[#2E6F40]' },
              { label: 'Archived', count: metrics?.archivedProducts ?? 0, tone: 'text-[#8A796B]' },
            ].map((row) => (
              <div key={row.label} className="py-3 flex items-center justify-between">
                <dt className={`font-medium ${row.tone}`}>{row.label}</dt>
                <dd className="font-mono tabular-nums text-[#2B211A]">
                  {loading ? '—' : row.count}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 pt-5 border-t border-[#EDE4D6] flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('categories')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2B211A] hover:text-[#9A7944] cursor-pointer"
            >
              <span>Manage Categories</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <span className="text-[#D4C6B0]" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={() => onNavigate('suppliers-brands')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2B211A] hover:text-[#9A7944] cursor-pointer"
            >
              <span>Suppliers & Brands</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <span className="text-[#D4C6B0]" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={() => onNavigate('pdf-importer')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2B211A] hover:text-[#9A7944] cursor-pointer"
            >
              <span>Phase 1B PDF Plan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>

        <section className="lg:col-span-7 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h3 className="text-lg font-semibold text-[#2B211A]">Recent Audit Trail</h3>
              <p className="text-xs text-[#8A796B]">
                Immutable append-only administrative activity recorded in Firestore
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs font-medium text-[#9A7944] hover:text-[#2B211A] cursor-pointer"
            >
              View Settings
            </button>
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 rounded bg-[#F3ECE1] animate-pulse" />
              ))}
            </div>
          ) : logs.length === 0 ? (
            <div className="py-10 text-center text-sm text-[#8A796B]">
              No administrative actions have been logged yet. Create a category, supplier, or
              product to record your first audit event.
            </div>
          ) : (
            <ul className="divide-y divide-[#EDE4D6]">
              {logs.map((entry) => (
                <li
                  key={entry.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm"
                >
                  <div className="min-w-0">
                    <p className="text-[#2B211A] truncate">{entry.summary}</p>
                    <p className="text-xs text-[#8A796B] font-mono">
                      {entry.action} · {entry.actorEmail}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-[#8A796B] tabular-nums shrink-0">
                    {formatTimestamp(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
