"use client";

import React, { useEffect, useState, useRef, useMemo } from "react";
import { usePathname, useRouter } from "next/navigation";
import SafeLottie from "@/components/ui/SafeLottie";
import { createClient } from "@/utils/supabase/client";
import {
  getPublicMaintenanceSettings,
  getFreshPublicMaintenanceSettings,
} from "@/actions/public-settings";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiTool, FiClock, FiRefreshCw,
  FiCheckCircle, FiX, FiStar, FiArrowRight, FiUnlock,
  FiChevronUp, FiMinus
} from "react-icons/fi";
import { Link } from "@/i18n/routing";
import NativeLink from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { translateContent } from "@/utils/translate";
import { isAdminLoginPath, matchesRoutePrefix } from "@/lib/admin-path";

interface ReleaseNotes {
  version: string;
  title: string;
  date: string;
  features: string[];
  published: boolean;
}

export interface PublicMaintenanceSettingsData {
  maintenanceMode: boolean;
  estimatedTime: string;
  message: string;
  releaseNotes: string | null;
}

export default function MaintenanceAndUpdatesWrapper({
  children,
  initialSettings,
}: {
  children: React.ReactNode;
  initialSettings?: PublicMaintenanceSettingsData;
}) {
  const pathname = usePathname();
  const locale = useLocale();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const t = useTranslations("Maintenance");

  const [isAdmin, setIsAdmin] = useState(false);
  const [maintenanceMode, setMaintenanceMode] = useState(
    initialSettings?.maintenanceMode ?? false
  );
  const [estimatedTime, setEstimatedTime] = useState(
    initialSettings?.estimatedTime ?? "1-2 Jam"
  );
  const [customMessage, setCustomMessage] = useState(
    initialSettings?.message ?? ""
  );
  const [releaseNotes, setReleaseNotes] = useState<ReleaseNotes | null>(() => {
    if (!initialSettings?.releaseNotes) return null;
    try {
      return JSON.parse(initialSettings.releaseNotes) as ReleaseNotes;
    } catch {
      return null;
    }
  });

  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [loading, setLoading] = useState(!initialSettings);
  const [isChecking, setIsChecking] = useState(false);
  const [translatedFeatures, setTranslatedFeatures] = useState<string[]>([]);
  const [translatedTitle, setTranslatedTitle] = useState("");
  const [translatedDate, setTranslatedDate] = useState("");
  const [translatedCustomMessage, setTranslatedCustomMessage] = useState("");
  const [translatedEstimatedTime, setTranslatedEstimatedTime] = useState("");

  // Auto-translate maintenance message and estimated time
  useEffect(() => {
    if (!customMessage) {
      setTranslatedCustomMessage("");
    } else if (locale === "id") {
      setTranslatedCustomMessage(customMessage);
    } else {
      translateContent("maint_msg", "system_settings", "message", customMessage, locale)
        .then(setTranslatedCustomMessage)
        .catch(() => setTranslatedCustomMessage(customMessage));
    }
  }, [customMessage, locale]);

  useEffect(() => {
    if (!estimatedTime) {
      setTranslatedEstimatedTime("");
    } else if (locale === "id") {
      setTranslatedEstimatedTime(estimatedTime);
    } else {
      translateContent("maint_time", "system_settings", "time", estimatedTime, locale)
        .then(setTranslatedEstimatedTime)
        .catch(() => setTranslatedEstimatedTime(estimatedTime));
    }
  }, [estimatedTime, locale]);

  // Auto-translate feature points when locale or releaseNotes changes
  useEffect(() => {
    if (!releaseNotes?.features?.length) {
      setTranslatedFeatures([]);
      return;
    }
    if (locale === "id") {
      setTranslatedFeatures(releaseNotes.features);
      return;
    }
    // Translate each feature point in parallel
    const version = releaseNotes.version || "release";
    Promise.all(
      releaseNotes.features.map((feat, idx) =>
        translateContent(
          `release_feat_${version}_${idx}`,
          "release_notes",
          `feature_${idx}`,
          feat,
          locale
        )
      )
    ).then(setTranslatedFeatures).catch(() => setTranslatedFeatures(releaseNotes.features));
  }, [releaseNotes, locale]);

  // Auto-translate title and date
  useEffect(() => {
    if (!releaseNotes) return;
    const version = releaseNotes.version || "release";

    // Title
    if (!releaseNotes.title || locale === "id") {
      setTranslatedTitle(releaseNotes.title || "");
    } else {
      translateContent(`release_title_${version}`, "release_notes", "title", releaseNotes.title, locale)
        .then(setTranslatedTitle)
        .catch(() => setTranslatedTitle(releaseNotes.title));
    }

    // Date — reformat from stored Indonesian string to locale-specific format
    try {
      // Parse stored date (e.g. "20 Agustus 2026") via ID locale
      const bulanId: Record<string, number> = {
        Januari: 0, Februari: 1, Maret: 2, April: 3, Mei: 4, Juni: 5,
        Juli: 6, Agustus: 7, September: 8, Oktober: 9, November: 10, Desember: 11,
      };
      const parts = (releaseNotes.date || "").split(" ");
      if (parts.length === 3) {
        const d = parseInt(parts[0]);
        const m = bulanId[parts[1]];
        const y = parseInt(parts[2]);
        if (!isNaN(d) && m !== undefined && !isNaN(y)) {
          const dt = new Date(y, m, d);
          setTranslatedDate(dt.toLocaleDateString(locale === "id" ? "id-ID" : locale === "ar" ? "ar-SA" : locale === "ja" ? "ja-JP" : locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }));
        } else {
          setTranslatedDate(releaseNotes.date);
        }
      } else {
        setTranslatedDate(releaseNotes.date);
      }
    } catch {
      setTranslatedDate(releaseNotes.date || "");
    }
  }, [releaseNotes, locale]);

  // Konami Code: ↑↑↓↓←→ Enter
  const KONAMI = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter"];
  const konamiProgress = useRef(0);
  const [konamiUnlocked, setKonamiUnlocked] = useState(false);
  const [isBypassChecked, setIsBypassChecked] = useState(false);
  const [showBypassNotice, setShowBypassNotice] = useState(false);
  const [bypassAdminPath, setBypassAdminPath] = useState<string>("/login");
  const [isBannerMinimized, setIsBannerMinimized] = useState(false);

  useEffect(() => {
    if (showBypassNotice) {
      const timer = setTimeout(() => setShowBypassNotice(false), 6000);
      return () => clearTimeout(timer);
    }
  }, [showBypassNotice]);
  useEffect(() => {
    setIsBypassChecked(true);
    setKonamiUnlocked(
      sessionStorage.getItem("_bk") === "1" ||
      document.cookie.includes("maintenance_bypass_ui=1") ||
      document.cookie.includes("maintenance_bypass=")
    );
  }, [pathname]);

  // Exclude admin dashboard from being blocked by maintenance
  const isAdminPath = matchesRoutePrefix(pathname, "admin");
  // NOTE: /login is NO LONGER automatically excluded — only unlocked via Konami

  const maybeOpenWhatsNew = (rawNotesStr: string | null, maintOn: boolean) => {
    if (!rawNotesStr) return;
    try {
      const parsedNotes: ReleaseNotes = JSON.parse(rawNotesStr);
      setReleaseNotes(parsedNotes);
      if (!maintOn && parsedNotes.published && parsedNotes.version) {
        const contentHash = rawNotesStr
          .split("")
          .reduce((h: number, c: string) => (Math.imul(31, h) + c.charCodeAt(0)) | 0, 0)
          .toString(36);
        const seenKey = `seen_release_notes_${parsedNotes.version}_${contentHash}`;
        if (!localStorage.getItem(seenKey)) {
          setShowWhatsNew(true);
        }
      }
    } catch (e) {
      console.error("Error parsing release notes:", e);
    }
  };

  const checkAdminRoleIfNeeded = async (maintOn: boolean) => {
    if (!maintOn) return;
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError && (authError as { code?: string }).code === "refresh_token_not_found") {
      await supabase.auth.signOut({ scope: "local" });
    } else if (user) {
      const { data: isRpcAdmin } = await supabase.rpc("is_admin");
      if (isRpcAdmin === true) {
        setIsAdmin(true);
      }
    }
  };

  const checkStatusAndUser = async (fresh = false) => {
    setIsChecking(true);
    try {
      const pub = fresh
        ? await getFreshPublicMaintenanceSettings()
        : await getPublicMaintenanceSettings();

      setMaintenanceMode(pub.maintenanceMode);
      setEstimatedTime(pub.estimatedTime);
      setCustomMessage(pub.message);

      maybeOpenWhatsNew(pub.releaseNotes, pub.maintenanceMode);
      await checkAdminRoleIfNeeded(pub.maintenanceMode);
    } catch (err) {
      console.error("Error checking maintenance status:", err);
    } finally {
      setLoading(false);
      setIsChecking(false);
    }
  };

  useEffect(() => {
    if (initialSettings) {
      maybeOpenWhatsNew(initialSettings.releaseNotes, initialSettings.maintenanceMode);
      checkAdminRoleIfNeeded(initialSettings.maintenanceMode).catch(() => {});
    } else {
      checkStatusAndUser(false);
    }

    // Konami Code listener for hidden admin access
    const handleKonami = async (e: KeyboardEvent) => {
      // Abaikan jika sedang mengetik di dalam input atau textarea
      const target = e.target as HTMLElement;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }

      if (e.key === KONAMI[konamiProgress.current]) {
        konamiProgress.current += 1;
        if (konamiProgress.current === KONAMI.length) {
          konamiProgress.current = 0;
          const pin = window.prompt("Masukan PIN akses pengurus BEM:");
          if(!pin) return;

          try {
            const res = await fetch("/api/maintenance/bypass", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pin }),
            });

            if (!res.ok) {
              alert("PIN salah atau terlalu banyak percobaan. Coba lagi nanti");
              return;
            }

            const data = await res.json();
            if (data.path) {
              setBypassAdminPath(data.path);
            }
          } catch (err) {
            console.error("Failed to set bypass cookie;", err);
            return;
          }

          sessionStorage.setItem("_bk", "1");
          setIsBypassChecked(true);
          setKonamiUnlocked(true);
          setShowBypassNotice(true);
        }
      } else {
        if (e.key === KONAMI[0]) {
          konamiProgress.current = konamiProgress.current === 1 ? 2 : 1;
        } else {
          konamiProgress.current = 0;
        }
      }
    };
    window.addEventListener("keydown", handleKonami);

    return () => {
      window.removeEventListener("keydown", handleKonami);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  // Hanya buka Realtime WebSocket ke system_settings saat maintenance aktif
  useEffect(() => {
    if (!maintenanceMode) return;
    const channel = supabase
      .channel(`maintenance_check_${Date.now()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "system_settings" }, () => {
        checkStatusAndUser(true);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maintenanceMode, supabase]);

  const handleCloseWhatsNew = () => {
    if (releaseNotes?.version) {
      // Build the same key used when deciding to show the modal
      const rNotesStr = JSON.stringify(releaseNotes);
      const contentHash = rNotesStr.split("").reduce((h: number, c: string) => (Math.imul(31, h) + c.charCodeAt(0)) | 0, 0).toString(36);
      localStorage.setItem(`seen_release_notes_${releaseNotes.version}_${contentHash}`, "true");
    }
    setShowWhatsNew(false);
  };

  const handleExitBypass = async () => {
    try {
      await fetch("/api/maintenance/bypass", { method: "DELETE" });
    } catch (err) {
      console.error("Failed to clear bypass cookie:", err);
    }
    sessionStorage.removeItem("_bk");
    setIsBypassChecked(true);
    setKonamiUnlocked(false);
    setShowBypassNotice(false);
    setBypassAdminPath("/login");
  };

  // Block visitors: maintenance ON + not admin path + not bypassed (admin or konami unlocked)
  const isBypassed = konamiUnlocked || isAdmin;
  const isLoginPath = isAdminLoginPath(pathname);
  const isExcludedRoute = isAdminPath || (isLoginPath && konamiUnlocked);
  const shouldBlockVisitor = !loading && isBypassChecked && maintenanceMode && !isExcludedRoute && !isBypassed;

  return (
    <>
      {shouldBlockVisitor ? (
        <div className="fixed inset-0 z-[9999] bg-white dark:bg-surface flex flex-col items-center justify-center px-4 py-8 overflow-y-auto overflow-x-hidden">

          {/* Spinning border wrapper */}
          <div className="relative w-full max-w-lg mx-auto rounded-3xl p-[3px] overflow-hidden shadow-2xl">
            {/* Spinning conic gradient border */}
            <div
              className="animate-spin-border absolute inset-0 w-full h-full"
              style={{
                background: "conic-gradient(from 0deg, #f2791e 0% 50%, #1b4086 50% 100%)",
                width: "300%",
                height: "300%",
                top: "-100%",
                left: "-100%",
              }}
            />

            <div
              className="relative z-10 w-full bg-surface rounded-[calc(1.5rem-3px)] p-5 sm:p-7 text-center flex flex-col items-center"
            >

              {/* Lottie Animation */}
              <div className="w-56 h-56 sm:w-60 sm:h-60 relative select-none pointer-events-none -mt-2">
                <SafeLottie
                  src="/animations/Maintenance.lottie"
                  loop
                  autoplay
                />
              </div>

              {/* Main Title */}
              <h1 className="text-xl sm:text-2xl font-extrabold text-on-surface mb-1.5 leading-tight">
                {t("title")}
              </h1>

              {/* Custom / Default Description */}
              <p className="text-xs sm:text-sm text-on-surface-variant max-w-md leading-relaxed mb-3">
                {translatedCustomMessage || t("defaultDesc")}
              </p>

              {/* Estimated Time Card */}
              <div className="bg-surface-variant/30 border border-outline-variant/30 rounded-2xl px-4 py-2 flex items-center justify-center gap-3 mb-4 w-full max-w-xs">
                <FiClock className="text-primary shrink-0" size={15} />
                <div className="text-left">
                  <p className="text-[10px] uppercase font-extrabold tracking-wider text-on-surface-variant/70">
                    {t("estTimeLabel")}
                  </p>
                  <p className="text-sm font-bold text-primary">
                    {translatedEstimatedTime || <span className="animate-pulse">...</span>}
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                <button
                  onClick={() => checkStatusAndUser(true)}
                  disabled={isChecking}
                  className="px-6 py-3 rounded-xl font-bold text-xs sm:text-sm text-on-surface bg-surface-variant hover:bg-outline-variant/40 hover:-translate-y-0.5 active:scale-95 transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <FiRefreshCw size={15} className={isChecking ? "animate-spin" : ""} />
                  {isChecking ? t("checkingStatus") : t("checkStatus")}
                </button>
              </div>
            </div>
          </div>

          <p className="mt-4 text-xs text-on-surface-variant/60 font-medium">
            BEM STMIK Tazkia &copy; {new Date().getFullYear()} - {t("footerTagline")}
          </p>
        </div>
      ) : (
        <>
          {children}

          {/* Pop-up Toast Pemberitahuan Konami Berhasil */}
          <AnimatePresence>
            {showBypassNotice && (
              <motion.div
                initial={{ opacity: 0, y: -40, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -20, scale: 0.95 }}
                transition={{ duration: 0.3 }}
                className="fixed top-6 left-1/2 -translate-x-1/2 z-[10000] w-[90%] max-w-md bg-emerald-600 text-white rounded-2xl p-4 shadow-2xl border border-emerald-400 flex items-start gap-3.5 backdrop-blur-md"
              >
                <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <FiUnlock size={20} className="text-white" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm leading-snug">Konami Code Terverifikasi!</p>
                  <p className="text-xs text-emerald-100 mt-0.5 leading-relaxed">
                    {maintenanceMode
                      ? "Bypass maintenance aktif. Halaman beranda dan seluruh website terbuka tanpa harus login."
                      : "Pintu masuk admin terbuka. Silakan klik tombol 'Masuk Admin' di pojok kanan bawah."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBypassNotice(false)}
                  className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <FiX size={18} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Floating Pill Status Bypass Maintenance / Akses Admin (Hanya pada halaman publik & /masuk) */}
          {konamiUnlocked &&
            !matchesRoutePrefix(pathname, "dashboard") &&
            !matchesRoutePrefix(pathname, "admin") &&
            !isAdminLoginPath(pathname) && (
            <aside
              aria-label={maintenanceMode ? "Status Bypass Maintenance" : "Akses Admin Terbuka"}
              className={`fixed left-3 right-3 sm:right-auto md:left-6 z-[9999] bg-amber-500/95 backdrop-blur-md text-white shadow-2xl border border-amber-300/40 animate-fade-in transition-all w-fit max-w-[calc(100vw-1.5rem)] rounded-2xl ${
                matchesRoutePrefix(pathname, "masuk")
                  ? "bottom-[max(0.875rem,env(safe-area-inset-bottom,0px))] mx-auto sm:mx-0"
                  : "bottom-[max(5.75rem,calc(env(safe-area-inset-bottom,0px)+5.25rem))] md:bottom-6"
              }`}
            >
              {isBannerMinimized ? (
                <button
                  type="button"
                  onClick={() => setIsBannerMinimized(false)}
                  className="flex items-center gap-2 px-3 py-2 min-h-9 text-xs font-bold cursor-pointer hover:bg-white/10 rounded-2xl"
                  title="Perluas status bypass maintenance"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <span className="whitespace-nowrap">{maintenanceMode ? "Bypass Aktif" : "Admin Terbuka"}</span>
                  <FiChevronUp size={14} className="opacity-80 shrink-0" />
                </button>
              ) : (
                <div className="px-3 py-2 sm:px-4 sm:py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 text-[11px] sm:text-xs md:text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <div className="min-w-0">
                      <p className="font-bold leading-tight truncate">
                        {maintenanceMode ? "Bypass Aktif" : "Akses Admin Terbuka"}
                      </p>
                      <p className="text-[11px] text-amber-100 hidden sm:block">
                        {maintenanceMode ? "Website terbuka tanpa login." : "Klik Masuk Admin untuk login."}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 sm:gap-1.5 sm:border-l sm:border-white/20 sm:pl-2">
                    <NativeLink
                      href={bypassAdminPath}
                      className="px-2.5 py-1.5 min-h-8 inline-flex items-center bg-white/20 hover:bg-white/30 rounded-lg text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap"
                    >
                      Masuk Admin
                    </NativeLink>
                    <button
                      type="button"
                      onClick={handleExitBypass}
                      title={maintenanceMode ? "Kunci kembali dan aktifkan layar maintenance" : "Kunci kembali akses admin"}
                      className="px-2 py-1.5 min-h-8 inline-flex items-center bg-black/20 hover:bg-black/40 rounded-lg text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Kunci
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsBannerMinimized(true)}
                      title="Ciutkan tampilan banner"
                      className="p-1.5 min-w-8 min-h-8 inline-flex items-center justify-center hover:bg-white/20 rounded-md text-white/80 hover:text-white transition-colors cursor-pointer"
                      aria-label="Ciutkan banner"
                    >
                      <FiMinus size={14} />
                    </button>
                  </div>
                </div>
              )}
            </aside>
          )}

          {/* Release Notes / What's New Modal */}
          <AnimatePresence>
            {showWhatsNew && releaseNotes && (
              <div id="changelog-modal" className="fixed inset-0 z-[9990] flex items-center justify-center p-4">
                {/* Backdrop */}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 bg-black/50 backdrop-blur-md"
                  onClick={handleCloseWhatsNew}
                />

                {/* Modal Container */}
                <motion.div
                  initial={{ opacity: 0, scale: 0.9, y: 30 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.9, y: 30 }}
                  transition={{ type: "spring", damping: 25, stiffness: 300 }}
                  className="relative bg-surface rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl border border-outline-variant/30 flex flex-col z-10 overflow-hidden"
                >
                  {/* Decorative background blob */}
                  <div className="absolute top-0 right-0 w-48 h-48 bg-primary/10 rounded-full blur-3xl pointer-events-none" />

                  {/* Close X */}
                  <button
                    onClick={handleCloseWhatsNew}
                    aria-label="Close changelog modal"
                    className="absolute top-5 right-5 p-2 rounded-full bg-surface-variant/50 text-on-surface-variant hover:text-primary transition-colors z-20"
                  >
                    <FiX size={18} aria-hidden="true" />
                  </button>

                  {/* Header Badge */}
                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-3 py-1 rounded-full bg-secondary/10 text-secondary text-xs font-extrabold border border-secondary/20">
                      {releaseNotes.version || "v1.2.0"}
                    </span>
                    <span className="text-xs text-on-surface-variant font-medium">
                      {translatedDate || releaseNotes.date}
                    </span>
                  </div>

                  {/* Lottie Animation (Car.lottie) */}
                  <div className="w-32 h-24 sm:w-40 sm:h-28 mx-auto relative mt-1 mb-3 select-none pointer-events-none">
                    <SafeLottie
                      src="/animations/car.lottie"
                      loop
                      autoplay
                    />
                  </div>

                  {/* Title */}
                  <h2 className="text-lg sm:text-xl font-extrabold text-on-surface mb-1.5 text-center leading-tight">
                    {translatedTitle || releaseNotes.title || t("whatsNewTitle")}
                  </h2>
                  <p className="text-[11px] sm:text-xs text-on-surface-variant text-center mb-4">
                    {t("whatsNewDesc")}
                  </p>

                  {/* Features List */}
                  <div className="bg-surface-variant/20 border border-outline-variant/20 rounded-2xl p-3 sm:p-4 mb-5 max-h-48 overflow-y-auto space-y-2">
                    {locale !== "id" && translatedFeatures.length === 0 ? (
                       <div className="flex items-center justify-center py-4 space-x-2 animate-pulse">
                         <div className="w-4 h-4 rounded-full bg-primary/20"></div>
                         <p className="text-xs text-on-surface-variant">Translating features...</p>
                       </div>
                    ) : (translatedFeatures.length > 0 ? translatedFeatures : releaseNotes.features ?? []).length > 0 ? (
                      (translatedFeatures.length > 0 ? translatedFeatures : releaseNotes.features).map((feat, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <div className="w-4 h-4 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                            <FiCheckCircle size={10} />
                          </div>
                          <p className="text-[11px] sm:text-xs font-medium text-on-surface leading-relaxed">
                            {feat}
                          </p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-on-surface-variant text-center py-2">
                        {t("noFeatureList")}
                      </p>
                    )}
                  </div>

                  {/* Button */}
                  <button
                    onClick={handleCloseWhatsNew}
                    className="w-full py-3.5 px-6 rounded-2xl bg-primary text-white font-extrabold text-sm hover:bg-primary/90 transition-all shadow-lg shadow-primary/25 flex items-center justify-center gap-2 group cursor-pointer"
                  >
                    <span>{t("exploreBtn")}</span>
                    <FiArrowRight size={16} className="group-hover:translate-x-1 transition-transform" />
                  </button>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </>
      )}
    </>
  );
}
