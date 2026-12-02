import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryConstraint,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  type AppSettings,
  type AuditLog,
  type Brand,
  type Catalogue,
  type Category,
  type DashboardMetrics,
  type ImportJob,
  INITIAL_CATEGORY_TEMPLATES,
  type MediaAsset,
  type Product,
  type ProductPrivatePricing,
  type ProductStatus,
  type ProductVariant,
  SCHEMA_VERSION,
  type Subcategory,
  type Supplier,
  type UserProfile,
  type UserRole,
} from '../types/domain';
import {
  appSettingsInputSchema,
  brandInputSchema,
  catalogueInputSchema,
  categoryInputSchema,
  privatePricingInputSchema,
  productInputSchema,
  productVariantInputSchema,
  subcategoryInputSchema,
  supplierInputSchema,
} from '../shared/validation';
import { apiClient } from './apiClient';

export interface ActorInfo {
  uid: string;
  email: string;
}

function generateId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

async function appendAuditLog(
  actor: ActorInfo,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
): Promise<void> {
  const logId = generateId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      id: logId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      action,
      entityType,
      entityId,
      summary: summary.slice(0, 400),
      createdAt: serverTimestamp(),
      schemaVersion: SCHEMA_VERSION,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export const usersRepo = {
  async getAdminRecord(uid: string): Promise<{ role: Exclude<UserRole, 'viewer'>; active: boolean } | null> {
    const path = `admins/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'admins', uid));
      if (!snap.exists()) return null;
      const data = snap.data() as { role?: Exclude<UserRole, 'viewer'>; active?: boolean };
      if (!data.role) return null;
      return { role: data.role, active: data.active === true };
    } catch {
      return null;
    }
  },

  async syncUserProfile(input: {
    uid: string;
    email: string;
    displayName: string;
    photoUrl: string | null;
    isSuperAdmin: boolean;
  }): Promise<UserProfile | null> {
    const path = `users/${input.uid}`;
    try {
      const ref = doc(db, 'users', input.uid);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        const initialRole: UserRole = input.isSuperAdmin ? 'super_admin' : 'viewer';
        const initialStatus = input.isSuperAdmin ? 'active' : 'pending';
        await setDoc(ref, {
          uid: input.uid,
          email: input.email,
          displayName: input.displayName || input.email.split('@')[0] || 'User',
          photoUrl: input.photoUrl ?? null,
          role: initialRole,
          status: initialStatus,
          preferredLocale: 'en',
          lastLoginAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
        });
      } else {
        const existingData = snap.data() as Partial<UserProfile>;
        const updatePayload: Record<string, unknown> = {
          displayName: input.displayName || input.email.split('@')[0] || 'User',
          photoUrl: input.photoUrl ?? null,
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        // If the user is already verified as an active super_admin in /admins/{uid},
        // reconcile any earlier pending/viewer profile created before UID migration.
        if (
          input.isSuperAdmin &&
          (existingData.role !== 'super_admin' || existingData.status !== 'active')
        ) {
          updatePayload.role = 'super_admin';
          updatePayload.status = 'active';
        }
        await updateDoc(ref, updatePayload);
      }
      const updated = await getDoc(ref);
      return updated.exists() ? (updated.data() as UserProfile) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async listUsers(pageSize = 25): Promise<UserProfile[]> {
    const path = 'users';
    try {
      const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(pageSize));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as UserProfile);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },
};

export interface AdminAllowlistEntry {
  uid: string;
  email: string;
  role: Exclude<UserRole, 'viewer'>;
  active: boolean;
  grantedBy: string;
  schemaVersion: number;
}

export const adminsRepo = {
  async list(pageSize = 50): Promise<AdminAllowlistEntry[]> {
    const path = 'admins';
    try {
      const snap = await getDocs(query(collection(db, path), limit(pageSize)));
      return snap.docs.map((d) => d.data() as AdminAllowlistEntry);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async grantAdmin(
    input: { uid: string; email: string; role: Exclude<UserRole, 'viewer'> },
    actor: ActorInfo,
  ): Promise<void> {
    const uid = input.uid.trim();
    const email = input.email.trim().toLowerCase();
    const path = `admins/${uid}`;
    try {
      const ref = doc(db, 'admins', uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          role: input.role,
          active: true,
          grantedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          uid,
          email,
          role: input.role,
          active: true,
          grantedBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
        });
      }
      await appendAuditLog(
        actor,
        'admin.grant',
        'admin',
        uid,
        `Granted ${input.role} access to UID ${uid} (${email})`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async setActive(uid: string, active: boolean, actor: ActorInfo): Promise<void> {
    const path = `admins/${uid}`;
    try {
      await updateDoc(doc(db, 'admins', uid), {
        active,
        grantedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        actor,
        active ? 'admin.activate' : 'admin.deactivate',
        'admin',
        uid,
        `${active ? 'Activated' : 'Deactivated'} administrator UID ${uid}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },
};

export const categoriesRepo = {
  async list(includeArchived = true): Promise<Category[]> {
    const path = 'categories';
    try {
      const constraints: QueryConstraint[] = [];
      if (!includeArchived) {
        constraints.push(where('isArchived', '==', false));
      }
      constraints.push(orderBy('sortOrder', 'asc'), limit(100));
      const snap = await getDocs(query(collection(db, path), ...constraints));
      return snap.docs.map((d) => d.data() as Category);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async create(
    input: Parameters<typeof categoryInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const validated = (await apiClient.validateEntity('category', input)).data;
    const clean = categoryInputSchema.parse(validated);
    const id = generateId('cat');
    const path = `categories/${id}`;
    try {
      await setDoc(doc(db, 'categories', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(actor, 'category.create', 'category', id, `Created category "${clean.name}"`);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async update(
    id: string,
    input: Parameters<typeof categoryInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<void> {
    const validated = (await apiClient.validateEntity('category', input)).data;
    const clean = categoryInputSchema.parse(validated);
    const path = `categories/${id}`;
    try {
      await updateDoc(doc(db, 'categories', id), {
        name: clean.name,
        nameHi: clean.nameHi,
        slug: clean.slug,
        description: clean.description,
        defaultSellingUnit: clean.defaultSellingUnit,
        sortOrder: clean.sortOrder,
        isArchived: clean.isArchived,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(actor, 'category.update', 'category', id, `Updated category "${clean.name}"`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async toggleArchive(category: Category, actor: ActorInfo): Promise<void> {
    const path = `categories/${category.id}`;
    const nextArchived = !category.isArchived;
    try {
      await updateDoc(doc(db, 'categories', category.id), {
        isArchived: nextArchived,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(
        actor,
        nextArchived ? 'category.archive' : 'category.restore',
        'category',
        category.id,
        `${nextArchived ? 'Archived' : 'Restored'} category "${category.name}"`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async swapOrder(a: Category, b: Category, actor: ActorInfo): Promise<void> {
    const path = `categories/${a.id}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'categories', a.id), {
        sortOrder: b.sortOrder,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'categories', b.id), {
        sortOrder: a.sortOrder,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await appendAuditLog(
        actor,
        'category.reorder',
        'category',
        a.id,
        `Reordered "${a.name}" and "${b.name}"`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async initializeDefaults(actor: ActorInfo): Promise<number> {
    const path = 'categories';
    try {
      const existing = await this.list(true);
      const existingSlugs = new Set(existing.map((c) => c.slug));
      const toCreate = INITIAL_CATEGORY_TEMPLATES.filter((t) => !existingSlugs.has(t.slug));
      if (toCreate.length === 0) return 0;

      const batch = writeBatch(db);
      const baseOrder = existing.length;
      toCreate.forEach((tpl, idx) => {
        const id = `cat_${tpl.slug.replace(/-/g, '_')}`;
        batch.set(doc(db, 'categories', id), {
          id,
          name: tpl.name,
          nameHi: tpl.nameHi,
          slug: tpl.slug,
          description: tpl.description,
          sortOrder: baseOrder + idx + 1,
          defaultSellingUnit: tpl.defaultSellingUnit,
          isArchived: false,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
        });
      });
      await batch.commit();
      await appendAuditLog(
        actor,
        'category.seed_defaults',
        'category',
        'batch',
        `Initialized ${toCreate.length} configurable interior categories`,
      );
      return toCreate.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },
};

export const subcategoriesRepo = {
  async listByCategory(categoryId?: string): Promise<Subcategory[]> {
    const path = 'subcategories';
    try {
      const constraints: QueryConstraint[] = [];
      if (categoryId) {
        constraints.push(where('categoryId', '==', categoryId));
      }
      constraints.push(orderBy('sortOrder', 'asc'), limit(200));
      const snap = await getDocs(query(collection(db, path), ...constraints));
      return snap.docs.map((d) => d.data() as Subcategory);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async create(
    input: Parameters<typeof subcategoryInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const validated = (await apiClient.validateEntity('subcategory', input)).data;
    const clean = subcategoryInputSchema.parse(validated);
    const id = generateId('sub');
    const path = `subcategories/${id}`;
    try {
      await setDoc(doc(db, 'subcategories', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(actor, 'subcategory.create', 'subcategory', id, `Created subcategory "${clean.name}"`);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async update(
    id: string,
    input: Parameters<typeof subcategoryInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<void> {
    const validated = (await apiClient.validateEntity('subcategory', input)).data;
    const clean = subcategoryInputSchema.parse(validated);
    const path = `subcategories/${id}`;
    try {
      await updateDoc(doc(db, 'subcategories', id), {
        name: clean.name,
        nameHi: clean.nameHi,
        slug: clean.slug,
        description: clean.description,
        sortOrder: clean.sortOrder,
        isArchived: clean.isArchived,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(actor, 'subcategory.update', 'subcategory', id, `Updated subcategory "${clean.name}"`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async swapOrder(a: Subcategory, b: Subcategory, actor: ActorInfo): Promise<void> {
    const path = `subcategories/${a.id}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'subcategories', a.id), {
        sortOrder: b.sortOrder,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'subcategories', b.id), {
        sortOrder: a.sortOrder,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await appendAuditLog(
        actor,
        'subcategory.reorder',
        'subcategory',
        a.id,
        `Reordered "${a.name}" and "${b.name}"`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },
};

export const suppliersRepo = {
  async list(pageSize = 100): Promise<Supplier[]> {
    const path = 'suppliers';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('updatedAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as Supplier);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async create(
    input: Parameters<typeof supplierInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const validated = (await apiClient.validateEntity('supplier', input)).data;
    const clean = supplierInputSchema.parse(validated);
    const id = generateId('sup');
    const path = `suppliers/${id}`;
    try {
      await setDoc(doc(db, 'suppliers', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(actor, 'supplier.create', 'supplier', id, `Created supplier "${clean.name}" (${clean.code})`);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async update(
    id: string,
    input: Parameters<typeof supplierInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<void> {
    const validated = (await apiClient.validateEntity('supplier', input)).data;
    const clean = supplierInputSchema.parse(validated);
    const path = `suppliers/${id}`;
    try {
      await updateDoc(doc(db, 'suppliers', id), {
        name: clean.name,
        code: clean.code,
        contactPerson: clean.contactPerson,
        phone: clean.phone,
        email: clean.email,
        gstin: clean.gstin,
        city: clean.city,
        state: clean.state,
        paymentTerms: clean.paymentTerms,
        notes: clean.notes,
        isArchived: clean.isArchived,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(actor, 'supplier.update', 'supplier', id, `Updated supplier "${clean.name}"`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },
};

export const brandsRepo = {
  async list(pageSize = 100): Promise<Brand[]> {
    const path = 'brands';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('updatedAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as Brand);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async create(
    input: Parameters<typeof brandInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const validated = (await apiClient.validateEntity('brand', input)).data;
    const clean = brandInputSchema.parse(validated);
    const id = generateId('brd');
    const path = `brands/${id}`;
    try {
      await setDoc(doc(db, 'brands', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(actor, 'brand.create', 'brand', id, `Created brand "${clean.name}" (${clean.code})`);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async update(
    id: string,
    input: Parameters<typeof brandInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<void> {
    const validated = (await apiClient.validateEntity('brand', input)).data;
    const clean = brandInputSchema.parse(validated);
    const path = `brands/${id}`;
    try {
      await updateDoc(doc(db, 'brands', id), {
        name: clean.name,
        code: clean.code,
        originCountry: clean.originCountry,
        website: clean.website,
        defaultSupplierId: clean.defaultSupplierId,
        description: clean.description,
        isArchived: clean.isArchived,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(actor, 'brand.update', 'brand', id, `Updated brand "${clean.name}"`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },
};

export const cataloguesRepo = {
  async list(pageSize = 50): Promise<Catalogue[]> {
    const path = 'catalogues';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('updatedAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as Catalogue);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async create(
    input: Parameters<typeof catalogueInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const validated = (await apiClient.validateEntity('catalogue', input)).data;
    const clean = catalogueInputSchema.parse(validated);
    const id = generateId('catlg');
    const path = `catalogues/${id}`;
    try {
      await setDoc(doc(db, 'catalogues', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(actor, 'catalogue.create', 'catalogue', id, `Created catalogue "${clean.title}"`);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async update(
    id: string,
    input: Parameters<typeof catalogueInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<void> {
    const validated = (await apiClient.validateEntity('catalogue', input)).data;
    const clean = catalogueInputSchema.parse(validated);
    const path = `catalogues/${id}`;
    try {
      await updateDoc(doc(db, 'catalogues', id), {
        title: clean.title,
        code: clean.code,
        supplierId: clean.supplierId,
        brandId: clean.brandId,
        categoryId: clean.categoryId,
        editionYear: clean.editionYear,
        pageCount: clean.pageCount,
        sourcePdfStoragePath: clean.sourcePdfStoragePath,
        status: clean.status,
        notes: clean.notes,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(actor, 'catalogue.update', 'catalogue', id, `Updated catalogue "${clean.title}"`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },
};

export interface ProductQueryFilters {
  status?: ProductStatus | 'all';
  categoryId?: string;
  brandId?: string;
  searchTag?: string;
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}

export interface PaginatedProductsResult {
  items: Product[];
  lastVisible: DocumentSnapshot | null;
  hasMore: boolean;
}

export const productsRepo = {
  /**
   * Cursor-paginated Firestore query. Fetches strictly (pageSize + 1) documents per page
   * so large catalogues (10,000–100,000+ SKUs) never load into browser memory.
   */
  async listPaginated(filters: ProductQueryFilters): Promise<PaginatedProductsResult> {
    const path = 'products';
    const pageSize = filters.pageSize ?? 15;
    try {
      const constraints: QueryConstraint[] = [];
      if (filters.status && filters.status !== 'all') {
        constraints.push(where('status', '==', filters.status));
      }
      if (filters.categoryId && filters.categoryId !== 'all') {
        constraints.push(where('categoryId', '==', filters.categoryId));
      }
      if (filters.brandId && filters.brandId !== 'all') {
        constraints.push(where('brandId', '==', filters.brandId));
      }
      if (filters.searchTag && filters.searchTag.trim().length > 0) {
        constraints.push(where('searchTags', 'array-contains', filters.searchTag.trim().toLowerCase()));
      }
      constraints.push(orderBy('updatedAt', 'desc'));
      if (filters.cursor) {
        constraints.push(startAfter(filters.cursor));
      }
      constraints.push(limit(pageSize + 1));

      const snap = await getDocs(query(collection(db, path), ...constraints));
      const hasMore = snap.docs.length > pageSize;
      const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      return {
        items: docs.map((d) => d.data() as Product),
        lastVisible: docs.length > 0 ? docs[docs.length - 1] : null,
        hasMore,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getPrivatePricing(productId: string): Promise<ProductPrivatePricing | null> {
    const path = `products/${productId}/privatePricing/pricing`;
    try {
      const snap = await getDoc(doc(db, 'products', productId, 'privatePricing', 'pricing'));
      return snap.exists() ? (snap.data() as ProductPrivatePricing) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async listVariants(productId: string): Promise<ProductVariant[]> {
    const path = 'productVariants';
    try {
      const snap = await getDocs(
        query(
          collection(db, path),
          where('productId', '==', productId),
          orderBy('createdAt', 'asc'),
          limit(50),
        ),
      );
      return snap.docs.map((d) => d.data() as ProductVariant);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async createWithPrivatePricing(
    productInput: Parameters<typeof productInputSchema.parse>[0],
    privatePricingInput: Parameters<typeof privatePricingInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    // 1. Mandatory server-side validation before Firestore write
    const verified = await apiClient.validateProduct({
      product: productInput,
      privatePricing: privatePricingInput,
    });
    const cleanProduct = productInputSchema.parse(verified.product);
    const cleanPricing = privatePricingInputSchema.parse(verified.privatePricing ?? privatePricingInput);

    const productId = generateId('prd');
    const path = `products/${productId}`;

    try {
      const batch = writeBatch(db);
      const productRef = doc(db, 'products', productId);
      const pricingRef = doc(db, 'products', productId, 'privatePricing', 'pricing');

      batch.set(productRef, {
        id: productId,
        ...cleanProduct,
        variantCount: 0,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });

      batch.set(pricingRef, {
        productId,
        supplierId: cleanPricing.supplierId ?? cleanProduct.supplierId ?? null,
        purchasePrice: cleanPricing.purchasePrice,
        currency: cleanPricing.currency,
        supplierDiscountPercent: cleanPricing.supplierDiscountPercent,
        confidentialNotes: cleanPricing.confidentialNotes,
        updatedBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });

      await batch.commit();
      await appendAuditLog(
        actor,
        'product.create',
        'product',
        productId,
        `Created product ${cleanProduct.sku} — ${cleanProduct.name} (${cleanProduct.status})`,
      );
      return productId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async updateWithPrivatePricing(
    productId: string,
    productInput: Parameters<typeof productInputSchema.parse>[0],
    privatePricingInput: Parameters<typeof privatePricingInputSchema.parse>[0],
    hasExistingPricing: boolean,
    actor: ActorInfo,
  ): Promise<void> {
    const verified = await apiClient.validateProduct({
      product: productInput,
      privatePricing: privatePricingInput,
    });
    const cleanProduct = productInputSchema.parse(verified.product);
    const cleanPricing = privatePricingInputSchema.parse(verified.privatePricing ?? privatePricingInput);

    const path = `products/${productId}`;
    try {
      const batch = writeBatch(db);
      const productRef = doc(db, 'products', productId);
      const pricingRef = doc(db, 'products', productId, 'privatePricing', 'pricing');

      batch.update(productRef, {
        sku: cleanProduct.sku,
        supplierProductCode: cleanProduct.supplierProductCode,
        name: cleanProduct.name,
        description: cleanProduct.description,
        categoryId: cleanProduct.categoryId,
        subcategoryId: cleanProduct.subcategoryId,
        brandId: cleanProduct.brandId,
        supplierId: cleanProduct.supplierId,
        catalogueId: cleanProduct.catalogueId,
        sourcePdfPageNumber: cleanProduct.sourcePdfPageNumber,
        primaryImageRef: cleanProduct.primaryImageRef,
        additionalImageRefs: cleanProduct.additionalImageRefs,
        colour: cleanProduct.colour,
        designPattern: cleanProduct.designPattern,
        material: cleanProduct.material,
        width: cleanProduct.width,
        height: cleanProduct.height,
        length: cleanProduct.length,
        thickness: cleanProduct.thickness,
        coverageArea: cleanProduct.coverageArea,
        measurementUnit: cleanProduct.measurementUnit,
        sellingUnit: cleanProduct.sellingUnit,
        sellingPrice: cleanProduct.sellingPrice,
        mrp: cleanProduct.mrp,
        gstRate: cleanProduct.gstRate,
        stockQuantity: cleanProduct.stockQuantity,
        minOrderQuantity: cleanProduct.minOrderQuantity,
        searchTags: cleanProduct.searchTags,
        status: cleanProduct.status,
        updatedAt: serverTimestamp(),
      });

      if (hasExistingPricing) {
        batch.update(pricingRef, {
          supplierId: cleanPricing.supplierId ?? cleanProduct.supplierId ?? null,
          purchasePrice: cleanPricing.purchasePrice,
          currency: cleanPricing.currency,
          supplierDiscountPercent: cleanPricing.supplierDiscountPercent,
          confidentialNotes: cleanPricing.confidentialNotes,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(pricingRef, {
          productId,
          supplierId: cleanPricing.supplierId ?? cleanProduct.supplierId ?? null,
          purchasePrice: cleanPricing.purchasePrice,
          currency: cleanPricing.currency,
          supplierDiscountPercent: cleanPricing.supplierDiscountPercent,
          confidentialNotes: cleanPricing.confidentialNotes,
          updatedBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
        });
      }

      await batch.commit();
      await appendAuditLog(
        actor,
        'product.update',
        'product',
        productId,
        `Updated product ${cleanProduct.sku} — ${cleanProduct.name} (${cleanProduct.status})`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async createVariant(
    input: Parameters<typeof productVariantInputSchema.parse>[0],
    actor: ActorInfo,
  ): Promise<string> {
    const clean = productVariantInputSchema.parse(input);
    const id = generateId('var');
    const path = `productVariants/${id}`;
    try {
      await setDoc(doc(db, 'productVariants', id), {
        id,
        ...clean,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        schemaVersion: SCHEMA_VERSION,
      });
      await appendAuditLog(
        actor,
        'variant.create',
        'productVariant',
        id,
        `Added variant ${clean.variantSku} (${clean.label})`,
      );
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async deleteVariant(variantId: string, actor: ActorInfo): Promise<void> {
    const path = `productVariants/${variantId}`;
    try {
      await deleteDoc(doc(db, 'productVariants', variantId));
      await appendAuditLog(actor, 'variant.delete', 'productVariant', variantId, `Removed variant ${variantId}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },
};

export const dashboardRepo = {
  async getMetrics(): Promise<DashboardMetrics> {
    const path = 'products';
    try {
      const productsCol = collection(db, 'products');
      const [
        totalProducts,
        draftProducts,
        reviewedProducts,
        publishedProducts,
        archivedProducts,
        categoriesCount,
        subcategoriesCount,
        brandsCount,
        suppliersCount,
        cataloguesCount,
        importJobsCount,
        mediaAssetsCount,
      ] = await Promise.all([
        getCountFromServer(productsCol),
        getCountFromServer(query(productsCol, where('status', '==', 'draft'))),
        getCountFromServer(query(productsCol, where('status', '==', 'reviewed'))),
        getCountFromServer(query(productsCol, where('status', '==', 'published'))),
        getCountFromServer(query(productsCol, where('status', '==', 'archived'))),
        getCountFromServer(collection(db, 'categories')),
        getCountFromServer(collection(db, 'subcategories')),
        getCountFromServer(collection(db, 'brands')),
        getCountFromServer(collection(db, 'suppliers')),
        getCountFromServer(collection(db, 'catalogues')),
        getCountFromServer(collection(db, 'importJobs')),
        getCountFromServer(collection(db, 'mediaAssets')),
      ]);

      return {
        totalProducts: totalProducts.data().count,
        draftProducts: draftProducts.data().count,
        reviewedProducts: reviewedProducts.data().count,
        publishedProducts: publishedProducts.data().count,
        archivedProducts: archivedProducts.data().count,
        categoriesCount: categoriesCount.data().count,
        subcategoriesCount: subcategoriesCount.data().count,
        brandsCount: brandsCount.data().count,
        suppliersCount: suppliersCount.data().count,
        cataloguesCount: cataloguesCount.data().count,
        importJobsCount: importJobsCount.data().count,
        mediaAssetsCount: mediaAssetsCount.data().count,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },
};

export const auditLogsRepo = {
  async listRecent(pageSize = 20): Promise<AuditLog[]> {
    const path = 'auditLogs';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as AuditLog);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },
};

export const importJobsRepo = {
  async listRecent(pageSize = 25): Promise<ImportJob[]> {
    const path = 'importJobs';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as ImportJob);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },
};

export const mediaAssetsRepo = {
  async listRecent(pageSize = 24): Promise<MediaAsset[]> {
    const path = 'mediaAssets';
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize)),
      );
      return snap.docs.map((d) => d.data() as MediaAsset);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },
};

export const settingsRepo = {
  async getStudioSettings(): Promise<AppSettings | null> {
    const path = 'appSettings/studio_config';
    try {
      const snap = await getDoc(doc(db, 'appSettings', 'studio_config'));
      return snap.exists() ? (snap.data() as AppSettings) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async saveStudioSettings(
    input: Parameters<typeof appSettingsInputSchema.parse>[0],
    existsAlready: boolean,
    actor: ActorInfo,
  ): Promise<void> {
    const clean = appSettingsInputSchema.parse(input);
    const path = 'appSettings/studio_config';
    try {
      const ref = doc(db, 'appSettings', 'studio_config');
      if (existsAlready) {
        await updateDoc(ref, {
          ...clean,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id: 'studio_config',
          ...clean,
          updatedBy: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          schemaVersion: SCHEMA_VERSION,
        });
      }
      await appendAuditLog(
        actor,
        'settings.update',
        'appSettings',
        'studio_config',
        `Updated studio settings (pageSize=${clean.defaultPageSize}, maxPdf=${clean.maxPdfSizeMb}MB)`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },
};
