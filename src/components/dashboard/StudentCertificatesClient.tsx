"use client";

import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useRouter } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import {
  FiAlertTriangle,
  FiArrowRight,
  FiAward,
  FiDownload,
  FiExternalLink,
  FiLock,
  FiMaximize2,
  FiMessageSquare,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiStar,
  FiX,
} from "react-icons/fi";
import { createClient } from "@/utils/supabase/client";
import { markStudentCategoryReadFromClient } from "@/lib/student-notifications";
import { useVisibilityRefresh } from "@/hooks/useVisibilityRefresh";
import type { CertificateRecord } from "@/types/certificate";
import type { StudentFeedbackRecord } from "@/types/feedback";
import { certificateRecordToRenderData } from "@/lib/certificate-utils";
import {
  findMatchingStudentFeedback,
  isCertificateFeedbackRequired,
  isCertificateFeedbackUnlocked,
} from "@/lib/feedback-utils";
import CertificateCanvasPreview from "@/components/certificates/CertificateCanvasPreview";
import CertificatePreviewModal from "@/components/certificates/CertificatePreviewModal";
import FeedbackModal from "@/components/feedback/FeedbackModal";

interface StudentCertificateCoverCardProps {
  cert: CertificateRecord;
  origin: string;
  isRevoked: boolean;
  feedbackRequired: boolean;
  feedbackUnlocked: boolean;
  matchedFeedback: StudentFeedbackRecord | null;
  feedbackSchemaReady: boolean;
  statusIssuedLabel: string;
  statusRevokedLabel: string;
  needFeedbackLabel: string;
  verifyBtnLabel: string;
  downloadBtnLabel: string;
  unlockBtnLabel: string;
  giveFeedbackBtnLabel: string;
  lockedOnceBadgeLabel: string;
  ratedShortLabel: string | null;
  onOpenCertificate: (cert: CertificateRecord, isLockedGate: boolean) => void;
  onOpenOptionalFeedback: (cert: CertificateRecord) => void;
}

