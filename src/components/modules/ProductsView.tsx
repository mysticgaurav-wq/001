import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DocumentSnapshot } from 'firebase/firestore';
import { ChevronLeft, ChevronRight, Edit2, Lock, Plus, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  brandsRepo,
  cataloguesRepo,
  categoriesRepo,
  productsRepo,
  subcategoriesRepo,
  suppliersRepo,
} from '../../services/firestoreRepos';
import {
  calculateNetMargin,
  MEASUREMENT_UNITS,
  normalizeSearchTags,
  PRODUCT_STATUSES,
  SELLING_UNITS,
} from '../../shared/validation';
import { hasPermission } from '../../shared/rbac';
import {
  type Brand,
  type Catalogue,
  type Category,
  type MeasurementUnit,
  type Product,
  type ProductStatus,
  type ProductVariant,
  type SellingUnit,
  type Subcategory,
  type Supplier,
} from '../../types/domain';

interface ProductFormState {
  sku: string;
  supplierProductCode: string;
  name: string;
  description: string;
  categoryId: string;
  subcategoryId: string;
  brandId: string;
  supplierId: string;
  catalogueId: string;
  sourcePdfPageNumber: string;
  primaryImageRef: string;
  additionalImageRefsText: string;
  colour: string;
  designPattern: string;
  material: string;
  width: string;
  height: string;
  length: string;
  thickness: string;
  coverageArea: string;
  measurementUnit: MeasurementUnit | '';
  sellingUnit: SellingUnit;
  sellingPrice: string;
  mrp: string;
  gstRate: string;
  stockQuantity: string;
  minOrderQuantity: string;
  searchTagsText: string;
  status: ProductStatus;
  // Isolated confidential pricing fields (/products/{id}/privatePricing/pricing)
  purchasePrice: string;
  currency: 'INR' | 'USD' | 'EUR';
  supplierDiscountPercent: string;
  confidentialNotes: string;
}

const EMPTY_FORM: ProductFormState = {
  sku: '',
  supplierProductCode: '',
  name: '',
  description: '',
  categoryId: '',
  subcategoryId: '',
  brandId: '',
  supplierId: '',
  catalogueId: '',
  sourcePdfPageNumber: '',
  primaryImageRef: '',
  additionalImageRefsText: '',
  colour: '',
  designPattern: '',
  material: '',
  width: '',
  height: '',
  length: '',
  thickness: '',
  coverageArea: '',
  measurementUnit: '',
  sellingUnit: 'roll',
  sellingPrice: '',
  mrp: '',
  gstRate: '18',
  stockQuantity: '',
  minOrderQuantity: '1',
  searchTagsText: '',
  status: 'draft',
  purchasePrice: '',
  currency: 'INR',
  supplierDiscountPercent: '',
  confidentialNotes: '',
};

const PAGE_SIZE = 15;

