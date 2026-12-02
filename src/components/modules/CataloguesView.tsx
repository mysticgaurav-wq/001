import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  brandsRepo,
  cataloguesRepo,
  categoriesRepo,
  suppliersRepo,
} from '../../services/firestoreRepos';
import {
  type Brand,
  type Catalogue,
  type CatalogueStatus,
  type Category,
  type Supplier,
} from '../../types/domain';

export function CataloguesView() {
  const { firebaseUser } = useAuth();
  const [catalogues, setCatalogues] = useState<Catalogue[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Catalogue | null>(null);

  const [form, setForm] = useState({
    title: '',
    code: '',
    supplierId: '',
    brandId: '',
    categoryId: '',
    editionYear: String(new Date().getFullYear()),
    pageCount: '',
    sourcePdfStoragePath: '',
    status: 'draft' as CatalogueStatus,
    notes: '',
  });

  const actor = useMemo(
    () => (firebaseUser?.email ? { uid: firebaseUser.uid, email: firebaseUser.email } : null),
    [firebaseUser],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catlgs, sups, brds, cats] = await Promise.all([
        cataloguesRepo.list(50),
        suppliersRepo.list(100),
        brandsRepo.list(100),
        categoriesRepo.list(false),
      ]);
      setCatalogues(catlgs);
      setSuppliers(sups);
      setBrands(brds);
      setCategories(cats);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load catalogues.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openNew = () => {
    setEditing(null);
    setForm({
      title: '',
      code: '',
      supplierId: '',
      brandId: '',
      categoryId: '',
      editionYear: String(new Date().getFullYear()),
      pageCount: '',
      sourcePdfStoragePath: '',
      status: 'draft',
      notes: '',
    });
    setShowForm(true);
  };

  const openEdit = (c: Catalogue) => {
    setEditing(c);
    setForm({
      title: c.title,
      code: c.code,
      supplierId: c.supplierId ?? '',
      brandId: c.brandId ?? '',
      categoryId: c.categoryId ?? '',
      editionYear: c.editionYear ? String(c.editionYear) : '',
      pageCount: c.pageCount !== null ? String(c.pageCount) : '',
      sourcePdfStoragePath: c.sourcePdfStoragePath ?? '',
      status: c.status,
      notes: c.notes ?? '',
    });
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: form.title,
        code: form.code.toUpperCase(),
        supplierId: form.supplierId || null,
        brandId: form.brandId || null,
        categoryId: form.categoryId || null,
        editionYear: form.editionYear ? Number(form.editionYear) : null,
        pageCount: form.pageCount ? Number(form.pageCount) : null,
        sourcePdfStoragePath: form.sourcePdfStoragePath || null,
        status: form.status,
        notes: form.notes || null,
      };
      if (editing) {
        await cataloguesRepo.update(editing.id, payload, actor);
      } else {
        await cataloguesRepo.create(payload, actor);
      }
      setShowForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save catalogue.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9A7944] mb-1">
            Supplier Catalogue Metadata · Automated PDF Parsing Scheduled in Phase 1B
          </p>
          <h2 className="text-3xl font-semibold text-[#2B211A]">Catalogue Manager</h2>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 text-[#D9BE8F]" />
          <span>Register Catalogue</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-[#2B211A]">
            {editing ? `Edit Catalogue: ${editing.title}` : 'Register Supplier Catalogue Metadata'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label htmlFor="catlg-title" className="block text-xs text-[#635347] mb-1">
                Catalogue Title *
              </label>
              <input
                id="catlg-title"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g., Atelier Linen Collection Vol. IV"
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="catlg-code" className="block text-xs text-[#635347] mb-1">
                Catalogue Code *
              </label>
              <input
                id="catlg-code"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="CAT-LINEN-2026"
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="catlg-sup" className="block text-xs text-[#635347] mb-1">
                Supplier
              </label>
              <select
                id="catlg-sup"
                value={form.supplierId}
                onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="">None</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="catlg-brd" className="block text-xs text-[#635347] mb-1">
                Brand
              </label>
              <select
                id="catlg-brd"
                value={form.brandId}
                onChange={(e) => setForm({ ...form, brandId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="">None</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="catlg-cat" className="block text-xs text-[#635347] mb-1">
                Primary Category
              </label>
              <select
                id="catlg-cat"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="">Mixed / Multiple</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="catlg-year" className="block text-xs text-[#635347] mb-1">
                Edition Year
              </label>
              <input
                id="catlg-year"
                type="number"
                value={form.editionYear}
                onChange={(e) => setForm({ ...form, editionYear: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="catlg-pages" className="block text-xs text-[#635347] mb-1">
                Page Count
              </label>
              <input
                id="catlg-pages"
                type="number"
                value={form.pageCount}
                onChange={(e) => setForm({ ...form, pageCount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="catlg-status" className="block text-xs text-[#635347] mb-1">
                Status
              </label>
              <select
                id="catlg-status"
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as CatalogueStatus })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Catalogue'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-x-auto">
        {loading ? (
          <div className="p-8 text-sm text-[#8A796B]">Loading catalogues…</div>
        ) : catalogues.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8A796B]">
            No supplier catalogues registered yet. Register a catalogue record to link products
            and source PDF page numbers.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Supplier / Brand</th>
                <th className="py-3 px-4 text-right">Year</th>
                <th className="py-3 px-4 text-right">Pages</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE4D6] text-sm">
              {catalogues.map((c) => {
                const sup = suppliers.find((s) => s.id === c.supplierId);
                const brd = brands.find((b) => b.id === c.brandId);
                return (
                  <tr key={c.id} className="hover:bg-[#FAF7F2]">
                    <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{c.code}</td>
                    <td className="py-3 px-4 font-medium text-[#2B211A]">{c.title}</td>
                    <td className="py-3 px-4 text-xs text-[#635347]">
                      {[sup?.name, brd?.name].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {c.editionYear ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {c.pageCount ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-xs capitalize text-[#635347]">{c.status}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        aria-label={`Edit catalogue ${c.title}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#635347] hover:text-[#2B211A] hover:bg-[#EAE0D0] rounded cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
