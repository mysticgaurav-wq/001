import React, { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SignInGate } from './components/auth/SignInGate';
import { AdminShell } from './components/layout/AdminShell';
import { DashboardView } from './components/modules/DashboardView';
import { ProductsView } from './components/modules/ProductsView';
import { CategoriesView } from './components/modules/CategoriesView';
import { SuppliersBrandsView } from './components/modules/SuppliersBrandsView';
import { CataloguesView } from './components/modules/CataloguesView';
import {
  BackupExportView,
  BulkImageUploadView,
  ImportHistoryView,
  MediaLibraryView,
  PdfImporterView,
} from './components/modules/FutureModulesViews';
import { SettingsView } from './components/modules/SettingsView';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LocaleProvider } from './contexts/LocaleContext';
import { AdminModuleId } from './types/domain';

function StudioRouter() {
  const { firebaseUser, loading, isAdmin } = useAuth();
  const [activeModule, setActiveModule] = useState<AdminModuleId>('dashboard');

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="font-editorial text-2xl font-semibold text-[#2B211A]">
            Walldecor99 Catalogue Studio
          </p>
          <p className="text-xs text-[#8A796B]">Verifying Firebase session…</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !isAdmin) {
    return <SignInGate />;
  }

  const renderModule = () => {
    switch (activeModule) {
      case 'dashboard':
        return <DashboardView onNavigate={setActiveModule} />;
      case 'products':
        return <ProductsView />;
      case 'categories':
        return <CategoriesView />;
      case 'suppliers-brands':
        return <SuppliersBrandsView />;
      case 'catalogues':
        return <CataloguesView />;
      case 'pdf-importer':
        return <PdfImporterView />;
      case 'bulk-image-upload':
        return <BulkImageUploadView />;
      case 'media-library':
        return <MediaLibraryView />;
      case 'import-history':
        return <ImportHistoryView />;
      case 'backup-export':
        return <BackupExportView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView onNavigate={setActiveModule} />;
    }
  };

  return (
    <AdminShell activeModule={activeModule} onSelectModule={setActiveModule}>
      {renderModule()}
    </AdminShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LocaleProvider>
        <AuthProvider>
          <StudioRouter />
        </AuthProvider>
      </LocaleProvider>
    </ErrorBoundary>
  );
}