const StudentCertificateCoverCard = memo(function StudentCertificateCoverCard({
  cert,
  origin,
  isRevoked,
  feedbackRequired,
  feedbackUnlocked,
  matchedFeedback,
  feedbackSchemaReady,
  statusIssuedLabel,
  statusRevokedLabel,
  needFeedbackLabel,
  verifyBtnLabel,
  downloadBtnLabel,
  unlockBtnLabel,
  giveFeedbackBtnLabel,
  lockedOnceBadgeLabel,
  ratedShortLabel,
  onOpenCertificate,
  onOpenOptionalFeedback,
}: StudentCertificateCoverCardProps) {
  const isLockedGate = !isRevoked && !feedbackUnlocked;
  const verifyUrlHref = `/sertifikat/${encodeURIComponent(cert.certificate_code)}`;

  const coverRenderData = useMemo(() => {
    const base = certificateRecordToRenderData(cert, origin);
    if (!isLockedGate) return base;
    return {
      ...base,
      certificate_code: "••••-••••",
      digital_seal: null,
      layout_config: {
        ...base.layout_config,
        showQr: false,
      },
    };
  }, [cert, origin, isLockedGate]);

  return (
    <article
      className={`@container group relative flex flex-col overflow-hidden rounded-2xl sm:rounded-3xl bg-surface border shadow-sm transition-all duration-200 ${
        isRevoked
          ? "border-rose-200/90 hover:shadow-md"
          : "border-outline-variant/35 hover:border-primary/45 hover:shadow-lg motion-safe:hover:-translate-y-0.5"
      }`}
    >
      {/* Pure Framed Certificate Cover */}
      <div
        className="relative w-full aspect-[2480/1754] overflow-hidden bg-slate-100 border-b border-outline-variant/20"
        onContextMenu={(e) => {
          if (isLockedGate) e.preventDefault();
        }}
      >
        <div
          className={`w-full h-full transition-transform duration-300 ${
            isLockedGate
              ? "blur-[7px] scale-[1.04] opacity-85 pointer-events-none select-none"
              : "motion-safe:group-hover:scale-[1.015]"
          }`}
        >
          <CertificateCanvasPreview data={coverRenderData} scale={0.42} bare />
        </div>

        {/* Cover Interactive Trigger */}
        <button
          type="button"
          onClick={() => onOpenCertificate(cert, isLockedGate)}
          aria-label={
            isLockedGate
              ? `${unlockBtnLabel}: ${cert.activity_title}`
              : `${downloadBtnLabel}: ${cert.activity_title}`
          }
          className="absolute inset-0 w-full h-full cursor-pointer focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-primary"
        >
          {isLockedGate ? (
            <span className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-slate-950/35 backdrop-blur-[2px]">
              <span className="w-11 h-11 rounded-2xl bg-amber-500 text-white shadow-md flex items-center justify-center mb-2.5">
                <FiLock size={20} />
              </span>
              <span className="px-3.5 py-1.5 rounded-xl bg-white/95 text-slate-900 text-xs font-extrabold shadow-sm">
                {unlockBtnLabel}
              </span>
            </span>
          ) : (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-slate-950/55 via-slate-950/15 to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 hidden sm:flex items-center justify-end">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/95 text-slate-900 text-[11px] font-bold shadow-sm">
                <FiMaximize2 size={12} className="text-primary" />
                <span>{isRevoked ? statusRevokedLabel : downloadBtnLabel}</span>
              </span>
            </span>
          )}
        </button>
      </div>

      {/* Sleek Minimal Card Footer */}
      <footer className="px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col gap-2.5 bg-surface">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <h3 className="font-extrabold text-sm sm:text-[15px] text-on-surface leading-snug line-clamp-1">
              {cert.activity_title}
            </h3>
            <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
              <span className="font-semibold text-primary">{cert.role_title}</span>
              {cert.certificate_number ? ` • ${cert.certificate_number}` : ""}
            </p>
          </div>

          <span
            className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
              isRevoked
                ? "bg-rose-100 text-rose-700"
                : isLockedGate
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-700"
            }`}
          >
            {isRevoked ? (
              <FiAlertTriangle size={11} />
            ) : isLockedGate ? (
              <FiLock size={10} />
            ) : (
              <FiShield size={11} />
            )}
            <span>
              {isRevoked
                ? statusRevokedLabel
                : isLockedGate
                  ? needFeedbackLabel
                  : statusIssuedLabel}
            </span>
          </span>
        </div>

        {isRevoked && cert.revoked_reason && (
          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200/80 rounded-xl px-2.5 py-1.5 line-clamp-2">
            {cert.revoked_reason}
          </p>
        )}

        <div className="flex flex-wrap @sm:flex-nowrap items-center justify-between gap-2 pt-1 border-t border-outline-variant/20">
          <div className="flex items-center gap-1.5 min-w-0">
            <a
              href={verifyUrlHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl border border-outline-variant/45 text-[11px] font-bold text-on-surface hover:border-primary hover:text-primary transition-colors whitespace-nowrap"
            >
              <FiExternalLink size={12} />
              <span>{verifyBtnLabel}</span>
            </a>

            {!isRevoked && feedbackSchemaReady && (
              matchedFeedback && ratedShortLabel ? (
                <span
                  title={lockedOnceBadgeLabel}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 select-none whitespace-nowrap"
                >
                  <FiStar size={11} className="fill-amber-400 text-amber-500 shrink-0" />
                  <span>{ratedShortLabel}</span>
                </span>
              ) : !feedbackRequired ? (
                <button
                  type="button"
                  onClick={() => onOpenOptionalFeedback(cert)}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FiMessageSquare size={12} className="shrink-0" />
                  <span>{giveFeedbackBtnLabel}</span>
                </button>
              ) : null
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenCertificate(cert, isLockedGate)}
            className={`w-full @sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-white text-xs font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap ${
              isRevoked
                ? "bg-rose-600 hover:bg-rose-700"
                : isLockedGate
                  ? "bg-amber-600 hover:bg-amber-700"
                  : "bg-primary hover:bg-primary/90"
            }`}
          >
            {isRevoked ? (
              <>
                <FiAlertTriangle size={13} />
                <span>Detail Pencabutan</span>
              </>
            ) : isLockedGate ? (
              <>
                <FiMessageSquare size={13} />
                <span>{unlockBtnLabel}</span>
              </>
            ) : (
              <>
                <FiDownload size={13} />
                <span>{downloadBtnLabel}</span>
              </>
            )}
          </button>
        </div>
      </footer>
    </article>
  );
});

export default function StudentCertificatesClient({
  userId,
  certificates,
  initialFeedbacks = [],
  feedbackSchemaReady = true,
}: {
  userId: string;
  certificates: CertificateRecord[];
  initialFeedbacks?: StudentFeedbackRecord[];
  feedbackSchemaReady?: boolean;
}) {
  const t = useTranslations("StudentDashboard");
  const tFb = useTranslations("AgendaFeedback");
  const locale = useLocale();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [previewCert, setPreviewCert] = useState<CertificateRecord | null>(null);
  const [feedbackModalState, setFeedbackModalState] = useState<{
    cert: CertificateRecord;
    isGate: boolean;
  } | null>(null);
  const [localFeedbacks, setLocalFeedbacks] = useState<StudentFeedbackRecord[]>([]);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ""
  );

  const allFeedbacks = useMemo(
    () => [...localFeedbacks, ...initialFeedbacks],
    [localFeedbacks, initialFeedbacks]
  );

  useEffect(() => {
    markStudentCategoryReadFromClient(supabase, "certificate");

    const channel = supabase
      .channel(`student_certs_${userId}_${Date.now()}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "certificates",
          filter: `user_id=eq.${userId}`,
        },
        () => router.refresh()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, userId, router]);

  useVisibilityRefresh(
    () => {
      router.refresh();
    },
    { minGapMs: 10_000, intervalMs: 45_000 }
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return certificates;
    return certificates.filter(
      (c) =>
        c.activity_title.toLowerCase().includes(q) ||
        c.role_title.toLowerCase().includes(q) ||
        c.certificate_code.toLowerCase().includes(q) ||
        c.certificate_number.toLowerCase().includes(q) ||
        c.recipient_name.toLowerCase().includes(q)
    );
  }, [certificates, searchQuery]);

  const handleRefresh = () => {
    setRefreshing(true);
    router.refresh();
    setTimeout(() => setRefreshing(false), 600);
  };

  const handleOpenCertificate = useCallback(
    (cert: CertificateRecord, isLockedGate: boolean) => {
      if (isLockedGate) {
        setFeedbackModalState({ cert, isGate: true });
      } else {
        setPreviewCert(cert);
      }
    },
    []
  );

  const handleOpenOptionalFeedback = useCallback((cert: CertificateRecord) => {
    setFeedbackModalState({ cert, isGate: false });
  }, []);

  return (
    <div className="space-y-5 sm:space-y-6 animate-fade-in">
      {/* Compact Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-2xl font-extrabold text-on-surface flex items-center gap-2">
            <FiAward className="text-primary shrink-0" size={22} />
            <span className="truncate">{t("certificatesPageTitle")}</span>
          </h2>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5 max-w-2xl">
            {t("certificatesPageSubtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl bg-surface border border-outline-variant/40 text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors shrink-0 cursor-pointer"
        >
          <FiRefreshCw size={14} className={refreshing ? "animate-spin text-primary" : ""} />
          <span className="hidden sm:inline">{t("refreshBtn")}</span>
        </button>
      </div>

      {/* Compact Count & Search Bar */}
      {certificates.length > 0 && (
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-on-surface-variant px-1">
            <span>Total:</span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary/10 text-primary font-extrabold">
              {certificates.length}
            </span>
            <span>e-sertifikat</span>
          </div>
          <div className="relative w-full sm:w-80">
            <FiSearch
              size={14}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("certificatesSearchPlaceholder")}
              className="w-full bg-background border border-outline-variant/50 rounded-xl pl-9 pr-8 py-2 text-xs focus:border-primary outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t("resetFilter")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                <FiX size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Gallery List */}
      {certificates.length === 0 ? (
        <div className="bg-surface border border-outline-variant/30 rounded-3xl p-10 text-center flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3">
            <FiAward size={26} />
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-on-surface">
            {t("emptyCertificatesTitle")}
          </h3>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-1 max-w-md leading-relaxed">
            {t("emptyCertificatesDesc")}
          </p>
          <Link
            href="/agenda"
            className="mt-5 inline-flex items-center gap-2 bg-primary text-white text-xs sm:text-sm font-bold px-5 py-2.5 rounded-xl hover:bg-primary/90 transition-colors"
          >
            {t("exploreActivities")} <FiArrowRight size={14} />
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-surface border border-outline-variant/30 rounded-3xl p-10 text-center flex flex-col items-center">
          <h3 className="text-base font-extrabold text-on-surface">{t("emptyFilterTitle")}</h3>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-1">{t("emptyFilterDesc")}</p>
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="mt-4 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer"
          >
            {t("resetFilter")}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          {filtered.map((cert) => {
            const isRevoked = cert.status === "revoked";
            const feedbackRequired =
              feedbackSchemaReady && isCertificateFeedbackRequired(cert);
            const matchedFeedback = feedbackSchemaReady
              ? findMatchingStudentFeedback(allFeedbacks, {
                  certificateId: cert.id,
                  agendaId: cert.agenda_id,
                  templateId: cert.template_id,
                })
              : null;
            const feedbackUnlocked = isCertificateFeedbackUnlocked({
              cert,
              feedbacks: allFeedbacks,
              feedbackSchemaReady,
            });

            return (
              <StudentCertificateCoverCard
                key={cert.id}
                cert={cert}
                origin={origin}
                isRevoked={isRevoked}
                feedbackRequired={feedbackRequired}
                feedbackUnlocked={feedbackUnlocked}
                matchedFeedback={matchedFeedback}
                feedbackSchemaReady={feedbackSchemaReady}
                statusIssuedLabel={t("certStatusIssued")}
                statusRevokedLabel={t("certStatusRevoked")}
                needFeedbackLabel={tFb("needFeedbackBadge")}
                verifyBtnLabel={t("certVerifyBtn")}
                downloadBtnLabel={t("certDownloadBtn")}
                unlockBtnLabel={tFb("unlockCertBtn")}
                giveFeedbackBtnLabel={tFb("giveFeedbackBtn")}
                lockedOnceBadgeLabel={tFb("lockedOnceBadge")}
                ratedShortLabel={
                  matchedFeedback
                    ? tFb("ratedShortBtn", { rating: matchedFeedback.rating })
                    : null
                }
                onOpenCertificate={handleOpenCertificate}
                onOpenOptionalFeedback={handleOpenOptionalFeedback}
              />
            );
          })}
        </div>
      )}

      <CertificatePreviewModal
        certificate={previewCert}
        isOpen={Boolean(previewCert)}
        onClose={() => setPreviewCert(null)}
        showLinkedInAdd
        locale={locale}
      />

      {feedbackModalState && (
        <FeedbackModal
          isOpen={Boolean(feedbackModalState)}
          onClose={() => setFeedbackModalState(null)}
          activityTitle={feedbackModalState.cert.activity_title}
          target={{
            agendaId: feedbackModalState.cert.agenda_id,
            templateId: feedbackModalState.cert.template_id,
            certificateId: feedbackModalState.cert.id,
            source: "certificate",
            roleLabel: feedbackModalState.cert.role_title,
          }}
          isCertificateGate={feedbackModalState.isGate}
          onSubmitted={(saved) => {
            const currentState = feedbackModalState;
            setLocalFeedbacks((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id),
            ]);
            setFeedbackModalState(null);
            if (currentState.isGate) {
              setPreviewCert(currentState.cert);
            }
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
