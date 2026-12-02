import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';
import { FIREBASE_META } from '../../firebase';
import {
  adminsRepo,
  auditLogsRepo,
  settingsRepo,
  usersRepo,
  type AdminAllowlistEntry,
} from '../../services/firestoreRepos';
import { type AuditLog, type Locale, type UserProfile, type UserRole } from '../../types/domain';

export function SettingsView() {
  const { firebaseUser, role, isSuperAdmin, serverVerified, connectionStatus } = useAuth();
  const { setLocale } = useLocale();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminAllowlistEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [existsAlready, setExistsAlready] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [newAdminForm, setNewAdminForm] = useState({
    uid: '',
    email: '',
    role: 'catalogue_admin' as Exclude<UserRole, 'viewer'>,
  });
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
      const [cfg, userList, logs, adminList] = await Promise.all([
        settingsRepo.getStudioSettings(),
        usersRepo.listUsers(25),
        auditLogsRepo.listRecent(25),
        isSuperAdmin ? adminsRepo.list(50).catch(() => []) : Promise.resolve([]),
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
      setAdmins(adminList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !isSuperAdmin) return;
    setSavingAdmin(true);
    setError(null);
    setFeedback(null);
    try {
      await adminsRepo.grantAdmin(newAdminForm, actor);
      setNewAdminForm({ uid: '', email: '', role: 'catalogue_admin' });
      setFeedback('Trusted administrator UID record saved to Firestore (/admins).');
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save administrator UID.');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleToggleAdminActive = async (entry: AdminAllowlistEntry) => {
    if (!actor || !isSuperAdmin || entry.uid === actor.uid) return;
    setError(null);
    setFeedback(null);
    try {
      await adminsRepo.setActive(entry.uid, !entry.active, actor);
      setFeedback(
        `${entry.active ? 'Deactivated' : 'Activated'} administrator UID ${entry.uid}.`,
      );
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update administrator status.');
    }
  };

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

      {/* Trusted Admin UIDs Table (Super Admin Only) */}
      {isSuperAdmin && (
        <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5DBCC]">
            <h3 className="text-sm font-semibold text-[#2B211A]">
              Trusted Administrator UIDs (/admins · {admins.length})
            </h3>
            <p className="text-xs text-[#8A796B] mt-0.5">
              All Firestore, Storage, and server API authorization checks verify active UID records
              in this collection.
            </p>
          </div>
          <form
            onSubmit={(e) => void handleGrantAdmin(e)}
            className="px-6 py-4 bg-[#FAF7F2] border-b border-[#E5DBCC] grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4">
              <label htmlFor="admin-uid" className="block text-xs text-[#635347] mb-1">
                Firebase UID
              </label>
              <input
                id="admin-uid"
                type="text"
                required
                value={newAdminForm.uid}
                onChange={(e) => setNewAdminForm({ ...newAdminForm, uid: e.target.value })}
                placeholder="Paste verified user UID"
                className="w-full px-3 py-2 text-xs font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div className="md:col-span-4">
              <label htmlFor="admin-email" className="block text-xs text-[#635347] mb-1">
                Verified Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={newAdminForm.email}
                onChange={(e) => setNewAdminForm({ ...newAdminForm, email: e.target.value })}
                placeholder="admin@domain.com"
                className="w-full px-3 py-2 text-xs font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="admin-role" className="block text-xs text-[#635347] mb-1">
                Role
              </label>
              <select
                id="admin-role"
                value={newAdminForm.role}
                onChange={(e) =>
                  setNewAdminForm({
                    ...newAdminForm,
                    role: e.target.value as Exclude<UserRole, 'viewer'>,
                  })
                }
                className="w-full px-3 py-2 text-xs bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
              >
                <option value="super_admin">super_admin</option>
                <option value="catalogue_admin">catalogue_admin</option>
                <option value="reviewer">reviewer</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={savingAdmin}
                className="w-full px-3 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] disabled:opacity-60 cursor-pointer"
              >
                {savingAdmin ? 'Saving…' : 'Grant UID'}
              </button>
            </div>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                  <th className="py-3 px-4">UID</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D6]">
                {admins.map((a) => (
                  <tr key={a.uid}>
                    <td className="py-3 px-4 font-mono text-xs text-[#2B211A]">{a.uid}</td>
                    <td className="py-3 px-4 font-mono text-xs text-[#635347]">{a.email}</td>
                    <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{a.role}</td>
                    <td className="py-3 px-4 text-xs text-[#635347]">
                      {a.active ? 'Active' : 'Inactive'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {a.uid !== actor?.uid ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleAdminActive(a)}
                          className="text-xs font-medium text-[#635347] hover:text-[#2B211A] underline cursor-pointer"
                        >
                          {a.active ? 'Deactivate' : 'Activate'}
                        </button>
                      ) : (
                        <span className="text-xs text-[#8A796B]">Current session</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
