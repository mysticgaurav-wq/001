export const SCHEMA_VERSION = 1 as const;

export type SellingUnit = 'roll' | 'panel' | 'sheet' | 'piece' | 'sqft' | 'rft';
export type MeasurementUnit = 'mm' | 'cm' | 'm' | 'inch' | 'ft';
export type ProductStatus = 'draft' | 'reviewed' | 'published' | 'archived';
export type CatalogueStatus = 'draft' | 'active' | 'archived';
export type UserRole = 'super_admin' | 'catalogue_admin' | 'reviewer' | 'viewer';
export type UserStatus = 'active' | 'pending' | 'suspended';
export type Locale = 'en' | 'hi';

export type ImportJobStatus =
  | 'queued'
  | 'uploading'
  | 'uploaded'
  | 'processing'
  | 'paused'
  | 'review_required'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ImportItemStatus =
  | 'pending'
  | 'extracted'
  | 'review_required'
  | 'approved'
  | 'rejected'
  | 'duplicate';

export type StorageNamespace =
  | 'raw-pdfs'
  | 'extracted-images'
  | 'cropped-images'
  | 'optimized-web'
  | 'thumbnails'
  | 'exports';

export type AdminModuleId =
  | 'dashboard'
  | 'pdf-importer'
  | 'bulk-image-upload'
  | 'products'
  | 'catalogues'
  | 'categories'
  | 'suppliers-brands'
  | 'media-library'
  | 'import-history'
  | 'backup-export'
  | 'settings';

