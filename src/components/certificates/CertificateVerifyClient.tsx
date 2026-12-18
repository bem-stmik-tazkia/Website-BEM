"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useRouter } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import {
  FiAlertTriangle,
  FiArrowLeft,
  FiArrowRight,
  FiAward,
  FiCalendar,
  FiCamera,
  FiCheck,
  FiCheckCircle,
  FiChevronDown,
  FiHash,
  FiMapPin,
  FiMaximize2,
  FiSearch,
  FiShare2,
  FiShield,
  FiShieldOff,
  FiUser,
  FiX,
  FiXCircle,
  FiZoomIn,
  FiZoomOut,
} from "react-icons/fi";
import { SiWhatsapp } from "react-icons/si";
import type {
  CertificateRecord,
  PublicCertificateVerification,
} from "@/types/certificate";
import {
  buildCertificateShareMessage,
  buildWhatsAppShareUrl,
  certificateRecordToRenderData,
  getCertificateVerifyUrl,
  type ParsedScannedCertificatePayload,
} from "@/lib/certificate-utils";
import CertificateCanvasPreview from "@/components/certificates/CertificateCanvasPreview";
import CertificateQrScannerDialog from "@/components/certificates/CertificateQrScannerDialog";
import SafeLottie from "@/components/ui/SafeLottie";

interface CertificateVerifyClientProps {
  initialCode: string;
  schemaReady: boolean;
  rateLimited?: boolean;
  verification: PublicCertificateVerification | null;
}

const MODAL_ZOOM_STEPS = [1, 1.25, 1.5, 1.75] as const;

