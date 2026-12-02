import React, { useState } from 'react';
import {
  BookOpen,
  Building2,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  FileUp,
  FolderTree,
  Globe,
  History,
  Image as ImageIcon,
  Images,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';
import { AdminModuleId } from '../../types/domain';

interface NavItem {
  id: AdminModuleId;
  icon: React.ComponentType<{ className?: string }>;
  group: 'core' | 'pipeline' | 'system';
  isPhase1B?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', icon: LayoutDashboard, group: 'core' },
  { id: 'products', icon: Package, group: 'core' },
  { id: 'categories', icon: FolderTree, group: 'core' },
  { id: 'suppliers-brands', icon: Building2, group: 'core' },
  { id: 'catalogues', icon: BookOpen, group: 'core' },
  { id: 'pdf-importer', icon: FileUp, group: 'pipeline', isPhase1B: true },
  { id: 'bulk-image-upload', icon: Images, group: 'pipeline', isPhase1B: true },
  { id: 'media-library', icon: ImageIcon, group: 'pipeline', isPhase1B: true },
  { id: 'import-history', icon: History, group: 'pipeline', isPhase1B: true },
  { id: 'backup-export', icon: DatabaseBackup, group: 'system', isPhase1B: true },
  { id: 'settings', icon: Settings, group: 'system' },
];

interface AdminShellProps {
  activeModule: AdminModuleId;
  onSelectModule: (moduleId: AdminModuleId) => void;
  children: React.ReactNode;
}

export function AdminShell({
  activeModule,
  onSelectModule,
  children,
}: AdminShellProps) {
  const { firebaseUser, role, signOutUser } = useAuth();
  const { t, toggleLocale } = useLocale();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNavClick = (id: AdminModuleId) => {
    onSelectModule(id);
    setMobileOpen(false);
  };

  const renderNavSection = (
    group: NavItem['group'],
    heading: string,
    compact: boolean,
  ) => {
    const items = NAV_ITEMS.filter((item) => item.group === group);
    return (
      <div className="mb-5">
        {!compact && (
          <p className="px-3 mb-1.5 text-[11px] font-medium text-[#8A796B] tracking-wide">
            {heading}
          </p>
        )}
        <ul className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = activeModule === item.id;
            const label = t.nav[item.id];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  title={compact ? label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#2B211A] text-[#FAF7F2] font-medium'
                      : 'text-[#4B3D33] hover:bg-[#EAE0D0] hover:text-[#2B211A]'
                  } ${compact ? 'justify-center' : 'justify-between'}`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#D9BE8F]' : 'text-[#8A796B]'
                      }`}
                    />
                    {!compact && <span className="truncate">{label}</span>}
                  </span>
                  {!compact && item.isPhase1B && (
                    <span
                      className={`text-[10px] font-mono shrink-0 ${
                        isActive ? 'text-[#D9BE8F]' : 'text-[#8A796B]'
                      }`}
                    >
                      1B
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const sidebarContent = (compact: boolean) => (
    <div className="flex flex-col h-full">
      <div
        className={`h-16 px-4 border-b border-[#E5DBCC] flex items-center ${
          compact ? 'justify-center' : 'justify-between'
        }`}
      >
        <button
          type="button"
          onClick={() => handleNavClick('dashboard')}
          className="font-editorial text-2xl font-semibold tracking-tight text-[#2B211A] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {compact ? 'W99' : t.brandTitle}
        </button>
        {!compact && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            aria-label="Collapse sidebar"
            className="hidden lg:inline-flex p-1.5 rounded-md text-[#8A796B] hover:text-[#2B211A] hover:bg-[#EAE0D0] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav aria-label="Studio modules" className="flex-1 overflow-y-auto px-3 py-4">
        {renderNavSection('core', 'Catalogue Operations', compact)}
        {renderNavSection('pipeline', 'Import & Media (Phase 1B)', compact)}
        {renderNavSection('system', 'Administration', compact)}
      </nav>

      <div className="p-3 border-t border-[#E5DBCC]">
        {compact ? (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            aria-label="Expand sidebar"
            className="w-full flex items-center justify-center p-2.5 rounded-lg text-[#635347] hover:bg-[#EAE0D0] transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <div className="px-2 py-1.5 text-xs text-[#635347]">
            <p className="font-medium text-[#2B211A] truncate">
              {firebaseUser?.displayName || firebaseUser?.email}
            </p>
            <p className="text-[11px] text-[#8A796B] font-mono mt-0.5">
              {role.replace('_', ' ')}
            </p>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2B211A] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-[#F3ECE1] border-r border-[#E5DBCC] sticky top-0 h-screen transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
      >
        {sidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#2B211A]/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] bg-[#F3ECE1] border-r border-[#E5DBCC] h-full flex flex-col">
            <div className="absolute top-3.5 right-3">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-lg text-[#635347] hover:bg-[#EAE0D0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {sidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-[#FAF7F2] border-b border-[#E5DBCC] sticky top-0 z-30 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-[#2B211A] hover:bg-[#F3ECE1] transition-colors cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#8A796B] whitespace-nowrap">
                {t.brandSubtitle}
              </span>
              <span className="hidden sm:inline text-[#C9B9A0]" aria-hidden="true">
                /
              </span>
              <h1 className="font-sans text-sm sm:text-base font-semibold text-[#2B211A] truncate">
                {t.nav[activeModule]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#635347] hover:text-[#2B211A] bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg hover:bg-[#F3ECE1] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Toggle English or Hindi language"
            >
              <Globe className="w-3.5 h-3.5 text-[#B8965E]" aria-hidden="true" />
              <span>{t.languageToggle}</span>
            </button>

            <button
              type="button"
              onClick={() => void signOutUser()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#635347] hover:text-[#2B211A] bg-[#FFFDF9] border border-[#E5DBCC] rounded-lg hover:bg-[#F3ECE1] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Sign out of Walldecor99 Studio"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{t.signOut}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