export function ProductsView() {
  const { firebaseUser, role } = useAuth();
  const canCreateProduct = hasPermission(role, 'product:create');
  const canUpdateProduct = hasPermission(role, 'product:update');
  const canChangeStatus = hasPermission(role, 'product:status_change');
  const canManageVariants = hasPermission(role, 'product:variant_write');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [catalogues, setCatalogues] = useState<Catalogue[]>([]);

  // Filters & Cursor Pagination
  const [statusFilter, setStatusFilter] = useState<ProductStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [tagSearch, setTagSearch] = useState<string>('');
  const [appliedTag, setAppliedTag] = useState<string>('');
  const [pageIndex, setPageIndex] = useState(0);
  const [cursorStack, setCursorStack] = useState<Array<DocumentSnapshot | null>>([null]);
  const [lastVisible, setLastVisible] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Drawer Editor State
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [hasExistingPricing, setHasExistingPricing] = useState(false);
  const [createIdempotencyKey, setCreateIdempotencyKey] = useState<string>('');
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);

  // Variant sub-records for editing product
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [newVariantSku, setNewVariantSku] = useState('');
  const [newVariantLabel, setNewVariantLabel] = useState('');
  const [newVariantColour, setNewVariantColour] = useState('');

  const actor = useMemo(
    () => (firebaseUser?.email ? { uid: firebaseUser.uid, email: firebaseUser.email } : null),
    [firebaseUser],
  );

  // Load reference lookups once
  useEffect(() => {
    void (async () => {
      try {
        const [cats, subs, brds, sups, catlgs] = await Promise.all([
          categoriesRepo.list(false),
          subcategoriesRepo.listByCategory(),
          brandsRepo.list(100),
          suppliersRepo.list(100),
          cataloguesRepo.list(50),
        ]);
        setCategories(cats);
        setSubcategories(subs);
        setBrands(brds);
        setSuppliers(sups);
        setCatalogues(catlgs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load reference lists.');
      }
    })();
  }, []);

  const loadPage = useCallback(
    async (cursor: DocumentSnapshot | null) => {
      setLoading(true);
      setError(null);
      try {
        const result = await productsRepo.listPaginated({
          status: statusFilter,
          categoryId: categoryFilter,
          brandId: brandFilter,
          searchTag: appliedTag,
          pageSize: PAGE_SIZE,
          cursor,
        });
        setProducts(result.items);
        setLastVisible(result.lastVisible);
        setHasMore(result.hasMore);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch products page.');
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, categoryFilter, brandFilter, appliedTag],
  );

  // Reset pagination whenever filters change
  useEffect(() => {
    setPageIndex(0);
    setCursorStack([null]);
    void loadPage(null);
  }, [loadPage]);

  const handleNextPage = () => {
    if (!hasMore || !lastVisible) return;
    const nextStack = [...cursorStack.slice(0, pageIndex + 1), lastVisible];
    setCursorStack(nextStack);
    setPageIndex(pageIndex + 1);
    void loadPage(lastVisible);
  };

  const handlePrevPage = () => {
    if (pageIndex === 0) return;
    const prevIdx = pageIndex - 1;
    setPageIndex(prevIdx);
    void loadPage(cursorStack[prevIdx] ?? null);
  };

  const openCreateDrawer = () => {
    if (!canCreateProduct) return;
    setEditingProduct(null);
    setHasExistingPricing(false);
    setVariants([]);
    setCreateIdempotencyKey(
      `prd_idem_${Date.now().toString(36)}_${
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
          : Math.random().toString(36).slice(2, 14)
      }`,
    );
    setForm({
      ...EMPTY_FORM,
      categoryId: categories[0]?.id ?? '',
      sellingUnit: categories[0]?.defaultSellingUnit ?? 'roll',
    });
    setError(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = async (product: Product) => {
    setEditingProduct(product);
    setError(null);
    setDrawerOpen(true);
    setForm({
      sku: product.sku,
      supplierProductCode: product.supplierProductCode ?? '',
      name: product.name,
      description: product.description ?? '',
      categoryId: product.categoryId,
      subcategoryId: product.subcategoryId ?? '',
      brandId: product.brandId ?? '',
      supplierId: product.supplierId ?? '',
      catalogueId: product.catalogueId ?? '',
      sourcePdfPageNumber: product.sourcePdfPageNumber ? String(product.sourcePdfPageNumber) : '',
      primaryImageRef: product.primaryImageRef ?? '',
      additionalImageRefsText: (product.additionalImageRefs ?? []).join('\n'),
      colour: product.colour ?? '',
      designPattern: product.designPattern ?? '',
      material: product.material ?? '',
      width: product.width !== null ? String(product.width) : '',
      height: product.height !== null ? String(product.height) : '',
      length: product.length !== null ? String(product.length) : '',
      thickness: product.thickness !== null ? String(product.thickness) : '',
      coverageArea: product.coverageArea !== null ? String(product.coverageArea) : '',
      measurementUnit: product.measurementUnit ?? '',
      sellingUnit: product.sellingUnit,
      sellingPrice: product.sellingPrice !== null ? String(product.sellingPrice) : '',
      mrp: product.mrp !== null ? String(product.mrp) : '',
      gstRate: product.gstRate !== null ? String(product.gstRate) : '',
      stockQuantity: product.stockQuantity !== null ? String(product.stockQuantity) : '',
      minOrderQuantity: product.minOrderQuantity !== null ? String(product.minOrderQuantity) : '',
      searchTagsText: (product.searchTags ?? []).join(', '),
      status: product.status,
      purchasePrice: '',
      currency: 'INR',
      supplierDiscountPercent: '',
      confidentialNotes: '',
    });

    try {
      const [pricing, varList] = await Promise.all([
        productsRepo.getPrivatePricing(product.id),
        productsRepo.listVariants(product.id),
      ]);
      setVariants(varList);
      if (pricing) {
        setHasExistingPricing(true);
        setForm((prev) => ({
          ...prev,
          purchasePrice: pricing.purchasePrice !== null ? String(pricing.purchasePrice) : '',
          currency: pricing.currency,
          supplierDiscountPercent:
            pricing.supplierDiscountPercent !== null ? String(pricing.supplierDiscountPercent) : '',
          confidentialNotes: pricing.confidentialNotes ?? '',
        }));
      } else {
        setHasExistingPricing(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load private pricing or variants.');
    }
  };

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    setError(null);
    setFeedback(null);

    const numOrNull = (val: string) => (val.trim() === '' ? null : Number(val));
    const additionalRefs = form.additionalImageRefsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const productPayload = {
      sku: form.sku.trim(),
      supplierProductCode: form.supplierProductCode || null,
      name: form.name.trim(),
      description: form.description || null,
      categoryId: form.categoryId,
      subcategoryId: form.subcategoryId || null,
      brandId: form.brandId || null,
      supplierId: form.supplierId || null,
      catalogueId: form.catalogueId || null,
      sourcePdfPageNumber: numOrNull(form.sourcePdfPageNumber),
      primaryImageRef: form.primaryImageRef || null,
      additionalImageRefs: additionalRefs,
      colour: form.colour || null,
      designPattern: form.designPattern || null,
      material: form.material || null,
      width: numOrNull(form.width),
      height: numOrNull(form.height),
      length: numOrNull(form.length),
      thickness: numOrNull(form.thickness),
      coverageArea: numOrNull(form.coverageArea),
      measurementUnit: form.measurementUnit ? form.measurementUnit : null,
      sellingUnit: form.sellingUnit,
      sellingPrice: numOrNull(form.sellingPrice),
      mrp: numOrNull(form.mrp),
      gstRate: numOrNull(form.gstRate),
      stockQuantity: numOrNull(form.stockQuantity),
      minOrderQuantity: numOrNull(form.minOrderQuantity),
      searchTags: normalizeSearchTags(form.searchTagsText),
      status: form.status,
    };

    const privatePricingPayload = {
      supplierId: form.supplierId || null,
      purchasePrice: numOrNull(form.purchasePrice),
      currency: form.currency,
      supplierDiscountPercent: numOrNull(form.supplierDiscountPercent),
      confidentialNotes: form.confidentialNotes || null,
    };

    try {
      if (editingProduct) {
        if (!canUpdateProduct && canChangeStatus) {
          await productsRepo.updateStatus(editingProduct.id, form.status);
          setFeedback(`Updated status of ${editingProduct.sku} to ${form.status} via authenticated server API.`);
        } else {
          await productsRepo.updateWithPrivatePricing(
            editingProduct.id,
            productPayload,
            privatePricingPayload,
            hasExistingPricing,
            actor,
          );
          setFeedback(`Updated product ${productPayload.sku} via authenticated server API.`);
        }
      } else {
        await productsRepo.createWithPrivatePricing(
          productPayload,
          privatePricingPayload,
          actor,
          createIdempotencyKey || undefined,
        );
        setFeedback(`Created product ${productPayload.sku} with isolated private pricing via authenticated server API.`);
      }
      setDrawerOpen(false);
      await loadPage(cursorStack[pageIndex] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (product: Product, nextStatus: ProductStatus) => {
    if (!canChangeStatus || nextStatus === product.status) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      await productsRepo.updateStatus(product.id, nextStatus);
      setFeedback(`Updated status of ${product.sku} to ${nextStatus}.`);
      await loadPage(cursorStack[pageIndex] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update product status.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddVariant = async () => {
    if (!actor || !editingProduct || !canManageVariants || !newVariantSku.trim() || !newVariantLabel.trim()) return;
    setSaving(true);
    try {
      await productsRepo.createVariant(
        {
          productId: editingProduct.id,
          variantSku: newVariantSku.trim(),
          label: newVariantLabel.trim(),
          colour: newVariantColour.trim() || null,
          finish: null,
          imageRef: null,
          sellingPrice: null,
          mrp: null,
          stockQuantity: null,
          status: 'draft',
        },
        actor,
      );
      setNewVariantSku('');
      setNewVariantLabel('');
      setNewVariantColour('');
      setVariants(await productsRepo.listVariants(editingProduct.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add variant.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVariant = async (variantId: string) => {
    if (!actor || !editingProduct || !canManageVariants) return;
    setSaving(true);
    try {
      await productsRepo.deleteVariant(editingProduct.id, variantId, actor);
      setVariants(await productsRepo.listVariants(editingProduct.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete variant.');
    } finally {
      setSaving(false);
    }
  };

  const availableSubcategories = subcategories.filter((s) => s.categoryId === form.categoryId);
  const liveMargin = calculateNetMargin(
    form.purchasePrice ? Number(form.purchasePrice) : null,
    form.sellingPrice ? Number(form.sellingPrice) : null,
  );

  const statusTone: Record<ProductStatus, string> = {
    draft: 'text-[#635347]',
    reviewed: 'text-[#A16207]',
    published: 'text-[#2E6F40]',
    archived: 'text-[#8A796B]',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#9A7944] mb-1">
            Cursor-Paginated Firestore Catalogue ({PAGE_SIZE} per page)
          </p>
          <h2 className="text-3xl font-semibold text-[#2B211A]">Product Manager</h2>
        </div>

        <button
          type="button"
          onClick={openCreateDrawer}
          disabled={categories.length === 0 || !canCreateProduct}
          title={!canCreateProduct ? 'Only catalogue_admin and super_admin can create products' : undefined}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 text-[#D9BE8F]" />
          <span>New Product</span>
        </button>
      </div>

      {categories.length === 0 && (
        <div className="p-4 rounded-xl bg-[#F3ECE1] border border-[#DFCEB2] text-sm text-[#635347]">
          Create or initialize at least one Category in Category Manager before adding products.
        </div>
      )}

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

      {/* Filter Bar */}
      <div className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex p-1 bg-[#F3ECE1] rounded-lg">
          {(['all', ...PRODUCT_STATUSES] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-[#FFFDF9] text-[#2B211A]'
                  : 'text-[#635347] hover:text-[#2B211A]'
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg text-[#2B211A]"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by brand"
          value={brandFilter}
          onChange={(e) => setBrandFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg text-[#2B211A]"
        >
          <option value="all">All Brands</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedTag(tagSearch.trim().toLowerCase());
          }}
          className="flex items-center gap-1.5 ml-auto"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8A796B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              aria-label="Filter by search tag"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              placeholder="Exact search tag…"
              className="pl-8 pr-3 py-2 text-xs bg-[#FAF7F2] border border-[#E5DBCC] rounded-lg w-44"
            />
          </div>
          <button
            type="submit"
            className="px-3 py-2 text-xs font-medium bg-[#F3ECE1] text-[#2B211A] rounded-lg hover:bg-[#EAE0D0] cursor-pointer"
          >
            Filter
          </button>
        </form>
      </div>

      {/* Product Data Grid */}
      <section className="bg-[#FFFDF9] border border-[#E5DBCC] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-8 text-sm text-[#8A796B]">Loading paginated products…</div>
          ) : products.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm text-[#635347] mb-4">
                No products match the current filter in Cloud Firestore.
              </p>
              {categories.length > 0 && (
                <button
                  type="button"
                  onClick={openCreateDrawer}
                  className="px-4 py-2 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] cursor-pointer"
                >
                  Create First Product
                </button>
              )}
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DBCC] text-xs font-medium text-[#8A796B] bg-[#FAF7F2]">
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Category / Brand</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4 text-right">Selling Price</th>
                  <th className="py-3 px-4 text-right">MRP</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDE4D6] text-sm">
                {products.map((p) => {
                  const cat = categories.find((c) => c.id === p.categoryId);
                  const brd = brands.find((b) => b.id === p.brandId);
                  return (
                    <tr key={p.id} className="hover:bg-[#FAF7F2]">
                      <td className="py-3 px-4 font-mono text-xs text-[#9A7944] whitespace-nowrap">
                        {p.sku}
                      </td>
                      <td className="py-3 px-4 min-w-[200px]">
                        <p className="font-medium text-[#2B211A]">{p.name}</p>
                        <p className="text-xs text-[#8A796B]">
                          {[p.colour, p.material, p.designPattern].filter(Boolean).join(' · ') ||
                            'No material specs yet'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#635347]">
                        <span>{cat?.name ?? p.categoryId}</span>
                        {brd && <span className="text-[#8A796B]"> · {brd.name}</span>}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#635347]">
                        {p.sellingUnit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-[#2B211A]">
                        {p.sellingPrice !== null ? `₹${p.sellingPrice.toLocaleString('en-IN')}` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-[#8A796B]">
                        {p.mrp !== null ? `₹${p.mrp.toLocaleString('en-IN')}` : '—'}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium capitalize ${statusTone[p.status]}`}>
                        {canChangeStatus ? (
                          <select
                            aria-label={`Change status for ${p.sku}`}
                            value={p.status}
                            disabled={saving}
                            onChange={(e) =>
                              void handleQuickStatusChange(p, e.target.value as ProductStatus)
                            }
                            className={`px-2 py-1 text-xs font-medium capitalize bg-[#FAF7F2] border border-[#E5DBCC] rounded-md ${statusTone[p.status]}`}
                          >
                            {PRODUCT_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        ) : (
                          p.status
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void openEditDrawer(p)}
                          aria-label={canUpdateProduct ? `Edit product ${p.sku}` : `Review product ${p.sku}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-[#635347] hover:text-[#2B211A] hover:bg-[#EAE0D0] rounded cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>{canUpdateProduct ? 'Edit' : 'Review'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Cursor Pagination Bar */}
        <div className="px-5 py-3.5 border-t border-[#E5DBCC] bg-[#FAF7F2] flex items-center justify-between text-xs text-[#635347]">
          <span className="font-mono tabular-nums">
            Page {pageIndex + 1} · Showing {products.length} records
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageIndex === 0 || loading}
              onClick={handlePrevPage}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#E5DBCC] hover:bg-[#F3ECE1] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={handleNextPage}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#E5DBCC] hover:bg-[#F3ECE1] disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Slide-Over Product Editor Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-[#2B211A]/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingProduct ? `Edit product ${editingProduct.sku}` : 'Create new product'}
            className="relative z-10 w-full max-w-3xl bg-[#FAF7F2] h-full overflow-y-auto border-l border-[#E5DBCC] flex flex-col"
          >
            <div className="sticky top-0 z-10 bg-[#FAF7F2] border-b border-[#E5DBCC] px-6 py-4 flex items-center justify-between">
              <div>
                <h3 className="font-editorial text-2xl font-semibold text-[#2B211A]">
                  {editingProduct ? `Edit ${editingProduct.sku}` : 'New Catalogue Product'}
                </h3>
                <p className="text-xs text-[#8A796B]">
                  Only essential fields are mandatory. Missing specs remain null and are never fabricated.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close product form"
                className="p-2 rounded-lg text-[#635347] hover:bg-[#EAE0D0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitProduct(e)} className="p-6 space-y-8 flex-1">
              {/* 1. Core Identity */}
              <fieldset className="space-y-4">
                <legend className="text-sm font-semibold text-[#2B211A] pb-2 border-b border-[#E5DBCC] w-full">
                  1. Core Identity & Classification
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="prd-sku" className="block text-xs text-[#635347] mb-1">
                      SKU *
                    </label>
                    <input
                      id="prd-sku"
                      required
                      value={form.sku}
                      onChange={(e) => setForm({ ...form, sku: e.target.value })}
                      placeholder="WD99-WP-1042"
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-sup-code" className="block text-xs text-[#635347] mb-1">
                      Supplier Product Code
                    </label>
                    <input
                      id="prd-sup-code"
                      value={form.supplierProductCode}
                      onChange={(e) => setForm({ ...form, supplierProductCode: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="prd-name" className="block text-xs text-[#635347] mb-1">
                      Product Name *
                    </label>
                    <input
                      id="prd-name"
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g., Venetian Woven Grasscloth — Warm Ivory"
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-cat" className="block text-xs text-[#635347] mb-1">
                      Category *
                    </label>
                    <select
                      id="prd-cat"
                      required
                      value={form.categoryId}
                      onChange={(e) => {
                        const selected = categories.find((c) => c.id === e.target.value);
                        setForm({
                          ...form,
                          categoryId: e.target.value,
                          subcategoryId: '',
                          sellingUnit: selected?.defaultSellingUnit ?? form.sellingUnit,
                        });
                      }}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="">Select category…</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-sub" className="block text-xs text-[#635347] mb-1">
                      Subcategory
                    </label>
                    <select
                      id="prd-sub"
                      value={form.subcategoryId}
                      onChange={(e) => setForm({ ...form, subcategoryId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="">None</option>
                      {availableSubcategories.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-brand" className="block text-xs text-[#635347] mb-1">
                      Brand
                    </label>
                    <select
                      id="prd-brand"
                      value={form.brandId}
                      onChange={(e) => setForm({ ...form, brandId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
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
                    <label htmlFor="prd-sup" className="block text-xs text-[#635347] mb-1">
                      Supplier
                    </label>
                    <select
                      id="prd-sup"
                      value={form.supplierId}
                      onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="">None</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-catalogue" className="block text-xs text-[#635347] mb-1">
                      Source Catalogue
                    </label>
                    <select
                      id="prd-catalogue"
                      value={form.catalogueId}
                      onChange={(e) => setForm({ ...form, catalogueId: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="">None</option>
                      {catalogues.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-page" className="block text-xs text-[#635347] mb-1">
                      Source PDF Page #
                    </label>
                    <input
                      id="prd-page"
                      type="number"
                      min={1}
                      max={5000}
                      value={form.sourcePdfPageNumber}
                      onChange={(e) => setForm({ ...form, sourcePdfPageNumber: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="prd-desc" className="block text-xs text-[#635347] mb-1">
                      Description
                    </label>
                    <textarea
                      id="prd-desc"
                      rows={2}
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                </div>
              </fieldset>

              {/* 2. Design, Material & Dimensions */}
              <fieldset className="space-y-4">
                <legend className="text-sm font-semibold text-[#2B211A] pb-2 border-b border-[#E5DBCC] w-full">
                  2. Material Specifications & Dimensions
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="prd-colour" className="block text-xs text-[#635347] mb-1">
                      Colour
                    </label>
                    <input
                      id="prd-colour"
                      value={form.colour}
                      onChange={(e) => setForm({ ...form, colour: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-pattern" className="block text-xs text-[#635347] mb-1">
                      Design & Pattern
                    </label>
                    <input
                      id="prd-pattern"
                      value={form.designPattern}
                      onChange={(e) => setForm({ ...form, designPattern: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-material" className="block text-xs text-[#635347] mb-1">
                      Material
                    </label>
                    <input
                      id="prd-material"
                      value={form.material}
                      onChange={(e) => setForm({ ...form, material: e.target.value })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-width" className="block text-xs text-[#635347] mb-1">
                      Width
                    </label>
                    <input
                      id="prd-width"
                      type="number"
                      step="any"
                      value={form.width}
                      onChange={(e) => setForm({ ...form, width: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-height" className="block text-xs text-[#635347] mb-1">
                      Height
                    </label>
                    <input
                      id="prd-height"
                      type="number"
                      step="any"
                      value={form.height}
                      onChange={(e) => setForm({ ...form, height: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-length" className="block text-xs text-[#635347] mb-1">
                      Length
                    </label>
                    <input
                      id="prd-length"
                      type="number"
                      step="any"
                      value={form.length}
                      onChange={(e) => setForm({ ...form, length: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-thick" className="block text-xs text-[#635347] mb-1">
                      Thickness
                    </label>
                    <input
                      id="prd-thick"
                      type="number"
                      step="any"
                      value={form.thickness}
                      onChange={(e) => setForm({ ...form, thickness: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-coverage" className="block text-xs text-[#635347] mb-1">
                      Coverage Area (sq ft)
                    </label>
                    <input
                      id="prd-coverage"
                      type="number"
                      step="any"
                      value={form.coverageArea}
                      onChange={(e) => setForm({ ...form, coverageArea: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-munit" className="block text-xs text-[#635347] mb-1">
                      Measurement Unit
                    </label>
                    <select
                      id="prd-munit"
                      value={form.measurementUnit}
                      onChange={(e) =>
                        setForm({ ...form, measurementUnit: e.target.value as MeasurementUnit | '' })
                      }
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="">Unspecified</option>
                      {MEASUREMENT_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </fieldset>

              {/* 3. Public Selling Pricing, Inventory & Status */}
              <fieldset className="space-y-4">
                <legend className="text-sm font-semibold text-[#2B211A] pb-2 border-b border-[#E5DBCC] w-full">
                  3. Public Selling Terms, Inventory & Status
                </legend>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="prd-sunit" className="block text-xs text-[#635347] mb-1">
                      Selling Unit *
                    </label>
                    <select
                      id="prd-sunit"
                      required
                      value={form.sellingUnit}
                      onChange={(e) => setForm({ ...form, sellingUnit: e.target.value as SellingUnit })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      {SELLING_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-sprice" className="block text-xs text-[#635347] mb-1">
                      Selling Price (₹)
                    </label>
                    <input
                      id="prd-sprice"
                      type="number"
                      step="any"
                      min={0}
                      value={form.sellingPrice}
                      onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-mrp" className="block text-xs text-[#635347] mb-1">
                      MRP (₹)
                    </label>
                    <input
                      id="prd-mrp"
                      type="number"
                      step="any"
                      min={0}
                      value={form.mrp}
                      onChange={(e) => setForm({ ...form, mrp: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-gst" className="block text-xs text-[#635347] mb-1">
                      GST Rate (%)
                    </label>
                    <input
                      id="prd-gst"
                      type="number"
                      step="any"
                      min={0}
                      max={28}
                      value={form.gstRate}
                      onChange={(e) => setForm({ ...form, gstRate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-stock" className="block text-xs text-[#635347] mb-1">
                      Stock Quantity
                    </label>
                    <input
                      id="prd-stock"
                      type="number"
                      min={0}
                      value={form.stockQuantity}
                      onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-moq" className="block text-xs text-[#635347] mb-1">
                      Min Order Qty
                    </label>
                    <input
                      id="prd-moq"
                      type="number"
                      min={1}
                      value={form.minOrderQuantity}
                      onChange={(e) => setForm({ ...form, minOrderQuantity: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-status" className="block text-xs text-[#635347] mb-1">
                      Product Status *
                    </label>
                    <select
                      id="prd-status"
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value as ProductStatus })}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      {PRODUCT_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <label htmlFor="prd-tags" className="block text-xs text-[#635347] mb-1">
                      Search Tags (comma-separated, max 20)
                    </label>
                    <input
                      id="prd-tags"
                      value={form.searchTagsText}
                      onChange={(e) => setForm({ ...form, searchTagsText: e.target.value })}
                      placeholder="ivory, fluted, matte, washable"
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                </div>
              </fieldset>

              {/* 4. Media Object References (No Base64) */}
              <fieldset className="space-y-4">
                <legend className="text-sm font-semibold text-[#2B211A] pb-2 border-b border-[#E5DBCC] w-full">
                  4. Cloud Storage Image References (No Base64)
                </legend>
                <div className="space-y-3">
                  <div>
                    <label htmlFor="prd-img" className="block text-xs text-[#635347] mb-1">
                      Primary Image Object Path
                    </label>
                    <input
                      id="prd-img"
                      value={form.primaryImageRef}
                      onChange={(e) => setForm({ ...form, primaryImageRef: e.target.value })}
                      placeholder="optimized-web/prd_xxx/main.webp"
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-add-img" className="block text-xs text-[#635347] mb-1">
                      Additional Image Paths (one per line, max 12)
                    </label>
                    <textarea
                      id="prd-add-img"
                      rows={2}
                      value={form.additionalImageRefsText}
                      onChange={(e) => setForm({ ...form, additionalImageRefsText: e.target.value })}
                      className="w-full px-3 py-2 text-xs font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                </div>
              </fieldset>

              {/* 5. Isolated Confidential Purchase Pricing */}
              <fieldset className="p-5 rounded-xl bg-[#F3ECE1] border border-[#DFCEB2] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <legend className="text-sm font-semibold text-[#2B211A] flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-[#9A7944]" aria-hidden="true" />
                    <span>5. Confidential Purchase Pricing (Isolated Subcollection)</span>
                  </legend>
                  {liveMargin.marginPercent !== null && (
                    <span className="text-xs font-mono tabular-nums text-[#2E6F40]">
                      Margin: ₹{liveMargin.marginAmount} ({liveMargin.marginPercent}%)
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#635347]">
                  Stored separately at <span className="font-mono">/products/&#123;id&#125;/privatePricing/pricing</span> —
                  excluded from public e-commerce product documents.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="prd-pprice" className="block text-xs text-[#635347] mb-1">
                      Purchase Price
                    </label>
                    <input
                      id="prd-pprice"
                      type="number"
                      step="any"
                      min={0}
                      value={form.purchasePrice}
                      onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="prd-curr" className="block text-xs text-[#635347] mb-1">
                      Currency
                    </label>
                    <select
                      id="prd-curr"
                      value={form.currency}
                      onChange={(e) =>
                        setForm({ ...form, currency: e.target.value as 'INR' | 'USD' | 'EUR' })
                      }
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    >
                      <option value="INR">INR</option>
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="prd-disc" className="block text-xs text-[#635347] mb-1">
                      Supplier Discount (%)
                    </label>
                    <input
                      id="prd-disc"
                      type="number"
                      step="any"
                      min={0}
                      max={100}
                      value={form.supplierDiscountPercent}
                      onChange={(e) =>
                        setForm({ ...form, supplierDiscountPercent: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label htmlFor="prd-pnotes" className="block text-xs text-[#635347] mb-1">
                      Confidential Commercial Notes
                    </label>
                    <input
                      id="prd-pnotes"
                      value={form.confidentialNotes}
                      onChange={(e) => setForm({ ...form, confidentialNotes: e.target.value })}
                      placeholder="Landing cost notes, minimum lot discounts, lead time"
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                  </div>
                </div>
              </fieldset>

              {/* 6. Product Variants (when editing existing product) */}
              {editingProduct && (
                <fieldset className="space-y-3">
                  <legend className="text-sm font-semibold text-[#2B211A] pb-2 border-b border-[#E5DBCC] w-full">
                    6. Variant References ({variants.length})
                  </legend>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      aria-label="New variant SKU"
                      placeholder="Variant SKU"
                      value={newVariantSku}
                      onChange={(e) => setNewVariantSku(e.target.value)}
                      className="px-3 py-2 text-xs font-mono bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                    <input
                      aria-label="New variant label"
                      placeholder="Label (e.g. Sand Beige)"
                      value={newVariantLabel}
                      onChange={(e) => setNewVariantLabel(e.target.value)}
                      className="px-3 py-2 text-xs bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                    <input
                      aria-label="New variant colour"
                      placeholder="Colour"
                      value={newVariantColour}
                      onChange={(e) => setNewVariantColour(e.target.value)}
                      className="px-3 py-2 text-xs bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={saving || !newVariantSku.trim() || !newVariantLabel.trim()}
                      onClick={() => void handleAddVariant()}
                      className="px-3 py-2 text-xs font-medium bg-[#F3ECE1] border border-[#E5DBCC] rounded-lg hover:bg-[#EAE0D0] disabled:opacity-50 cursor-pointer"
                    >
                      Add Variant
                    </button>
                  </div>
                  {variants.length > 0 && (
                    <ul className="divide-y divide-[#EDE4D6] bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg">
                      {variants.map((v) => (
                        <li
                          key={v.id}
                          className="px-4 py-2.5 flex items-center justify-between text-xs"
                        >
                          <span>
                            <span className="font-mono text-[#9A7944]">{v.variantSku}</span> ·{' '}
                            <span className="font-medium text-[#2B211A]">{v.label}</span>
                            {v.colour ? ` · ${v.colour}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteVariant(v.id)}
                            aria-label={`Delete variant ${v.variantSku}`}
                            className="p-1 text-[#8A796B] hover:text-[#991B1B] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </fieldset>
              )}

              <div className="sticky bottom-0 bg-[#FAF7F2] pt-4 pb-2 border-t border-[#E5DBCC] flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="px-4 py-2.5 text-xs font-medium text-[#635347] bg-[#F3ECE1] rounded-lg hover:bg-[#EAE0D0] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || (!editingProduct && !canCreateProduct) || (Boolean(editingProduct) && !canUpdateProduct && !canChangeStatus)}
                  className="px-5 py-2.5 text-xs font-medium text-[#FAF7F2] bg-[#2B211A] rounded-lg hover:bg-[#3F3127] disabled:opacity-60 cursor-pointer"
                >
                  {saving
                    ? 'Saving via Server API…'
                    : editingProduct && !canUpdateProduct
                      ? 'Update Status via Server API'
                      : 'Save Product via Server API'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
