# Walldecor99 Catalogue Studio — Development Roadmap

## Phase 1A — Catalogue Studio & Scalable Backend Foundation (Current — Complete)
- Luxury interior-design admin dashboard (ivory, warm beige, dark walnut, champagne gold; English & Hindi i18n-ready; collapsible desktop sidebar & mobile drawer)
- Firebase Authentication (Google Sign-In), explicit super-admin bootstrap, deny-by-default Firestore & Storage rules
- Node.js / Express secure API (`/api/v1/*`) with Firebase ID token verification, rate limiting, and Zod validation
- Real Cloud Firestore persistence & cursor pagination for Categories, Subcategories, Suppliers, Brands, Catalogues, Products, isolated Private Pricing, Product Variants, App Settings, and Audit Logs
- Documentation, composite indexes, and automated unit + security tests

## Phase 1B — Automated PDF Ingestion & Media Processing Pipeline (Next)
- Resumable multi-PDF uploads into private `raw-pdfs/` GCS bucket
- Independent Python Cloud Run Job worker (PyMuPDF rendering, embedded image extraction, OCR)
- Auto-cropping + interactive manual cropper UI
- Server-side Gemini AI structured attribute extraction (strict null preservation)
- SHA-256 / perceptual duplicate image detection, WebP optimization, thumbnail generation
- Bulk Review & Bulk Publish workflow with checkpoint-based retry recovery
- Scheduled Firestore exports to private `exports/` GCS namespace

## Phase 2 — Public E-Commerce Storefront & WhatsApp Commerce
- Public read rules strictly for `products` where `status == 'published'` (zero exposure of `suppliers` or `privatePricing`)
- Searchable public catalogue with SEO-friendly category/product pages
- Material calculators (wallpaper roll calculator, flooring sqft + wastage, blinds sizing)
- Instant WhatsApp inquiry & order basket integration
- Customer accounts, shopping cart, and PDF quotation generator

## Phase 3 — Commercial Operations, AI Visualizer & Mobile Apps
- Payment gateway integration, inventory reservations, GST-compliant invoicing, and shipping trackers
- AI Wall Visualizer allowing customers to preview curated Walldecor99 wallpapers and fluted wall panels on room photos
- Native/cross-platform Android and iOS apps sharing the exact same canonical Firestore product and optimized media architecture
