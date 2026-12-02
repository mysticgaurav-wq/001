import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Archive, Edit2, Plus, RotateCcw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { categoriesRepo, subcategoriesRepo } from '../../services/firestoreRepos';
import { SELLING_UNITS, slugify } from '../../shared/validation';
import {
  type Category,
  type SellingUnit,
  type Subcategory,
} from '../../types/domain';

export function CategoriesView() {
  const { firebaseUser } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Category Form State
  const [showCatForm, setShowCatForm] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catName, setCatName] = useState('');
  const [catNameHi, setCatNameHi] = useState('');
  const [catSlug, setCatSlug] = useState('');
  const [catUnit, setCatUnit] = useState<SellingUnit>('roll');
  const [catDesc, setCatDesc] = useState('');

  // Subcategory Form State
  const [showSubForm, setShowSubForm] = useState(false);
  const [editingSub, setEditingSub] = useState<Subcategory | null>(null);
  const [subName, setSubName] = useState('');
  const [subNameHi, setSubNameHi] = useState('');
  const [subSlug, setSubSlug] = useState('');
  const [subDesc, setSubDesc] = useState('');

  const actor = useMemo(
    () =>
      firebaseUser?.email
        ? { uid: firebaseUser.uid, email: firebaseUser.email }
        : null,
    [firebaseUser],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cats, subs] = await Promise.all([
        categoriesRepo.list(true),
        subcategoriesRepo.listByCategory(),
      ]);
      setCategories(cats);
      setSubcategories(subs);
      setSelectedCategoryId((prev) => prev ?? cats[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load categories.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openNewCategory = () => {
    setEditingCat(null);
    setCatName('');
    setCatNameHi('');
    setCatSlug('');
    setCatUnit('roll');
    setCatDesc('');
    setShowCatForm(true);
    setError(null);
  };

  const openEditCategory = (cat: Category) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatNameHi(cat.nameHi ?? '');
    setCatSlug(cat.slug);
    setCatUnit(cat.defaultSellingUnit);
    setCatDesc(cat.description ?? '');
    setShowCatForm(true);
    setError(null);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const payload = {
        name: catName,
        nameHi: catNameHi || null,
        slug: catSlug || slugify(catName),
        description: catDesc || null,
        defaultSellingUnit: catUnit,
        sortOrder: editingCat ? editingCat.sortOrder : categories.length + 1,
        isArchived: editingCat ? editingCat.isArchived : false,
      };
      if (editingCat) {
        await categoriesRepo.update(editingCat.id, payload, actor);
        setFeedback(`Updated category "${catName}".`);
      } else {
        const newId = await categoriesRepo.create(payload, actor);
        setSelectedCategoryId(newId);
        setFeedback(`Created category "${catName}".`);
      }
      setShowCatForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedDefaults = async () => {
    if (!actor) return;
    setSaving(true);
    setError(null);
    try {
      const count = await categoriesRepo.initializeDefaults(actor);
      setFeedback(
        count > 0
          ? `Initialized ${count} configurable categories in Firestore.`
          : 'All 9 starter categories already exist.',
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize categories.');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveCategory = async (index: number, direction: -1 | 1) => {
    if (!actor) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= categories.length) return;
    setSaving(true);
    try {
      await categoriesRepo.swapOrder(categories[index], categories[targetIdx], actor);
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveCategory = async (cat: Category) => {
    if (!actor) return;
    setSaving(true);
    try {
      await categoriesRepo.toggleArchive(cat, actor);
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const selectedCategory = categories.find((c) => c.id === selectedCategoryId) ?? null;
  const filteredSubcategories = subcategories.filter(
    (s) => s.categoryId === selectedCategoryId,
  );

  const openNewSubcategory = () => {
    setEditingSub(null);
    setSubName('');
    setSubNameHi('');
    setSubSlug('');
    setSubDesc('');
    setShowSubForm(true);
    setError(null);
  };

  const openEditSubcategory = (sub: Subcategory) => {
    setEditingSub(sub);
    setSubName(sub.name);
    setSubNameHi(sub.nameHi ?? '');
    setSubSlug(sub.slug);
    setSubDesc(sub.description ?? '');
    setShowSubForm(true);
    setError(null);
  };

  const handleSaveSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !selectedCategoryId) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        categoryId: selectedCategoryId,
        name: subName,
        nameHi: subNameHi || null,
        slug: subSlug || slugify(subName),
        description: subDesc || null,
        sortOrder: editingSub ? editingSub.sortOrder : filteredSubcategories.length + 1,
        isArchived: editingSub ? editingSub.isArchived : false,
      };
      if (editingSub) {
        await subcategoriesRepo.update(editingSub.id, payload, actor);
        setFeedback(`Updated subcategory "${subName}".`);
      } else {
        await subcategoriesRepo.create(payload, actor);
        setFeedback(`Created subcategory "${subName}".`);
      }
      setShowSubForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save subcategory.');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveSubcategory = async (index: number, direction: -1 | 1) => {
    if (!actor) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= filteredSubcategories.length) return;
    setSaving(true);
    try {
      await subcategoriesRepo.swapOrder(
        filteredSubcategories[index],
        filteredSubcategories[targetIdx],
        actor,
      );
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9A7944] mb-1">
            Configurable Firestore Taxonomy
          </p>
          <h2 className="text-3xl font-semibold text-[#2B211A]">
            Category & Subcategory Manager
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSeedDefaults()}
            className="px-3.5 py-2 text-xs font-medium text-[#635347] bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg hover:bg-[#F3ECE1] transition-colors cursor-pointer whitespace-nowrap"
          >
            Initialize 9 Starter Categories
          </button>
          <button
            type="button"
            onClick={openNewCategory}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#D9BE8F]" />
            <span>New Category</span>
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

      {showCatForm && (
        <form
          onSubmit={(e) => void handleSaveCategory(e)}
          className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-[#2B211A]">
            {editingCat ? `Edit Category: ${editingCat.name}` : 'Create Category'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="cat-name" className="block text-xs font-medium text-[#635347] mb-1">
                Name (English) *
              </label>
              <input
                id="cat-name"
                required
                value={catName}
                onChange={(e) => {
                  setCatName(e.target.value);
                  if (!editingCat) setCatSlug(slugify(e.target.value));
                }}
                placeholder="e.g., Acoustic Wall Panels"
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cat-name-hi" className="block text-xs font-medium text-[#635347] mb-1">
                Name (Hindi, optional)
              </label>
              <input
                id="cat-name-hi"
                value={catNameHi}
                onChange={(e) => setCatNameHi(e.target.value)}
                placeholder="उदा. वॉल पैनल"
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cat-slug" className="block text-xs font-medium text-[#635347] mb-1">
                URL Slug *
              </label>
              <input
                id="cat-slug"
                required
                value={catSlug}
                onChange={(e) => setCatSlug(slugify(e.target.value))}
                placeholder="acoustic-wall-panels"
                className="w-full px-3 py-2 text-sm font-mono bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="cat-unit" className="block text-xs font-medium text-[#635347] mb-1">
                Default Selling Unit *
              </label>
              <select
                id="cat-unit"
                value={catUnit}
                onChange={(e) => setCatUnit(e.target.value as SellingUnit)}
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              >
                {SELLING_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label htmlFor="cat-desc" className="block text-xs font-medium text-[#635347] mb-1">
                Description
              </label>
              <input
                id="cat-desc"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                placeholder="Brief material scope for catalogue administrators"
                className="w-full px-3 py-2 text-sm bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving…' : 'Save Category'}
            </button>
            <button
              type="button"
              onClick={() => setShowCatForm(false)}
              className="px-4 py-2 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg hover:bg-[#EAE0D0] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Categories Table */}
        <section className="lg:col-span-7 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5DBCC] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#2B211A]">
              Categories ({categories.length})
            </h3>
            <span className="text-xs text-[#8A796B]">Ordered by sortOrder</span>
          </div>

          {loading ? (
            <div className="p-6 text-sm text-[#8A796B]">Loading categories…</div>
          ) : categories.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#8A796B]">
              No categories in Firestore yet. Click &ldquo;Initialize 9 Starter Categories&rdquo; or
              create a custom category above.
            </div>
          ) : (
            <div className="divide-y divide-[#EDE4D6]">
              {categories.map((cat, idx) => {
                const isSelected = cat.id === selectedCategoryId;
                const subCount = subcategories.filter((s) => s.categoryId === cat.id).length;
                return (
                  <div
                    key={cat.id}
                    className={`px-5 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-[#F6EFE2]' : 'hover:bg-[#FAF7F2]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-[#8A796B] tabular-nums">
                          {String(cat.sortOrder).padStart(2, '0')}
                        </span>
                        <span
                          className={`text-sm font-medium truncate ${
                            cat.isArchived ? 'line-through text-[#8A796B]' : 'text-[#2B211A]'
                          }`}
                        >
                          {cat.name}
                        </span>
                        {cat.nameHi && (
                          <span className="text-xs text-[#8A796B] truncate">· {cat.nameHi}</span>
                        )}
                      </div>
                      <p className="text-xs text-[#8A796B] mt-0.5 font-mono">
                        /{cat.slug} · unit: {cat.defaultSellingUnit} · {subCount} sub
                        {cat.isArchived ? ' · Archived' : ''}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={saving || idx === 0}
                        onClick={() => void handleMoveCategory(idx, -1)}
                        aria-label={`Move ${cat.name} up`}
                        className="p-2 rounded text-[#635347] hover:bg-[#EAE0D0] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving || idx === categories.length - 1}
                        onClick={() => void handleMoveCategory(idx, 1)}
                        aria-label={`Move ${cat.name} down`}
                        className="p-2 rounded text-[#635347] hover:bg-[#EAE0D0] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditCategory(cat)}
                        aria-label={`Edit ${cat.name}`}
                        className="p-2 rounded text-[#635347] hover:bg-[#EAE0D0] cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleArchiveCategory(cat)}
                        aria-label={cat.isArchived ? `Restore ${cat.name}` : `Archive ${cat.name}`}
                        className="p-2 rounded text-[#635347] hover:bg-[#EAE0D0] cursor-pointer"
                      >
                        {cat.isArchived ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Subcategories Panel */}
        <section className="lg:col-span-5 bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#E5DBCC] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#2B211A] truncate">
                {selectedCategory ? `Subcategories · ${selectedCategory.name}` : 'Subcategories'}
              </h3>
              <p className="text-xs text-[#8A796B]">
                Parent existence verified by Firestore rules
              </p>
            </div>
            {selectedCategory && (
              <button
                type="button"
                onClick={openNewSubcategory}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#2B211A] bg-[#F3ECE1] border border-[#E5DBCC] rounded-lg hover:bg-[#EAE0D0] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            )}
          </div>

          {showSubForm && selectedCategory && (
            <form
              onSubmit={(e) => void handleSaveSubcategory(e)}
              className="p-5 border-b border-[#E5DBCC] bg-[#FAF7F2] space-y-3"
            >
              <p className="text-xs font-semibold text-[#2B211A]">
                {editingSub ? `Edit Subcategory` : `New Subcategory under ${selectedCategory.name}`}
              </p>
              <div>
                <label htmlFor="sub-name" className="block text-xs text-[#635347] mb-1">
                  Name (English) *
                </label>
                <input
                  id="sub-name"
                  required
                  value={subName}
                  onChange={(e) => {
                    setSubName(e.target.value);
                    if (!editingSub) setSubSlug(slugify(e.target.value));
                  }}
                  placeholder="e.g., Grasscloth Textured"
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sub-hi" className="block text-xs text-[#635347] mb-1">
                    Name (Hindi)
                  </label>
                  <input
                    id="sub-hi"
                    value={subNameHi}
                    onChange={(e) => setSubNameHi(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="sub-slug" className="block text-xs text-[#635347] mb-1">
                    Slug *
                  </label>
                  <input
                    id="sub-slug"
                    required
                    value={subSlug}
                    onChange={(e) => setSubSlug(slugify(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setShowSubForm(false)}
                  className="px-3.5 py-2 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!selectedCategory ? (
            <div className="p-8 text-center text-sm text-[#8A796B]">
              Select a category on the left to manage its subcategories.
            </div>
          ) : filteredSubcategories.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#8A796B]">
              No subcategories defined for {selectedCategory.name} yet.
            </div>
          ) : (
            <div className="divide-y divide-[#EDE4D6]">
              {filteredSubcategories.map((sub, idx) => (
                <div
                  key={sub.id}
                  className="px-5 py-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#2B211A] truncate">
                      {sub.name}
                      {sub.nameHi ? ` · ${sub.nameHi}` : ''}
                    </p>
                    <p className="text-xs font-mono text-[#8A796B]">/{sub.slug}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={saving || idx === 0}
                      onClick={() => void handleMoveSubcategory(idx, -1)}
                      aria-label={`Move subcategory ${sub.name} up`}
                      className="p-1.5 rounded text-[#635347] hover:bg-[#EAE0D0] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={saving || idx === filteredSubcategories.length - 1}
                      onClick={() => void handleMoveSubcategory(idx, 1)}
                      aria-label={`Move subcategory ${sub.name} down`}
                      className="p-1.5 rounded text-[#635347] hover:bg-[#EAE0D0] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditSubcategory(sub)}
                      aria-label={`Edit subcategory ${sub.name}`}
                      className="p-1.5 rounded text-[#635347] hover:bg-[#EAE0D0] cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