export interface TimestampLike {
  seconds: number;
  nanoseconds: number;
  toDate?: () => Date;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  role: UserRole;
  status: UserStatus;
  preferredLocale: Locale;
  lastLoginAt: TimestampLike | null;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface AdminRecord {
  uid: string;
  email: string;
  role: Exclude<UserRole, 'viewer'>;
  active: boolean;
  grantedBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface Category {
  id: string;
  name: string;
  nameHi: string | null;
  slug: string;
  description: string | null;
  sortOrder: number;
  defaultSellingUnit: SellingUnit;
  isArchived: boolean;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface Subcategory {
  id: string;
  categoryId: string;
  name: string;
  nameHi: string | null;
  slug: string;
  description: string | null;
  sortOrder: number;
  isArchived: boolean;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface Brand {
  id: string;
  name: string;
  code: string;
  originCountry: string | null;
  website: string | null;
  defaultSupplierId: string | null;
  description: string | null;
  isArchived: boolean;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface Supplier {
  id: string;
  name: string;
  code: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  city: string | null;
  state: string | null;
  paymentTerms: string | null;
  notes: string | null;
  isArchived: boolean;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface Catalogue {
  id: string;
  title: string;
  code: string;
  supplierId: string | null;
  brandId: string | null;
  categoryId: string | null;
  editionYear: number | null;
  pageCount: number | null;
  sourcePdfStoragePath: string | null;
  status: CatalogueStatus;
  notes: string | null;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

/**
 * Canonical e-commerce-ready product document.
 * Purchase prices and confidential supplier terms are strictly separated into
 * /products/{productId}/privatePricing/pricing.
 */
export interface Product {
  id: string;
  sku: string;
  supplierProductCode: string | null;
  name: string;
  description: string | null;
  categoryId: string;
  subcategoryId: string | null;
  brandId: string | null;
  supplierId: string | null;
  catalogueId: string | null;
  sourcePdfPageNumber: number | null;
  primaryImageRef: string | null;
  additionalImageRefs: string[];
  colour: string | null;
  designPattern: string | null;
  material: string | null;
  width: number | null;
  height: number | null;
  length: number | null;
  thickness: number | null;
  coverageArea: number | null;
  measurementUnit: MeasurementUnit | null;
  sellingUnit: SellingUnit;
  sellingPrice: number | null;
  mrp: number | null;
  gstRate: number | null;
  stockQuantity: number | null;
  minOrderQuantity: number | null;
  variantCount: number;
  searchTags: string[];
  status: ProductStatus;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface ProductPrivatePricing {
  productId: string;
  supplierId: string | null;
  purchasePrice: number | null;
  currency: 'INR' | 'USD' | 'EUR';
  supplierDiscountPercent: number | null;
  confidentialNotes: string | null;
  updatedBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface ProductVariant {
  id: string;
  productId: string;
  variantSku: string;
  label: string;
  colour: string | null;
  finish: string | null;
  imageRef: string | null;
  sellingPrice: number | null;
  mrp: number | null;
  stockQuantity: number | null;
  status: ProductStatus;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface MediaAsset {
  id: string;
  namespace: StorageNamespace;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hash: string | null;
  widthPx: number | null;
  heightPx: number | null;
  linkedProductId: string | null;
  linkedCatalogueId: string | null;
  isImmutable: boolean;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface ImportJob {
  id: string;
  catalogueId: string | null;
  supplierId: string | null;
  sourcePdfPath: string;
  fileName: string;
  status: ImportJobStatus;
  totalPages: number;
  processedPages: number;
  checkpointPage: number;
  retryCount: number;
  idempotencyKey: string;
  errorMessage: string | null;
  createdBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: TimestampLike;
  schemaVersion: number;
}

export interface AppSettings {
  id: string;
  defaultLocale: Locale;
  defaultPageSize: number;
  maxPdfSizeMb: number;
  maxImageSizeMb: number;
  dailyAiExtractionQuota: number;
  dailyReadAlertThreshold: number;
  enableDuplicateHashCheck: boolean;
  updatedBy: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  schemaVersion: number;
}

export interface DashboardMetrics {
  totalProducts: number;
  draftProducts: number;
  reviewedProducts: number;
  publishedProducts: number;
  archivedProducts: number;
  categoriesCount: number;
  subcategoriesCount: number;
  brandsCount: number;
  suppliersCount: number;
  cataloguesCount: number;
  importJobsCount: number;
  mediaAssetsCount: number;
}

export interface DefaultCategoryTemplate {
  name: string;
  nameHi: string;
  slug: string;
  defaultSellingUnit: SellingUnit;
  description: string;
}

export const INITIAL_CATEGORY_TEMPLATES: DefaultCategoryTemplate[] = [
  {
    name: 'Wallpaper',
    nameHi: 'वॉलपेपर',
    slug: 'wallpaper',
    defaultSellingUnit: 'roll',
    description: 'Textured, non-woven, vinyl, and grasscloth decorative wall coverings.',
  },
  {
    name: 'Wall Panels',
    nameHi: 'वॉल पैनल',
    slug: 'wall-panels',
    defaultSellingUnit: 'panel',
    description: 'Fluted WPC, charcoal louvers, acoustic slats, and decorative 3D panels.',
  },
  {
    name: 'Flooring',
    nameHi: 'फ्लोरिंग',
    slug: 'flooring',
    defaultSellingUnit: 'sqft',
    description: 'SPC, engineered timber, laminate planks, and vinyl floor systems.',
  },
  {
    name: 'Blinds',
    nameHi: 'ब्लाइंड्स',
    slug: 'blinds',
    defaultSellingUnit: 'sqft',
    description: 'Roller, zebra, roman, wooden venetian, and motorized window blinds.',
  },
  {
    name: 'Glass Film',
    nameHi: 'ग्लास फिल्म',
    slug: 'glass-film',
    defaultSellingUnit: 'rft',
    description: 'Frosted privacy, fluted architectural, solar control, and decorative glass films.',
  },
  {
    name: 'UV Sheets',
    nameHi: 'यूवी शीट्स',
    slug: 'uv-sheets',
    defaultSellingUnit: 'sheet',
    description: 'High-gloss UV marble sheets, acrylic laminates, and book-matched panels.',
  },
  {
    name: 'Artificial Grass',
    nameHi: 'कृत्रिम घास',
    slug: 'artificial-grass',
    defaultSellingUnit: 'sqft',
    description: 'Balcony, terrace, and architectural landscape synthetic turf mats.',
  },
  {
    name: 'Artificial Plants',
    nameHi: 'कृत्रिम पौधे',
    slug: 'artificial-plants',
    defaultSellingUnit: 'piece',
    description: 'Vertical garden mats, faux foliage, and curated architectural planters.',
  },
  {
    name: 'Windows and Frames',
    nameHi: 'खिड़कियां और फ्रेम',
    slug: 'windows-and-frames',
    defaultSellingUnit: 'piece',
    description: 'Slimline aluminum window systems, mouldings, trims, and decorative frames.',
  },
];