export default function CertificateVerifyClient({
  initialCode,
  schemaReady,
  rateLimited = false,
  verification,
}: CertificateVerifyClientProps) {
  const t = useTranslations("CertificateVerify");
  const locale = useLocale();
  const isRtl = locale === "ar";
  const router = useRouter();

  const [codeInput, setCodeInput] = useState(initialCode);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [modalZoom, setModalZoom] = useState<number>(1);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  const lightboxRef = useRef<HTMLDialogElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ""
  );

  // Sync dialog modal top-layer state
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return;
    dialog.setAttribute("closedby", "any");
    if (zoomOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [zoomOpen]);

  const handleOpenZoom = useCallback(() => {
    setModalZoom(1);
    setZoomOpen(true);
  }, []);

  const handleCloseZoom = useCallback(() => {
    setZoomOpen(false);
  }, []);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const cleaned = codeInput.trim().toUpperCase();
      if (!cleaned) return;
      router.push(`/sertifikat/${encodeURIComponent(cleaned)}`);
    },
    [codeInput, router]
  );

  const handleQrDetected = useCallback(
    (parsed: ParsedScannedCertificatePayload) => {
      setCodeInput(parsed.code);
      setScannerOpen(false);
      router.push(parsed.targetPath);
    },
    [router]
  );

  const isFound = Boolean(verification?.found);
  const isValid = isFound && verification?.status === "issued";
  const isRevoked = isFound && verification?.status === "revoked";
  const hasAttemptedLookup = Boolean(verification) || Boolean(initialCode.trim()) || rateLimited;

  const canvasWatermarkText = useMemo(() => {
    if (!verification?.found || !verification.certificate_code) return undefined;
    const statusLabel =
      verification.status === "revoked" ? t("badgeStatusInvalid") : t("badgeStatusValid");
    return `${statusLabel} • ${verification.certificate_code}`;
  }, [verification, t]);

  // Build sanitized visual CertificateRenderData for preview + modal
  const certificateRenderData = useMemo(() => {
    if (!verification?.found || !verification.certificate_code) return null;

    const fallbackSigners = (verification.signers_summary || []).map((s) => ({
      name: s.name,
      role: s.role,
      signature_mode: "qr-tte" as const,
    }));

    const mergedSnapshot = verification.render_snapshot
      ? {
          ...verification.render_snapshot,
          location: verification.location ?? verification.render_snapshot.location ?? null,
          issued_city: verification.issued_city || verification.render_snapshot.issued_city,
          signers:
            verification.render_snapshot.signers?.length
              ? verification.render_snapshot.signers
              : fallbackSigners,
        }
      : {
          subtitle: verification.subtitle,
          description: verification.description ?? null,
          location: verification.location ?? null,
          design_preset: verification.design_preset || "classic-navy",
          background_image_url: null,
          signers: fallbackSigners,
          issued_city: verification.issued_city || "Bogor",
        };

    const syntheticRecord: CertificateRecord = {
      id: verification.certificate_code,
      certificate_code: verification.certificate_code,
      certificate_number: verification.certificate_number || "-",
      template_id: null,
      agenda_id: null,
      application_id: null,
      user_id: null,
      recipient_name: verification.recipient_name || "-",
      role_title: verification.role_title || "-",
      activity_title: verification.activity_title || "-",
      activity_date_label: verification.activity_date_label ?? null,
      description_override: verification.description ?? null,
      issued_at: verification.issued_at || new Date().toISOString(),
      issued_date_label: verification.issued_date_label ?? null,
      custom_file_url: null,
      render_snapshot: mergedSnapshot,
      status: verification.status || "issued",
      revoked_reason: verification.revoked_reason ?? null,
      revoked_at: verification.revoked_at ?? null,
      digital_seal: verification.seal_fingerprint ?? null,
      created_at: verification.issued_at || new Date().toISOString(),
      updated_at: verification.issued_at || new Date().toISOString(),
    };

    const rendered = certificateRecordToRenderData(syntheticRecord, origin);
    if (!rendered.digital_seal && verification.seal_fingerprint) {
      return {
        ...rendered,
        digital_seal: verification.seal_fingerprint,
      };
    }
    return rendered;
  }, [verification, origin]);

  const zoomOutDisabled = modalZoom <= MODAL_ZOOM_STEPS[0];
  const zoomInDisabled = modalZoom >= MODAL_ZOOM_STEPS[MODAL_ZOOM_STEPS.length - 1];

  const handleStepZoom = (direction: -1 | 1) => {
    const currentIndex = MODAL_ZOOM_STEPS.findIndex((step) => step === modalZoom);
    const safeIdx = currentIndex === -1 ? 0 : currentIndex;
    const nextIdx = Math.min(
      MODAL_ZOOM_STEPS.length - 1,
      Math.max(0, safeIdx + direction)
    );
    setModalZoom(MODAL_ZOOM_STEPS[nextIdx]);
  };

  const ForwardIcon = isRtl ? FiArrowLeft : FiArrowRight;
  const BackIcon = isRtl ? FiArrowRight : FiArrowLeft;

  const verifyShareUrl = useMemo(() => {
    if (!verification?.found || !verification.certificate_code) return "";
    return getCertificateVerifyUrl(verification.certificate_code, origin, {
      seal: verification.seal_verified ? verification.seal_fingerprint : null,
      locale,
    });
  }, [verification, origin, locale]);

  const verifySharePayload = useMemo(() => {
    if (!verification?.found || !verification.certificate_code || !verifyShareUrl) return null;
    return buildCertificateShareMessage({
      locale,
      mode: "verify",
      recipientName: verification.recipient_name,
      roleTitle: verification.role_title,
      activityTitle: verification.activity_title,
      certificateCode: verification.certificate_code,
      certificateNumber: verification.certificate_number,
      verifyUrl: verifyShareUrl,
    });
  }, [verification, locale, verifyShareUrl]);

  const handleShareVerification = async () => {
    if (!verifySharePayload || !verifyShareUrl) return;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: verifySharePayload.title,
          text: verifySharePayload.text,
          url: verifyShareUrl,
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(verifySharePayload.fullMessage);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <main
      dir={isRtl ? "rtl" : "ltr"}
      className="min-h-dvh bg-surface-variant/20 pt-24 sm:pt-28 pb-28 sm:pb-24 px-3.5 sm:px-6 lg:px-8 overflow-x-clip"
    >
      <div className="max-w-5xl mx-auto">
        {!hasAttemptedLookup ? (
          /* Initial Clean Hero Lookup State */
          <section className="max-w-2xl mx-auto pt-2 sm:pt-6">
            <div className="bg-surface border border-outline-variant/35 rounded-2xl sm:rounded-3xl p-6 sm:p-10 shadow-sm text-center">
              <div className="w-24 h-24 sm:w-32 sm:h-32 mx-auto mb-2 flex items-center justify-center">
                <SafeLottie
                  src="/animations/q4hsOhIfN9.lottie"
                  loop
                  autoplay
                  className="w-full h-full"
                  fallback={
                    <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                      <FiShield size={32} />
                    </div>
                  }
                />
              </div>

              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/8 text-primary text-[11px] font-bold uppercase tracking-wider mb-4">
                <FiShield size={14} className="shrink-0" />
                <span>{t("badgeOfficial")}</span>
              </div>

              <h1 className="font-heading text-2xl sm:text-4xl font-extrabold text-on-surface tracking-tight text-balance">
                {t("pageTitle")}
              </h1>

              <p className="text-on-surface-variant text-sm sm:text-base mt-3 max-w-lg mx-auto leading-relaxed text-pretty">
                {t("pageSubtitle")}
              </p>

              <form
                onSubmit={handleSubmit}
                className="mt-7 flex flex-col sm:flex-row gap-2.5 max-w-xl mx-auto"
              >
                <div className="flex-1 flex items-center gap-1.5 rounded-2xl border border-outline-variant/50 bg-surface-variant/25 focus-within:bg-surface focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/25 transition-all px-3">
                  <FiSearch
                    className="text-on-surface-variant shrink-0"
                    size={17}
                  />
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder={t("inputPlaceholder")}
                    className="flex-1 min-w-0 py-3.5 bg-transparent focus:outline-none text-sm font-mono font-semibold uppercase tracking-wide"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    aria-label={t("scanQrBtn")}
                    title={t("scanQrBtn")}
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    <FiCamera size={15} />
                    <span className="hidden sm:inline">{t("scanQrBtn")}</span>
                  </button>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-primary text-white text-sm font-bold hover:bg-primary/90 active:scale-[0.99] transition-all cursor-pointer shrink-0 shadow-sm"
                >
                  <span>{t("verifyBtn")}</span>
                  <ForwardIcon size={16} />
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-outline-variant/25 flex justify-center">
                <Link
                  href="/"
                  className="inline-flex items-center gap-2 text-xs font-bold text-on-surface-variant hover:text-primary transition-colors"
                >
                  <BackIcon size={14} />
                  <span>{t("backToHome")}</span>
                </Link>
              </div>
            </div>
          </section>
        ) : (
          /* Adaptive Header Card (Keeps Lottie + Title Consistently) + Result Layout */
          <div className="space-y-4 sm:space-y-6">
            <header className="bg-surface border border-outline-variant/35 rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-primary/5 border border-primary/15 p-1 flex items-center justify-center shrink-0">
                  <SafeLottie
                    src="/animations/q4hsOhIfN9.lottie"
                    loop
                    autoplay
                    className="w-full h-full"
                    fallback={<FiShield size={24} className="text-primary" />}
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px]">
                    <Link
                      href="/"
                      className="inline-flex items-center gap-1 font-semibold text-on-surface-variant hover:text-primary transition-colors shrink-0"
                    >
                      <BackIcon size={13} />
                      <span>{t("backToHome")}</span>
                    </Link>
                    <span className="text-outline-variant/70" aria-hidden="true">•</span>
                    <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-primary text-[10px]">
                      <FiShield size={11} className="shrink-0" />
                      <span className="truncate">{t("badgeOfficial")}</span>
                    </span>
                  </div>

                  <h1 className="font-heading text-base sm:text-xl font-extrabold text-on-surface tracking-tight leading-snug text-balance mt-0.5">
                    {t("pageTitle")}
                  </h1>
                </div>
              </div>

              <form
                onSubmit={handleSubmit}
                className="flex items-center gap-1.5 w-full lg:w-auto lg:min-w-[360px] bg-surface-variant/25 border border-outline-variant/45 rounded-xl sm:rounded-2xl p-1 ps-3 focus-within:bg-surface focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15 transition-all shrink-0"
              >
                <FiSearch
                  className="text-on-surface-variant shrink-0"
                  size={15}
                />
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder={t("inputPlaceholder")}
                  className="flex-1 min-w-0 py-2 bg-transparent focus:outline-none text-xs sm:text-sm font-mono font-semibold uppercase tracking-wide"
                />
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  aria-label={t("scanQrBtn")}
                  title={t("scanQrBtn")}
                  className="p-2 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary transition-colors cursor-pointer shrink-0"
                >
                  <FiCamera size={15} />
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg sm:rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 active:scale-[0.99] transition-all cursor-pointer shrink-0"
                >
                  <span>{t("verifyBtn")}</span>
                  <ForwardIcon size={13} />
                </button>
              </form>
            </header>

            {!schemaReady ? (
              <div className="rounded-2xl sm:rounded-3xl bg-amber-50 border border-amber-200 p-6 sm:p-8 text-center text-amber-900">
                <FiAlertTriangle size={28} className="mx-auto mb-2.5 text-amber-600" />
                <p className="font-bold text-sm">{t("serviceUnavailable")}</p>
              </div>
            ) : rateLimited ? (
              <div className="rounded-2xl sm:rounded-3xl bg-surface border border-amber-300/80 p-6 sm:p-10 shadow-sm text-center max-w-xl mx-auto">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto mb-4">
                  <FiAlertTriangle size={24} />
                </div>
                <h2 className="font-heading text-lg sm:text-xl font-extrabold text-on-surface">
                  {t("rateLimitedTitle")}
                </h2>
                <p className="text-sm text-on-surface-variant mt-2 leading-relaxed">
                  {t("rateLimitedDesc")}
                </p>
              </div>
            ) : verification && !verification.found ? (
              /* NOT FOUND / TIDAK VALID */
              <section className="max-w-xl mx-auto bg-surface border border-rose-200/90 rounded-2xl sm:rounded-3xl overflow-hidden shadow-sm">
                <div className="p-6 sm:p-8 text-center">
                  <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-black tracking-widest uppercase shadow-xs mb-4">
                    <FiXCircle size={13} />
                    <span>{t("badgeStatusInvalid")}</span>
                    <span className="opacity-70">•</span>
                    <span>{t("badgeStatusNotFound")}</span>
                  </div>

                  <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-4 border border-rose-200/80">
                    <FiShieldOff size={26} />
                  </div>

                  <h2 className="font-heading text-xl sm:text-2xl font-extrabold text-on-surface">
                    {t("notFoundTitle")}
                  </h2>

                  <p className="text-sm text-on-surface-variant mt-2 max-w-md mx-auto leading-relaxed">
                    {t("notFoundDesc", {
                      code: (initialCode || verification.certificate_code || "-").toUpperCase(),
                    })}
                  </p>
                </div>
              </section>
            ) : verification && isFound && certificateRenderData ? (
              /* FOUND: Sleek Asymmetric 3-Card Layout (Status First on Mobile, Left Cover on Desktop) */
              <section className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-4 sm:gap-5 items-start">
                {/* 1. Primary Single Authenticity Status Card */}
                <div
                  className={`lg:col-span-5 lg:col-start-8 lg:row-start-1 self-start rounded-2xl sm:rounded-3xl border bg-surface p-4 sm:p-5 shadow-sm border-s-4 ${
                    isRevoked
                      ? "border-rose-200/80 border-s-rose-600"
                      : "border-emerald-200/80 border-s-emerald-600"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2.5 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-widest uppercase ${
                        isRevoked
                          ? "bg-rose-600 text-white"
                          : "bg-emerald-600 text-white"
                      }`}
                    >
                      {isRevoked ? <FiXCircle size={13} /> : <FiCheckCircle size={13} />}
                      <span>{isRevoked ? t("badgeStatusInvalid") : t("badgeStatusValid")}</span>
                    </span>

                    <span className="font-mono text-[11px] font-bold px-2.5 py-1 rounded-lg bg-surface-variant/35 border border-outline-variant/30 text-on-surface-variant">
                      {verification.certificate_code}
                    </span>
                  </div>

                  <h2 className="font-heading text-base sm:text-lg font-extrabold text-on-surface mt-3 leading-snug">
                    {isRevoked ? t("statusRevoked") : t("statusValid")}
                  </h2>
                  <p className="text-xs text-on-surface-variant mt-1 leading-relaxed text-pretty">
                    {isRevoked ? t("statusRevokedDesc") : t("statusValidDesc")}
                  </p>

                  {isRevoked && verification.revoked_reason && (
                    <div className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200/80 text-xs text-rose-900">
                      <span className="font-bold block mb-0.5">{t("revokedReasonLabel")}:</span>
                      <span>{verification.revoked_reason}</span>
                    </div>
                  )}
                </div>

                {/* 2. Clean Uncluttered Certificate Cover Frame */}
                <div
                  className={`lg:col-span-7 lg:col-start-1 lg:row-start-1 lg:row-span-2 self-start rounded-2xl sm:rounded-3xl overflow-hidden border bg-surface shadow-sm transition-shadow ${
                    isRevoked
                      ? "border-rose-200/90"
                      : "border-outline-variant/40 hover:shadow-md"
                  }`}
                >
                  <button
                    type="button"
                    onClick={handleOpenZoom}
                    onContextMenu={(e) => e.preventDefault()}
                    aria-label={t("clickToZoomHint")}
                    className="group relative block w-full aspect-[2480/1754] bg-slate-100 overflow-hidden select-none cursor-zoom-in focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-primary"
                  >
                    <div
                      className={`w-full h-full pointer-events-none transition-transform duration-300 ${
                        isRevoked
                          ? "grayscale-[35%] opacity-90"
                          : "motion-safe:group-hover:scale-[1.01]"
                      }`}
                    >
                      <CertificateCanvasPreview
                        data={certificateRenderData}
                        scale={0.45}
                        verificationWatermark={canvasWatermarkText}
                        bare
                      />
                    </div>
                  </button>

                  {/* Clean Bottom Action Strip Outside the Certificate Frame */}
                  <div className="px-4 py-2.5 sm:px-5 sm:py-3 border-t border-outline-variant/20 bg-surface flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-on-surface-variant">
                      <FiShield
                        size={13}
                        className={isRevoked ? "text-rose-600 shrink-0" : "text-emerald-600 shrink-0"}
                      />
                      <span>{t("coverPreviewTitle")}</span>
                    </span>

                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      {isValid && verifySharePayload && (
                        <>
                          <a
                            href={buildWhatsAppShareUrl(verifySharePayload.fullMessage)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#25D366]/10 border border-[#25D366]/30 text-[#128C7E] hover:bg-[#25D366]/20 text-[11px] sm:text-xs font-bold transition-colors"
                          >
                            <SiWhatsapp size={12} />
                            <span>WhatsApp</span>
                          </a>
                          <button
                            type="button"
                            onClick={handleShareVerification}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-variant/35 hover:bg-primary/10 text-on-surface hover:text-primary text-[11px] sm:text-xs font-bold transition-colors cursor-pointer"
                          >
                            {shareCopied ? (
                              <FiCheck size={12} className="text-emerald-600" />
                            ) : (
                              <FiShare2 size={12} />
                            )}
                            <span>{shareCopied ? t("shareCopiedBtn") : t("shareBtn")}</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={handleOpenZoom}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-variant/35 hover:bg-primary/10 text-on-surface hover:text-primary text-[11px] sm:text-xs font-bold transition-colors cursor-pointer"
                      >
                        <FiMaximize2 size={12} />
                        <span>{t("clickToZoomHint")}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 3. Essential Metadata & Cryptographic Authenticity Card */}
                <div className="lg:col-span-5 lg:col-start-8 lg:row-start-2 self-start bg-surface border border-outline-variant/35 rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-sm space-y-3.5 sm:space-y-4">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                      <FiUser size={12} className="text-primary shrink-0" />
                      <span>{t("recipientLabel")}</span>
                    </div>
                    <p className="text-base sm:text-lg font-extrabold text-on-surface mt-1 whitespace-pre-line break-words">
                      {verification.recipient_name || "-"}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-outline-variant/25">
                    <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                      <FiAward size={12} className="text-primary shrink-0" />
                      <span>{t("activityLabel")}</span>
                    </div>
                    <p className="text-xs sm:text-sm font-bold text-on-surface mt-1 leading-snug break-words">
                      {verification.activity_title || "-"}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3 border-t border-outline-variant/25 text-xs">
                    <div className="p-2.5 rounded-xl bg-surface-variant/20 border border-outline-variant/20">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block">
                        {t("roleLabel")}
                      </span>
                      <span className="font-bold text-primary mt-0.5 block break-words">
                        {verification.role_title || "-"}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-surface-variant/20 border border-outline-variant/20">
                      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                        <FiHash size={10} />
                        <span>{t("numberLabel")}</span>
                      </span>
                      <span className="font-mono font-bold text-on-surface mt-0.5 block break-all">
                        {verification.certificate_number || "-"}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-surface-variant/20 border border-outline-variant/20">
                      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                        <FiCalendar size={10} />
                        <span>{t("activityDateLabel")}</span>
                      </span>
                      <span className="font-semibold text-on-surface mt-0.5 block">
                        {verification.activity_date_label || "-"}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-surface-variant/20 border border-outline-variant/20">
                      <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                        <FiMapPin size={10} />
                        <span>{t("issuedAtLabel")}</span>
                      </span>
                      <span className="font-semibold text-on-surface mt-0.5 block">
                        {[verification.issued_city, verification.issued_date_label]
                          .filter(Boolean)
                          .join(", ") || "-"}
                      </span>
                    </div>
                  </div>

                  {/* Signers Chips */}
                  {verification.signers_summary && verification.signers_summary.length > 0 && (
                    <div className="pt-3 border-t border-outline-variant/25">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block mb-2">
                        {t("signersLabel")}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {verification.signers_summary.map((signer, idx) => (
                          <span
                            key={`${signer.name}-${idx}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-variant/30 border border-outline-variant/25 text-[11px] font-semibold text-on-surface"
                          >
                            <span>{signer.name}</span>
                            {signer.role && (
                              <span className="text-on-surface-variant">({signer.role})</span>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Collapsible Description Details */}
                  {verification.description && (
                    <details className="group pt-3 border-t border-outline-variant/25">
                      <summary className="flex items-center justify-between gap-2 text-xs font-bold text-primary cursor-pointer list-none select-none">
                        <span>{t("descriptionToggleLabel")}</span>
                        <FiChevronDown
                          size={15}
                          className="transition-transform duration-200 group-open:rotate-180"
                        />
                      </summary>
                      <p className="mt-2.5 text-xs text-on-surface-variant leading-relaxed whitespace-pre-line">
                        {verification.description}
                      </p>
                    </details>
                  )}

                  {/* Cryptographic Authenticity Footer */}
                  {verification.seal_fingerprint && (
                    <div className="pt-3 border-t border-outline-variant/25">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-on-surface">
                          <FiShield
                            size={13}
                            className={
                              verification.seal_verified === false
                                ? "text-rose-600"
                                : isValid
                                  ? "text-emerald-600"
                                  : "text-on-surface-variant"
                            }
                          />
                          <span>{t("sealSummaryTitle")}</span>
                        </span>

                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            verification.seal_verified === true
                              ? "bg-emerald-100 text-emerald-700"
                              : verification.seal_verified === false
                                ? "bg-rose-100 text-rose-700"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {verification.seal_verified === true
                            ? t("sealVerified")
                            : verification.seal_verified === false
                              ? t("sealMismatch")
                              : t("sealLabel")}
                        </span>
                      </div>

                      {verification.verified_signer && (
                        <p className="text-[11px] font-semibold text-emerald-700 mt-1.5">
                          {t("sealSignedBy", {
                            name: verification.verified_signer.name,
                            role: verification.verified_signer.role,
                          })}
                        </p>
                      )}

                      <p className="mt-1.5 font-mono text-[10px] text-on-surface-variant break-all bg-surface-variant/25 px-2.5 py-1.5 rounded-xl border border-outline-variant/20">
                        {verification.seal_fingerprint}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </div>

      {/* Native Accessible Lightbox Dialog for Certificate Inspection */}
      <dialog
        ref={lightboxRef}
        aria-labelledby="verify-lightbox-title"
        onClose={handleCloseZoom}
        onPointerDown={(e) => {
          backdropPointerDownRef.current = e.target === lightboxRef.current;
        }}
        onPointerUp={(e) => {
          if (backdropPointerDownRef.current && e.target === lightboxRef.current) {
            handleCloseZoom();
          }
          backdropPointerDownRef.current = false;
        }}
        className="m-auto w-[calc(100vw-1.5rem)] max-w-[1040px] max-h-[88dvh] rounded-2xl sm:rounded-3xl border border-outline-variant/40 bg-surface p-0 text-on-surface shadow-2xl backdrop:bg-slate-950/70 backdrop:backdrop-blur-xs open:flex open:flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2.5 px-4 py-3 sm:px-6 sm:py-4 border-b border-outline-variant/25 bg-surface shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 id="verify-lightbox-title" className="font-heading text-xs sm:text-base font-extrabold truncate">
              {t("coverPreviewTitle")}
            </h2>
            {isFound && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                  isRevoked ? "bg-rose-600 text-white" : "bg-emerald-600 text-white"
                }`}
              >
                {isRevoked ? <FiXCircle size={11} /> : <FiCheckCircle size={11} />}
                <span>{isRevoked ? t("badgeStatusInvalid") : t("badgeStatusValid")}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleStepZoom(-1)}
              disabled={zoomOutDisabled}
              aria-label="Zoom out"
              className="p-2 rounded-xl border border-outline-variant/40 text-on-surface-variant hover:text-primary disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
            >
              <FiZoomOut size={14} />
            </button>
            <span className="px-1.5 sm:px-2 text-[11px] sm:text-xs font-bold tabular-nums min-w-[42px] text-center">
              {Math.round(modalZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => handleStepZoom(1)}
              disabled={zoomInDisabled}
              aria-label="Zoom in"
              className="p-2 rounded-xl border border-outline-variant/40 text-on-surface-variant hover:text-primary disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
            >
              <FiZoomIn size={14} />
            </button>
            <button
              type="button"
              onClick={handleCloseZoom}
              aria-label={t("closePreviewBtn")}
              className="ms-1 p-2 rounded-xl bg-surface-variant/40 hover:bg-surface-variant text-on-surface cursor-pointer transition-colors"
            >
              <FiX size={15} />
            </button>
          </div>
        </div>

        <div className="dialog-scroll p-3 sm:p-6 overflow-auto bg-surface-variant/20 flex-1">
          {certificateRenderData && (
            <div
              className="mx-auto transition-[width] duration-200"
              style={{ width: modalZoom > 1 ? `${modalZoom * 100}%` : "100%", maxWidth: modalZoom > 1 ? "none" : "920px" }}
            >
              <div
                onContextMenu={(e) => e.preventDefault()}
                className="relative rounded-xl sm:rounded-2xl overflow-hidden border border-outline-variant/30 bg-white shadow-lg select-none"
              >
                <div className={isRevoked ? "grayscale-[35%] opacity-90 pointer-events-none" : "pointer-events-none"}>
                  <CertificateCanvasPreview
                    data={certificateRenderData}
                    scale={Math.min(0.75, Number((0.5 * modalZoom).toFixed(2)))}
                    verificationWatermark={canvasWatermarkText}
                    bare
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </dialog>

      {/* Camera & Image QR Code Scanner Dialog */}
      {scannerOpen && (
        <CertificateQrScannerDialog
          isOpen={scannerOpen}
          isRtl={isRtl}
          onClose={() => setScannerOpen(false)}
          onDetected={handleQrDetected}
        />
      )}
    </main>
  );
}
