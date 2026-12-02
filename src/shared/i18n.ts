import { AdminModuleId, Locale } from '../types/domain';

const en = {
  brandTitle: 'Walldecor99',
  brandSubtitle: 'Catalogue Studio',
  signInTitle: 'Walldecor99 Catalogue Studio',
  signInSubtitle:
    'Centralized interior material catalogue administration, supplier registry, and scalable product database.',
  signInButton: 'Sign in with Google',
  signingIn: 'Verifying credentials…',
  signOut: 'Sign out',
  adminOnlyNotice:
    'Authorized studio administrators only. Newly signed-in accounts do not receive automatic admin privileges.',
  accessDeniedTitle: 'Administrator Access Required',
  accessDeniedBody:
    'Your Google account is signed in, but it has not been granted an administrator role in Walldecor99 Catalogue Studio.',
  comingNextPhase: 'Coming in Phase 1B',
  liveDatabase: 'Live Cloud Firestore',
  languageToggle: 'हिन्दी',
  nav: {
    dashboard: 'Dashboard',
    'pdf-importer': 'PDF Importer',
    'bulk-image-upload': 'Bulk Image Upload',
    products: 'Product Manager',
    catalogues: 'Catalogue Manager',
    categories: 'Category Manager',
    'suppliers-brands': 'Suppliers & Brands',
    'media-library': 'Media Library',
    'import-history': 'Import History',
    'backup-export': 'Backup & Export',
    settings: 'Settings',
  } as Record<AdminModuleId, string>,
  common: {
    save: 'Save',
    cancel: 'Cancel',
    edit: 'Edit',
    archive: 'Archive',
    restore: 'Restore',
    create: 'Create',
    search: 'Search',
    loading: 'Loading records…',
    refresh: 'Refresh',
    previous: 'Previous',
    next: 'Next',
    active: 'Active',
    archived: 'Archived',
    all: 'All',
    status: 'Status',
    actions: 'Actions',
    noRecords: 'No records found in Firestore yet.',
  },
  statusLabels: {
    draft: 'Draft',
    reviewed: 'Reviewed',
    published: 'Published',
    archived: 'Archived',
  },
};

const hi: typeof en = {
  brandTitle: 'वॉलडेकोर99',
  brandSubtitle: 'कैटलॉग स्टूडियो',
  signInTitle: 'वॉलडेकोर99 कैटलॉग स्टूडियो',
  signInSubtitle:
    'इंटीरियर डिज़ाइन उत्पाद कैटलॉग प्रबंधन, सप्लायर रजिस्ट्री और स्केलेबल उत्पाद डेटाबेस।',
  signInButton: 'Google से साइन इन करें',
  signingIn: 'सत्यापन जारी है…',
  signOut: 'साइन आउट',
  adminOnlyNotice:
    'केवल अधिकृत स्टूडियो एडमिन के लिए। नए खातों को स्वतः एडमिन अधिकार नहीं मिलते।',
  accessDeniedTitle: 'एडमिन अनुमति आवश्यक है',
  accessDeniedBody:
    'आपका Google खाता साइन इन है, लेकिन इसे वॉलडेकोर99 कैटलॉग स्टूडियो में एडमिन भूमिका नहीं दी गई है।',
  comingNextPhase: 'फेज 1B में उपलब्ध होगा',
  liveDatabase: 'लाइव क्लाउड फायरस्टोर',
  languageToggle: 'English',
  nav: {
    dashboard: 'डैशबोर्ड',
    'pdf-importer': 'पीडीएफ इम्पोर्टर',
    'bulk-image-upload': 'बल्क इमेज अपलोड',
    products: 'उत्पाद प्रबंधन',
    catalogues: 'कैटलॉग प्रबंधन',
    categories: 'श्रेणी प्रबंधन',
    'suppliers-brands': 'सप्लायर और ब्रांड',
    'media-library': 'मीडिया लाइब्रेरी',
    'import-history': 'इम्पोर्ट इतिहास',
    'backup-export': 'बैकअप और एक्सपोर्ट',
    settings: 'सेटिंग्स',
  },
  common: {
    save: 'सहेजें',
    cancel: 'रद्द करें',
    edit: 'संपादित करें',
    archive: 'आर्काइव',
    restore: 'पुनर्स्थापित करें',
    create: 'नया जोड़ें',
    search: 'खोजें',
    loading: 'डेटा लोड हो रहा है…',
    refresh: 'रिफ्रेश',
    previous: 'पिछला',
    next: 'अगला',
    active: 'सक्रिय',
    archived: 'आर्काइव्ड',
    all: 'सभी',
    status: 'स्थिति',
    actions: 'क्रियाएँ',
    noRecords: 'अभी तक फायरस्टोर में कोई रिकॉर्ड नहीं है।',
  },
  statusLabels: {
    draft: 'ड्राफ्ट',
    reviewed: 'समीक्षित',
    published: 'प्रकाशित',
    archived: 'आर्काइव्ड',
  },
};

export const dictionaries = { en, hi };

export function getDictionary(locale: Locale) {
  return dictionaries[locale] ?? dictionaries.en;
}
