"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/utils/supabase/client";
import { sanitizeNextPath, STUDENT_ALLOWED_NEXT_PREFIXES } from "@/utils/auth-url";
import { isInAppBrowser } from "@/lib/registration-utils";
import {
  FiAlertCircle,
  FiArrowLeft,
  FiArrowRight,
  FiBookOpen,
  FiCheckCircle,
  FiExternalLink,
  FiFileText,
  FiInfo,
  FiLoader,
  FiShield,
  FiX,
} from "react-icons/fi";

type PolicyTab = "writing" | "publication";

export default function MasukPage() {
  const t = useTranslations("MasukPage");
  const locale = useLocale();
  const isRtl = locale === "ar";

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [activePolicyTab, setActivePolicyTab] = useState<PolicyTab>("writing");

  const policyDialogRef = useRef<HTMLDialogElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  const inAppBrowser = useSyncExternalStore(
    () => () => {},
    () => isInAppBrowser(navigator.userAgent || ""),
    () => false
  );

  const hasUrlError = useSyncExternalStore(
    () => () => {},
    () => {
      const params = new URLSearchParams(window.location.search);
      return params.has("error") || params.has("error_code");
    },
    () => false
  );

  // Bersihkan hash fragment dari URL (mis. #error=server_error dari Supabase)
  // agar tidak terlihat di address bar dan tidak bisa dibaca JS lain
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  // Sinkronkan state modal dengan native top-layer <dialog>
  useEffect(() => {
    const dialog = policyDialogRef.current;
    if (!dialog) return;
    dialog.setAttribute("closedby", "any");
    if (policyModalOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [policyModalOpen]);

  const handleOpenPolicy = useCallback((tab: PolicyTab) => {
    setActivePolicyTab(tab);
    setPolicyModalOpen(true);
  }, []);

  const handleClosePolicy = useCallback(() => {
    setPolicyModalOpen(false);
  }, []);

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setError(null);

    const params = new URLSearchParams(window.location.search);
    const nextParam = params.get("next");
    const safeNext = sanitizeNextPath(nextParam, window.location.origin, STUDENT_ALLOWED_NEXT_PREFIXES);
    const targetNext = safeNext || "/dashboard";

    // Simpan tujuan redirect di cookie (bukan query param redirectTo) agar selalu lolos allowlist Redirect URL Supabase
    document.cookie = `auth_next=${encodeURIComponent(targetNext)}; path=/; max-age=600; SameSite=Lax`;
    document.cookie = `auth_flow=student; path=/; max-age=600; SameSite=Lax`;

    const supabase = createClient();

    const { error: signInError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: {
          prompt: "select_account",
        },
      },
    });

    if (signInError) {
      console.error("[masuk] Google sign in error:", signInError.message);
      setError(t("loginFailedCampus"));
      setIsLoading(false);
    }
  };

  const displayError = error || (hasUrlError ? t("loginFailedCampus") : null);
  const homeHref = locale === "id" ? "/" : `/${locale}`;
  const BackIcon = isRtl ? FiArrowRight : FiArrowLeft;

  const writingRules = [
    { title: t("writingRule1Title"), desc: t("writingRule1Desc") },
    { title: t("writingRule2Title"), desc: t("writingRule2Desc") },
    { title: t("writingRule3Title"), desc: t("writingRule3Desc") },
    { title: t("writingRule4Title"), desc: t("writingRule4Desc") },
  ];

  const publicationRules = [
    { title: t("pubRule1Title"), desc: t("pubRule1Desc") },
    { title: t("pubRule2Title"), desc: t("pubRule2Desc") },
    { title: t("pubRule3Title"), desc: t("pubRule3Desc") },
    { title: t("pubRule4Title"), desc: t("pubRule4Desc") },
  ];

  const activeRules = activePolicyTab === "writing" ? writingRules : publicationRules;

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className="min-h-dvh bg-surface-variant/30 flex items-center justify-center px-3.5 py-6 sm:p-6 pb-20 sm:pb-6 relative overflow-x-clip"
    >
      {/* Background Decor (isolated inside clip box so page scrolls cleanly on short phones) */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        <div className="absolute top-0 right-0 w-72 h-72 sm:w-[500px] sm:h-[500px] bg-primary/5 rounded-full blur-[90px] sm:blur-[100px] -translate-y-1/2 translate-x-1/3" />
        <div className="absolute bottom-0 left-0 w-64 h-64 sm:w-[400px] sm:h-[400px] bg-secondary/5 rounded-full blur-[70px] sm:blur-[80px] translate-y-1/3 -translate-x-1/4" />
      </div>

      {/* Card Form */}
      <div className="w-full max-w-md bg-surface rounded-2xl sm:rounded-[2rem] shadow-xl p-5 sm:p-9 relative z-10 border border-outline-variant/20 animate-fade-up">
        {/* Tombol Kembali ke Beranda */}
        <Link
          href={homeHref}
          className="inline-flex items-center gap-2 min-h-10 -ms-1 px-1.5 rounded-lg text-on-surface-variant hover:text-primary transition-colors text-xs sm:text-sm font-semibold mb-3 sm:mb-5"
        >
          <BackIcon size={17} aria-hidden="true" />
          <span>{t("backHome")}</span>
        </Link>

        {/* Header Portal */}
        <div className="flex flex-col items-center text-center mb-5 sm:mb-7">
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-primary/5 rounded-2xl flex items-center justify-center p-2.5 sm:p-3 mb-3.5 sm:mb-5 shadow-inner">
            <Image
              src="/images/logo2.webp"
              alt="Logo BEM STMIK Tazkia"
              width={80}
              height={80}
              className="w-full h-full object-contain hover:scale-105 transition-transform"
              priority
            />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-on-background mb-1.5 text-balance">
            {t("title")}
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant text-pretty leading-relaxed">
            {t("subtitle")}
          </p>
        </div>

        {/* Kotak Pesan Error Generik */}
        {displayError && (
          <div className="p-3 sm:p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-red-600 text-xs sm:text-sm flex items-start gap-2.5 animate-fade-in mb-4 sm:mb-6">
            <FiAlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-snug text-pretty">{displayError}</p>
          </div>
        )}

        {/* Panduan akun kampus */}
        <div className="flex items-start gap-2.5 bg-primary/5 border border-primary/20 rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 mb-4 sm:mb-5">
          <FiInfo size={16} className="text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs sm:text-sm text-on-surface-variant leading-snug text-pretty">
            {t("campusHint")}
          </p>
        </div>

        {/* Tombol Google OAuth */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={isLoading}
          className="w-full min-h-12 bg-surface border border-outline-variant/40 text-on-background font-bold py-3 px-4 sm:py-3.5 sm:px-5 rounded-xl hover:bg-surface-variant/30 hover:border-outline-variant transition-all duration-300 flex items-center justify-center gap-2.5 sm:gap-3 text-[13px] sm:text-sm leading-snug text-center cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed shadow-sm"
        >
          {isLoading ? (
            <FiLoader size={18} className="animate-spin text-primary shrink-0" aria-hidden="true" />
          ) : (
            <svg className="shrink-0" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
          )}
          <span>{t("googleBtn")}</span>
        </button>

        {inAppBrowser && (
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 leading-relaxed">
            <FiExternalLink size={14} className="shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <span>{t("inAppBrowserHint")}</span>
          </div>
        )}

        {/* Interactive Clickable Terms & Policy Notice */}
        <p className="text-[11px] sm:text-xs text-center text-on-surface-variant/85 mt-5 sm:mt-6 text-pretty leading-relaxed">
          {t("termsPrefix")}
          <button
            type="button"
            onClick={() => handleOpenPolicy("writing")}
            className="font-bold text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary hover:text-primary/80 transition-colors cursor-pointer"
          >
            {t("writingGuidelinesLink")}
          </button>
          {t("termsAndWord")}
          <button
            type="button"
            onClick={() => handleOpenPolicy("publication")}
            className="font-bold text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary hover:text-primary/80 transition-colors cursor-pointer"
          >
            {t("publicationPolicyLink")}
          </button>
          {t("termsSuffix")}
        </p>
      </div>

      {/* Native Accessible Dialog: Writing Guidelines & Publication Policies */}
      <dialog
        ref={policyDialogRef}
        dir={isRtl ? "rtl" : "ltr"}
        aria-labelledby="masuk-policy-dialog-title"
        onClose={handleClosePolicy}
        onPointerDown={(e) => {
          backdropPointerDownRef.current = e.target === policyDialogRef.current;
        }}
        onPointerUp={(e) => {
          if (backdropPointerDownRef.current && e.target === policyDialogRef.current) {
            handleClosePolicy();
          }
          backdropPointerDownRef.current = false;
        }}
        className="m-auto w-[calc(100vw-1.5rem)] max-w-[560px] max-h-[84dvh] rounded-2xl sm:rounded-3xl border border-outline-variant/40 bg-surface p-0 text-on-surface shadow-2xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs open:flex open:flex-col overflow-hidden"
      >
        {/* Dialog Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-5 border-b border-outline-variant/25 bg-surface shrink-0">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <FiShield size={18} aria-hidden="true" />
              </div>
              <h2
                id="masuk-policy-dialog-title"
                className="font-heading text-sm sm:text-lg font-extrabold text-on-surface leading-snug text-balance"
              >
                {t("policyModalTitle")}
              </h2>
            </div>

            <button
              type="button"
              onClick={handleClosePolicy}
              aria-label={t("policyUnderstandBtn")}
              className="w-9 h-9 rounded-xl bg-surface-variant/40 hover:bg-surface-variant text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center shrink-0"
            >
              <FiX size={16} />
            </button>
          </div>

          <p className="text-[11px] sm:text-xs text-on-surface-variant mt-2.5 leading-relaxed text-pretty">
            {t("policyIntroDesc")}
          </p>

          {/* Policy Section Switcher Tabs */}
          <div
            role="tablist"
            className="grid grid-cols-2 gap-1 sm:gap-1.5 mt-3.5 p-1 rounded-xl sm:rounded-2xl bg-surface-variant/35 border border-outline-variant/25"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activePolicyTab === "writing"}
              onClick={() => setActivePolicyTab("writing")}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                activePolicyTab === "writing"
                  ? "bg-surface text-primary shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <FiBookOpen size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{t("tabWritingGuidelines")}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activePolicyTab === "publication"}
              onClick={() => setActivePolicyTab("publication")}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                activePolicyTab === "publication"
                  ? "bg-surface text-primary shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <FiFileText size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{t("tabPublicationPolicy")}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Rules Body */}
        <div className="dialog-scroll p-3.5 sm:p-5 overflow-y-auto flex-1 space-y-2.5 sm:space-y-3 bg-surface-variant/15">
          {activeRules.map((rule, index) => (
            <div
              key={`${activePolicyTab}-${index}`}
              className="rounded-xl sm:rounded-2xl bg-surface border border-outline-variant/30 p-3 sm:p-4 shadow-2xs flex items-start gap-2.5 sm:gap-3"
            >
              <span className="w-6 h-6 rounded-full bg-primary/10 text-primary text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-xs sm:text-sm font-extrabold text-on-surface leading-snug">
                  {rule.title}
                </h3>
                <p className="text-[11px] sm:text-xs text-on-surface-variant mt-1 leading-relaxed text-pretty">
                  {rule.desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Dialog Footer */}
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-t border-outline-variant/25 bg-surface flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={handleClosePolicy}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-10 px-5 py-2.5 rounded-xl bg-primary text-white text-xs sm:text-sm font-bold hover:bg-primary/90 active:scale-[0.99] transition-all cursor-pointer shadow-xs"
          >
            <FiCheckCircle size={15} aria-hidden="true" />
            <span>{t("policyUnderstandBtn")}</span>
          </button>
        </div>
      </dialog>
    </div>
  );
}
