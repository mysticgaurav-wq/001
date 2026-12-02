import React, { useState } from 'react';
import { Check, Copy, Globe, Lock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';
import { FIREBASE_META } from '../../firebase';

const HERO_IMAGE = '/src/assets/images/walldecor_studio_hero_1796197880532.jpg';

export function SignInGate() {
  const {
    firebaseUser,
    signingIn,
    isAdmin,
    authReason,
    adminRecordState,
    connectionStatus,
    error,
    signInWithGoogle,
    signOutUser,
    refreshAuth,
  } = useAuth();
  const { t, toggleLocale } = useLocale();
  const [heroBroken, setHeroBroken] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);

  const isUnauthorizedSignedIn = Boolean(firebaseUser && !isAdmin);

  const handleCopyUid = async () => {
    if (!firebaseUser?.uid || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(firebaseUser.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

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
                  <p className="text-sm text-[#635347] leading-relaxed mb-5">
                    {t.accessDeniedBody}
                  </p>

                  <div className="p-4 rounded-lg bg-[#F3ECE1] border border-[#E5DBCC] text-xs text-[#635347] space-y-2 mb-5">
                    <div>
                      Signed-in account:{' '}
                      <span className="font-mono text-[#2B211A]">{firebaseUser?.email}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        Firebase UID:{' '}
                        <span className="font-mono text-[#2B211A] break-all">
                          {firebaseUser?.uid}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyUid()}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#2B211A] bg-[#FFFDF9] border border-[#DFCEB2] rounded hover:bg-[#FAF7F2] shrink-0 cursor-pointer"
                        aria-label="Copy Firebase UID"
                      >
                        {copiedUid ? (
                          <Check className="w-3 h-3 text-[#2E5A3E]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3 text-[#9A7944]" aria-hidden="true" />
                        )}
                        <span>{copiedUid ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <div>
                      Authorization state:{' '}
                      <span className="font-mono text-[#2B211A]">{authReason}</span>
                      {' · '}
                      <span className="font-mono text-[#635347]">
                        /admins/{'{uid}'}: {adminRecordState}
                      </span>
                    </div>
                    <div>
                      Target database:{' '}
                      <span className="font-mono text-[#2B211A] break-all">
                        {FIREBASE_META.projectId} / {FIREBASE_META.firestoreDatabaseId}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-[#8A796B] leading-relaxed mb-5">
                    Share your Firebase UID above with an active super administrator to request
                    authorization in <span className="font-mono">/admins/{'{uid}'}</span>.
                  </p>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void refreshAuth()}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-[#D8C9B0] bg-[#FAF7F2] text-[#2B211A] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Re-check Admin Access</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void signOutUser()}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium rounded-lg bg-[#2B211A] text-[#FAF7F2] hover:bg-[#3F3127] transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t.signOut}</span>
                    </button>
                  </div>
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
