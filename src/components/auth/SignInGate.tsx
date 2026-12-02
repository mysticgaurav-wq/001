import React, { useState } from 'react';
import { Globe, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';

const HERO_IMAGE = '/src/assets/images/walldecor_studio_hero_1796197880532.jpg';

export function SignInGate() {
  const {
    firebaseUser,
    signingIn,
    isAdmin,
    authReason,
    connectionStatus,
    error,
    signInWithGoogle,
    signOutUser,
  } = useAuth();
  const { t, toggleLocale } = useLocale();
  const [heroBroken, setHeroBroken] = useState(false);

  const isUnauthorizedSignedIn = Boolean(firebaseUser && !isAdmin);

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#2B211A] flex flex-col">
      <header className="w-full border-b border-[#E5DBCC] bg-[#FAF7F2]">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-editorial text-2xl font-semibold tracking-tight text-[#2B211A] whitespace-nowrap shrink-0">
            {t.brandTitle}
          </span>
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#635347] hover:text-[#2B211A] border border-[#E5DBCC] rounded-lg bg-[#FFFDF9] hover:bg-[#F3ECE1] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Switch interface language"
            >
              <Globe className="w-3.5 h-3.5 text-[#B8965E]" aria-hidden="true" />
              <span>{t.languageToggle}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 bg-[#FFFDF9] border border-[#E5DBCC] rounded-2xl overflow-hidden items-stretch">
          <div className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-[#9A7944] tracking-wide mb-3">
                Walldecor99 · Interior Material Administration
              </p>

              {isUnauthorizedSignedIn ? (
                <>
                  <div className="flex items-center gap-2.5 text-[#991B1B] mb-3">
                    <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <h1 className="text-3xl font-semibold text-[#2B211A]">
                      {t.accessDeniedTitle}
                    </h1>
                  </div>
                  <p className="text-sm text-[#635347] leading-relaxed mb-6">
                    {t.accessDeniedBody}
                  </p>
                  <div className="p-4 rounded-lg bg-[#F3ECE1] border border-[#E5DBCC] text-xs text-[#635347] space-y-1.5 mb-8">
                    <div>
                      Signed-in account:{' '}
                      <span className="font-mono text-[#2B211A]">{firebaseUser?.email}</span>
                    </div>
                    <div>
                      Authorization state:{' '}
                      <span className="font-mono text-[#2B211A]">{authReason}</span>
                    </div>
                    <p className="pt-1 text-[#635347]">
                      Ask a super administrator to register your UID in the Firestore{' '}
                      <span className="font-mono">/admins</span> collection before signing in again.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium rounded-lg bg-[#2B211A] text-[#FAF7F2] hover:bg-[#3F3127] transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" aria-hidden="true" />
                    <span>{t.signOut}</span>
                  </button>
                </>
              ) : (
                <>
                  <h1 className="text-3xl sm:text-4xl font-semibold text-[#2B211A] leading-tight mb-4">
                    {t.signInTitle}
                  </h1>
                  <p className="text-sm text-[#635347] leading-relaxed mb-8">
                    {t.signInSubtitle}
                  </p>

                  {error && (
                    <div
                      role="alert"
                      className="mb-6 p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void signInWithGoogle()}
                    className="w-full inline-flex items-center justify-center gap-3 px-5 py-3.5 text-sm font-medium rounded-lg bg-[#2B211A] text-[#FAF7F2] hover:bg-[#3F3127] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Lock className="w-4 h-4 text-[#D9BE8F]" aria-hidden="true" />
                    <span>{signingIn ? t.signingIn : t.signInButton}</span>
                  </button>

                  <p className="mt-4 text-xs text-[#8A796B] leading-relaxed">
                    {t.adminOnlyNotice}
                  </p>
                </>
              )}
            </div>

            <div className="mt-10 pt-6 border-t border-[#EDE4D6] flex flex-wrap items-center justify-between gap-2 text-xs text-[#8A796B]">
              <span>Firebase Authentication · Cloud Firestore</span>
              <span className="font-mono">
                {connectionStatus === 'connected'
                  ? 'Firestore Reachable'
                  : connectionStatus === 'offline'
                    ? 'Firestore Offline'
                    : 'Checking Firestore'}
              </span>
            </div>
          </div>

          <div className="lg:col-span-6 bg-[#F3ECE1] relative min-h-[280px] lg:min-h-[500px]">
            {!heroBroken ? (
              <img
                src={HERO_IMAGE}
                alt="Curated interior design materials including travertine slab, fluted dark walnut wall panel, linen wallpaper swatch, and brushed brass scale"
                referrerPolicy="no-referrer"
                onError={() => setHeroBroken(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col justify-end p-8 bg-gradient-to-br from-[#EFE6D8] to-[#DFD1BC]">
                <p className="font-editorial text-2xl text-[#2B211A]">
                  Walldecor99 Material Archive
                </p>
                <p className="text-xs text-[#635347] mt-1">
                  Wallpaper · Wall Panels · Flooring · Blinds · UV Sheets
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 pt-16 px-6 pb-6 bg-gradient-to-t from-[#1E1611]/92 via-[#1E1611]/68 to-transparent text-[#FAF7F2]">
              <p className="text-xs font-medium tracking-wide text-[#EFE1C6]">
                Centralized Catalogue Foundation · Phase 1A
              </p>
              <p className="font-editorial text-xl mt-1 text-[#FAF7F2]">
                Structured product architecture built for scale across 100,000+ SKUs.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
