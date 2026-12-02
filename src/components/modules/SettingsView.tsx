import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';
import { FIREBASE_META } from '../../firebase';
import {
  auditLogsRepo,
  settingsRepo,
  usersRepo,
} from '../../services/firestoreRepos';
import { type AuditLog, type Locale, type UserProfile } from '../../types/domain';

export function SettingsView() {
  const { firebaseUser, role, serverVerified, connectionStatus } = useAuth();
  const { setLocale } = useLocale();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [existsAlready, setExistsAlready] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    defaultLocale: 'en' as Locale,
    defaultPageSize: 15,
    maxPdfSizeMb: 150,
    maxImageSizeMb: 25,
    dailyAiExtractionQuota: 500,
    dailyReadAlertThreshold: 40000,
    enableDuplicateHashCheck: true,
  });

  const actor = useMemo(
    () => (firebaseUser?.email ? { uid: firebaseUser.uid, email: firebaseUser.email } : null),
    [firebaseUser],
  );

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, userList, logs] = await Promise.all([
        settingsRepo.getStudioSettings(),
        usersRepo.listUsers(25),
        auditLogsRepo.listRecent(25),
      ]);
      if (cfg) {
        setExistsAlready(true);
        setForm({
          defaultLocale: cfg.defaultLocale,
          defaultPageSize: cfg.defaultPageSize,
          maxPdfSizeMb: cfg.maxPdfSizeMb,
          maxImageSizeMb: cfg.maxImageSizeMb,
          dailyAiExtractionQuota: cfg.dailyAiExtractionQuota,
          dailyReadAlertThreshold: cfg.dailyReadAlertThreshold,
          enableDuplicateHashCheck: cfg.enableDuplicateHashCheck,
        });
      }
      setUsers(userList);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await settingsRepo.saveStudioSettings(form, existsAlready, actor);
      setExistsAlready(true);
      setLocale(form.defaultLocale);
      setFeedback('Studio quotas and configuration saved to Firestore (appSettings/studio_config).');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium text-[#9A7944] mb-1">
          Security, Quotas & Cost Optimization
        </p>
        <h2 className="text-3xl font-semibold text-[#2B211A]">Studio Settings</h2>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {error}
        </div>
      )}
      {feedback && (
        <div className="p-3.5 rounded-lg bg-[#F6EFE2] border border-[#DFCEB2] text-xs text-[#2B211A]">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Cost Quotas & Localization Config */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="lg:col-span-7 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-5"
        >
          <div>
            <h3 className="text-base font-semibold text-[#2B211A]">
              Cost Control, Quotas & Pagination Limits
            </h3>
            <p className="text-xs text-[#8A796B] mt-0.5">
              Persisted in Cloud Firestore at <span className="font-mono">/appSettings/studio_config</span>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cfg-locale" className="block text-xs text-[#635347] mb-1">
                Default Studio Language
              </label>
              <select
                id="cfg-locale"
                value={form.defaultLocale}
                onChange={(e) => setForm({ ...form, defaultLocale: e.target.value as Locale })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="en">English (en)</option>
                <option value="hi">Hindi (हिन्दी)</option>
              </select>
            </div>
            <div>
              <label htmlFor="cfg-page" className="block text-xs text-[#635347] mb-1">
                Default Product Page Size (5–100)
              </label>
              <input
                id="cfg-page"
                type="number"
                min={5}
                max={100}
                value={form.defaultPageSize}
                onChange={(e) => setForm({ ...form, defaultPageSize: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cfg-pdf" className="block text-xs text-[#635347] mb-1">
                Max PDF Upload Size (MB)
              </label>
              <input
                id="cfg-pdf"
                type="number"
                min={1}
                max={500}
                value={form.maxPdfSizeMb}
                onChange={(e) => setForm({ ...form, maxPdfSizeMb: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cfg-img" className="block text-xs text-[#635347] mb-1">
                Max Image Upload Size (MB)
              </label>
              <input
                id="cfg-img"
                type="number"
                min={1}
                max={50}
                value={form.maxImageSizeMb}
                onChange={(e) => setForm({ ...form, maxImageSizeMb: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cfg-ai" className="block text-xs text-[#635347] mb-1">
                Phase 1B Daily AI Extraction Quota
              </label>
              <input
                id="cfg-ai"
                type="number"
                min={0}
                max={100000}
                value={form.dailyAiExtractionQuota}
                onChange={(e) =>
                  setForm({ ...form, dailyAiExtractionQuota: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cfg-reads" className="block text-xs text-[#635347] mb-1">
                Daily Firestore Read Alert Threshold
              </label>
              <input
                id="cfg-reads"
                type="number"
                min={100}
                max={10000000}
                value={form.dailyReadAlertThreshold}
                onChange={(e) =>
                  setForm({ ...form, dailyReadAlertThreshold: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[#2B211A] cursor-pointer">
            <input
              type="checkbox"
              checked={form.enableDuplicateHashCheck}
              onChange={(e) =>
                setForm({ ...form, enableDuplicateHashCheck: e.target.checked })
              }
              className="rounded border-[#C9B9A0]"
            />
            <span>Enforce SHA-256 duplicate image hash check in Phase 1B pipeline</span>
          </label>

          <button
            type="submit"
            disabled={saving || loading}
            className="px-4 py-2.5 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
        </form>

        {/* Environment & Security Posture Summary */}
        <section className="lg:col-span-5 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#B8965E]" aria-hidden="true" />
            <h3 className="text-base font-semibold text-[#2B211A]">
              Firebase & Security Posture
            </h3>
          </div>
          <dl className="divide-y divide-[#EDE4D6] text-xs">
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Firebase Project</dt>
              <dd className="font-mono text-[#2B211A] truncate">{FIREBASE_META.projectId}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Firestore Database</dt>
              <dd className="font-mono text-[#2B211A] truncate">
                {FIREBASE_META.firestoreDatabaseId}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Storage Bucket</dt>
              <dd className="font-mono text-[#2B211A] truncate">{FIREBASE_META.storageBucket}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Server ID Token Check</dt>
              <dd className="font-mono text-[#2B211A]">
                {serverVerified ? 'Verified (/api/v1/auth/me)' : 'Pending'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Active Role</dt>
              <dd className="font-mono text-[#2B211A]">{role}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#8A796B]">Firestore Reachability</dt>
              <dd className="font-mono text-[#2B211A]">{connectionStatus}</dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Registered Users Table */}
      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-x-auto">
        <div className="px-6 py-4 border-b border-[#E5DBCC]">
          <h3 className="text-sm font-semibold text-[#2B211A]">
            Registered Accounts ({users.length})
          </h3>
          <p className="text-xs text-[#8A796B]">
            New sign-ins default to pending viewer status. Admin access requires explicit /admins allowlist entry.
          </p>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
              <th className="py-3 px-4">Name</th>
              <th className="py-3 px-4">Email</th>
              <th className="py-3 px-4">Role</th>
              <th className="py-3 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EDE4D6]">
            {users.map((u) => (
              <tr key={u.uid}>
                <td className="py-3 px-4 font-medium text-[#2B211A]">{u.displayName}</td>
                <td className="py-3 px-4 font-mono text-xs text-[#635347]">{u.email}</td>
                <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{u.role}</td>
                <td className="py-3 px-4 text-xs capitalize text-[#635347]">{u.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Audit Log Stream */}
      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-x-auto">
        <div className="px-6 py-4 border-b border-[#E5DBCC]">
          <h3 className="text-sm font-semibold text-[#2B211A]">
            Immutable Audit Logs (Latest {auditLogs.length})
          </h3>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
              <th className="py-3 px-4">Action</th>
              <th className="py-3 px-4">Actor</th>
              <th className="py-3 px-4">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EDE4D6]">
            {auditLogs.map((log) => (
              <tr key={log.id}>
                <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{log.action}</td>
                <td className="py-3 px-4 font-mono text-xs text-[#635347]">{log.actorEmail}</td>
                <td className="py-3 px-4 text-xs text-[#2B211A]">{log.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
