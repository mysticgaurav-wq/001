import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { brandsRepo, suppliersRepo } from '../../services/firestoreRepos';
import { type Brand, type Supplier } from '../../types/domain';

export function SuppliersBrandsView() {
  const { firebaseUser } = useAuth();
  const [tab, setTab] = useState<'suppliers' | 'brands'>('suppliers');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Supplier form
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supForm, setSupForm] = useState({
    name: '',
    code: '',
    contactPerson: '',
    phone: '',
    email: '',
    gstin: '',
    city: '',
    state: '',
    paymentTerms: '',
    notes: '',
    isArchived: false,
  });

  // Brand form
  const [showBrandForm, setShowBrandForm] = useState(false);
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);
  const [brandForm, setBrandForm] = useState({
    name: '',
    code: '',
    originCountry: '',
    website: '',
    defaultSupplierId: '',
    description: '',
    isArchived: false,
  });

  const actor = useMemo(
    () => (firebaseUser?.email ? { uid: firebaseUser.uid, email: firebaseUser.email } : null),
    [firebaseUser],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [supList, brandList] = await Promise.all([
        suppliersRepo.list(100),
        brandsRepo.list(100),
      ]);
      setSuppliers(supList);
      setBrands(brandList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load suppliers and brands.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openNewSupplier = () => {
    setEditingSupplier(null);
    setSupForm({
      name: '',
      code: '',
      contactPerson: '',
      phone: '',
      email: '',
      gstin: '',
      city: '',
      state: '',
      paymentTerms: '',
      notes: '',
      isArchived: false,
    });
    setShowSupplierForm(true);
    setError(null);
  };

  const openEditSupplier = (s: Supplier) => {
    setEditingSupplier(s);
    setSupForm({
      name: s.name,
      code: s.code,
      contactPerson: s.contactPerson ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      gstin: s.gstin ?? '',
      city: s.city ?? '',
      state: s.state ?? '',
      paymentTerms: s.paymentTerms ?? '',
      notes: s.notes ?? '',
      isArchived: s.isArchived,
    });
    setShowSupplierForm(true);
    setError(null);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const payload = {
        ...supForm,
        code: supForm.code.toUpperCase(),
        contactPerson: supForm.contactPerson || null,
        phone: supForm.phone || null,
        email: supForm.email || null,
        gstin: supForm.gstin || null,
        city: supForm.city || null,
        state: supForm.state || null,
        paymentTerms: supForm.paymentTerms || null,
        notes: supForm.notes || null,
      };
      if (editingSupplier) {
        await suppliersRepo.update(editingSupplier.id, payload, actor);
        setFeedback(`Updated supplier "${supForm.name}".`);
      } else {
        await suppliersRepo.create(payload, actor);
        setFeedback(`Created supplier "${supForm.name}".`);
      }
      setShowSupplierForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const openNewBrand = () => {
    setEditingBrand(null);
    setBrandForm({
      name: '',
      code: '',
      originCountry: '',
      website: '',
      defaultSupplierId: '',
      description: '',
      isArchived: false,
    });
    setShowBrandForm(true);
    setError(null);
  };

  const openEditBrand = (b: Brand) => {
    setEditingBrand(b);
    setBrandForm({
      name: b.name,
      code: b.code,
      originCountry: b.originCountry ?? '',
      website: b.website ?? '',
      defaultSupplierId: b.defaultSupplierId ?? '',
      description: b.description ?? '',
      isArchived: b.isArchived,
    });
    setShowBrandForm(true);
    setError(null);
  };

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const payload = {
        ...brandForm,
        code: brandForm.code.toUpperCase(),
        originCountry: brandForm.originCountry || null,
        website: brandForm.website || null,
        defaultSupplierId: brandForm.defaultSupplierId || null,
        description: brandForm.description || null,
      };
      if (editingBrand) {
        await brandsRepo.update(editingBrand.id, payload, actor);
        setFeedback(`Updated brand "${brandForm.name}".`);
      } else {
        await brandsRepo.create(payload, actor);
        setFeedback(`Created brand "${brandForm.name}".`);
      }
      setShowBrandForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save brand.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9A7944] mb-1">
            Private Commercial Directory & Public Brands
          </p>
          <h2 className="text-3xl font-semibold text-[#2B211A]">Suppliers & Brands</h2>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex p-1 bg-[#F3ECE1] border border-[#E5DBCC] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('suppliers')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'suppliers'
                  ? 'bg-[#FFFDF9] text-[#2B211A]'
                  : 'text-[#635347] hover:text-[#2B211A]'
              }`}
            >
              Suppliers ({suppliers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('brands')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'brands'
                  ? 'bg-[#FFFDF9] text-[#2B211A]'
                  : 'text-[#635347] hover:text-[#2B211A]'
              }`}
            >
              Brands ({brands.length})
            </button>
          </div>

          <button
            type="button"
            onClick={tab === 'suppliers' ? openNewSupplier : openNewBrand}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#D9BE8F]" />
            <span>{tab === 'suppliers' ? 'Add Supplier' : 'Add Brand'}</span>
          </button>
        </div>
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

      {tab === 'suppliers' && showSupplierForm && (
        <form
          onSubmit={(e) => void handleSaveSupplier(e)}
          className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-[#2B211A]">
              {editingSupplier ? `Edit Supplier: ${editingSupplier.name}` : 'New Confidential Supplier'}
            </h3>
            <span className="text-xs text-[#8A796B]">Stored in admin-only /suppliers collection</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="sup-name" className="block text-xs text-[#635347] mb-1">
                Supplier Name *
              </label>
              <input
                id="sup-name"
                required
                value={supForm.name}
                onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-code" className="block text-xs text-[#635347] mb-1">
                Supplier Code *
              </label>
              <input
                id="sup-code"
                required
                placeholder="SUP-DEL-01"
                value={supForm.code}
                onChange={(e) => setSupForm({ ...supForm, code: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-contact" className="block text-xs text-[#635347] mb-1">
                Contact Person
              </label>
              <input
                id="sup-contact"
                value={supForm.contactPerson}
                onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-phone" className="block text-xs text-[#635347] mb-1">
                Phone
              </label>
              <input
                id="sup-phone"
                value={supForm.phone}
                onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-email" className="block text-xs text-[#635347] mb-1">
                Email
              </label>
              <input
                id="sup-email"
                type="email"
                value={supForm.email}
                onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-gstin" className="block text-xs text-[#635347] mb-1">
                GSTIN
              </label>
              <input
                id="sup-gstin"
                value={supForm.gstin}
                onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-city" className="block text-xs text-[#635347] mb-1">
                City
              </label>
              <input
                id="sup-city"
                value={supForm.city}
                onChange={(e) => setSupForm({ ...supForm, city: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-state" className="block text-xs text-[#635347] mb-1">
                State
              </label>
              <input
                id="sup-state"
                value={supForm.state}
                onChange={(e) => setSupForm({ ...supForm, state: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sup-terms" className="block text-xs text-[#635347] mb-1">
                Payment Terms
              </label>
              <input
                id="sup-terms"
                placeholder="e.g., 30 days net"
                value={supForm.paymentTerms}
                onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Supplier'}
            </button>
            <button
              type="button"
              onClick={() => setShowSupplierForm(false)}
              className="px-4 py-2 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {tab === 'brands' && showBrandForm && (
        <form
          onSubmit={(e) => void handleSaveBrand(e)}
          className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-[#2B211A]">
            {editingBrand ? `Edit Brand: ${editingBrand.name}` : 'New Interior Brand'}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="brd-name" className="block text-xs text-[#635347] mb-1">
                Brand Name *
              </label>
              <input
                id="brd-name"
                required
                value={brandForm.name}
                onChange={(e) => setBrandForm({ ...brandForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="brd-code" className="block text-xs text-[#635347] mb-1">
                Brand Code *
              </label>
              <input
                id="brd-code"
                required
                placeholder="BRD-MILAN"
                value={brandForm.code}
                onChange={(e) => setBrandForm({ ...brandForm, code: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="brd-origin" className="block text-xs text-[#635347] mb-1">
                Country of Origin
              </label>
              <input
                id="brd-origin"
                value={brandForm.originCountry}
                onChange={(e) => setBrandForm({ ...brandForm, originCountry: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="brd-supplier" className="block text-xs text-[#635347] mb-1">
                Default Supplier
              </label>
              <select
                id="brd-supplier"
                value={brandForm.defaultSupplierId}
                onChange={(e) => setBrandForm({ ...brandForm, defaultSupplierId: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                <option value="">None linked</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="brd-website" className="block text-xs text-[#635347] mb-1">
                Website URL
              </label>
              <input
                id="brd-website"
                type="url"
                placeholder="https://example.com"
                value={brandForm.website}
                onChange={(e) => setBrandForm({ ...brandForm, website: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Brand'}
            </button>
            <button
              type="button"
              onClick={() => setShowBrandForm(false)}
              className="px-4 py-2 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Tables */}
      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-x-auto">
        {loading ? (
          <div className="p-8 text-sm text-[#8A796B]">Loading records from Firestore…</div>
        ) : tab === 'suppliers' ? (
          suppliers.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#8A796B]">
              No suppliers registered yet. Add your first interior material supplier above.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Supplier Name</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">GSTIN</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D6] text-sm">
                {suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-[#FAF7F2]">
                    <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{s.code}</td>
                    <td className="py-3 px-4 font-medium text-[#2B211A]">{s.name}</td>
                    <td className="py-3 px-4 text-xs text-[#635347]">
                      {s.contactPerson || '—'}
                      {s.phone ? ` · ${s.phone}` : ''}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#635347]">
                      {[s.city, s.state].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#635347]">
                      {s.gstin || '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditSupplier(s)}
                        aria-label={`Edit supplier ${s.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#635347] hover:text-[#2B211A] hover:bg-[#EAE0D0] rounded cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : brands.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8A796B]">
            No brands registered yet. Add your first interior decor brand above.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Brand Name</th>
                <th className="py-3 px-4">Origin</th>
                <th className="py-3 px-4">Default Supplier</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE4D6] text-sm">
              {brands.map((b) => {
                const sup = suppliers.find((s) => s.id === b.defaultSupplierId);
                return (
                  <tr key={b.id} className="hover:bg-[#FAF7F2]">
                    <td className="py-3 px-4 font-mono text-xs text-[#9A7944]">{b.code}</td>
                    <td className="py-3 px-4 font-medium text-[#2B211A]">{b.name}</td>
                    <td className="py-3 px-4 text-xs text-[#635347]">{b.originCountry || '—'}</td>
                    <td className="py-3 px-4 text-xs text-[#635347]">
                      {sup ? `${sup.name} (${sup.code})` : '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditBrand(b)}
                        aria-label={`Edit brand ${b.name}`}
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
