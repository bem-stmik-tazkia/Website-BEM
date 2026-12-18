"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Link, useRouter } from "@/i18n/routing";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import {
  FiAlertCircle,
  FiArrowRight,
  FiAward,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiDownload,
  FiExternalLink,
  FiEye,
  FiImage,
  FiLock,
  FiMessageSquare,
  FiRefreshCw,
  FiSearch,
  FiStar,
  FiX,
  FiXCircle,
} from "react-icons/fi";
import { createClient } from "@/utils/supabase/client";
import { markStudentCategoryReadFromClient } from "@/lib/student-notifications";
import { useTranslatedList } from "@/hooks/useTranslatedContent";
import { useVisibilityRefresh } from "@/hooks/useVisibilityRefresh";
import type { StudentRegistrationRecord } from "@/lib/student-dashboard";
import type { CertificateRecord } from "@/types/certificate";
import type { StudentFeedbackRecord } from "@/types/feedback";
import CertificatePreviewModal from "@/components/certificates/CertificatePreviewModal";
import FeedbackModal, {
  type FeedbackTargetContext,
} from "@/components/feedback/FeedbackModal";
import {
  canSubmitAgendaFeedback,
  findMatchingStudentFeedback,
  isAgendaFeedbackWindowOpen,
  isCertificateFeedbackUnlocked,
} from "@/lib/feedback-utils";
import { formatRecipientInlineSummary } from "@/lib/certificate-utils";
import { getOwnRegistrationSignedUrls } from "@/app/[locale]/dashboard/kegiatan/actions";
import {
  getRegistrationImagePreviewUrl,
  getRepeaterSubFields,
  getSafeHttpsUrl,
  isRegistrationPrivatePath,
  isRepeaterRowEmpty,
  parseRepeaterValue,
} from "@/lib/registration-utils";
import { SLOT_ANGKATAN_FIELD_ID, SLOT_JURUSAN_FIELD_ID } from "@/lib/slot-quota";
import {
  dedupeCategoryLabel,
  getDefaultPosterBgClass,
  getKegiatanPosterUrl,
  isDefaultPosterPath,
  isSvgImageUrl,
} from "@/lib/default-posters";

type FilterStatus = "all" | "pending" | "accepted" | "rejected";

function formatShortDate(dateStr: string | null | undefined, locale: string): string {
  if (!dateStr) return "-";
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatDateTimeShort(dateStr: string | null | undefined, locale: string): string {
  if (!dateStr) return "-";
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function StudentRegistrationsClient({
  userId,
  registrations,
  certificates = [],
  initialFeedbacks = [],
  feedbackSchemaReady = true,
}: {
  userId: string;
  registrations: StudentRegistrationRecord[];
  certificates?: CertificateRecord[];
  initialFeedbacks?: StudentFeedbackRecord[];
  feedbackSchemaReady?: boolean;
}) {
  const t = useTranslations("StudentDashboard");
  const tFb = useTranslations("AgendaFeedback");
  const locale = useLocale();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [statusFilter, setStatusFilter] = useState<FilterStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [previewCert, setPreviewCert] = useState<CertificateRecord | null>(null);
  const [localFeedbacks, setLocalFeedbacks] = useState<StudentFeedbackRecord[]>([]);
  const [feedbackModalCtx, setFeedbackModalCtx] = useState<{
    activityTitle: string;
    target: FeedbackTargetContext;
    existingFeedback: StudentFeedbackRecord | null;
    gateCertificate?: CertificateRecord | null;
  } | null>(null);

  const allFeedbacks = useMemo(
    () => [...localFeedbacks, ...initialFeedbacks],
    [localFeedbacks, initialFeedbacks]
  );
  const [activeReasonModal, setActiveReasonModal] = useState<{
    title: string;
    itemName?: string | null;
    reason: string;
    reapplyHref?: string | null;
  } | null>(null);
  const [activeDetailModal, setActiveDetailModal] = useState<{
    reg: StudentRegistrationRecord;
    displayTitle: string;
    detailHref: string;
    reapplyHref: string | null;
  } | null>(null);
  const [ownSignedUrls, setOwnSignedUrls] = useState<Record<string, string>>({});
  const [loadingOwnPhotos, setLoadingOwnPhotos] = useState(false);

  const rawDetailFields = useMemo(
    () =>
      (activeDetailModal?.reg.fields || []).map((f) => ({
        ...f,
        _tid: `${activeDetailModal?.reg.agenda_id}_${f.id}`,
      })),
    [activeDetailModal]
  );

  const { data: translatedDetailFields } = useTranslatedList(
    rawDetailFields,
    "agenda_form_fields",
    locale,
    ["label"],
    "_tid"
  );

  useEffect(() => {
    if (!activeDetailModal) {
      setOwnSignedUrls({});
      setLoadingOwnPhotos(false);
      return;
    }
    const resp = activeDetailModal.reg.responses || {};
    const privatePaths = Object.values(resp).filter((v): v is string =>
      isRegistrationPrivatePath(v)
    );
    if (privatePaths.length === 0) {
      setOwnSignedUrls({});
      setLoadingOwnPhotos(false);
      return;
    }

    let cancelled = false;
    setLoadingOwnPhotos(true);
    getOwnRegistrationSignedUrls(activeDetailModal.reg.agenda_id, privatePaths)
      .then((urls) => {
        if (!cancelled) setOwnSignedUrls(urls);
      })
      .catch(() => {
        if (!cancelled) setOwnSignedUrls({});
      })
      .finally(() => {
        if (!cancelled) setLoadingOwnPhotos(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeDetailModal]);

  // Tandai notifikasi pendaftaran terbaca saat halaman dibuka & listen realtime
  useEffect(() => {
    markStudentCategoryReadFromClient(supabase, "registration");

    const channel = supabase
      .channel(`student_regs_${userId}_${Date.now()}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "volunteer_applications",
          filter: `user_id=eq.${userId}`,
        },
        () => router.refresh()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, userId, router]);

  useVisibilityRefresh(() => {
    router.refresh();
  }, { minGapMs: 10_000, intervalMs: 45_000 });

  // Sembunyikan riwayat "Ditolak" yang sudah digantikan oleh pengajuan ulang aktif / lebih baru
  // agar tampilan dashboard mahasiswa tetap bersih (audit trail tetap tersimpan di database).
  const visibleRegistrations = useMemo(() => {
    return registrations.filter((reg) => {
      if (reg.status !== "rejected") return true;
      const regTime = new Date(reg.created_at).getTime();
      const isSuperseded = registrations.some((other) => {
        if (other.id === reg.id || other.agenda_id !== reg.agenda_id) return false;
        if ((other.item_id || null) !== (reg.item_id || null)) return false;
        if (other.status === "pending" || other.status === "accepted") return true;
        return new Date(other.created_at).getTime() > regTime;
      });
      return !isSuperseded;
    });
  }, [registrations]);

  const agendaDocs = useMemo(
    () =>
      visibleRegistrations.map((r) => ({
        id: r.agenda?.id || r.agenda_id,
        title: r.agenda?.title || t("untitledAgenda"),
        category: r.agenda?.category || "",
      })),
    [visibleRegistrations, t]
  );

  const { data: translatedAgendas } = useTranslatedList(
    agendaDocs,
    "agenda_kegiatan",
    locale,
    ["title", "category"]
  );

  const counts = useMemo(
    () => ({
      all: visibleRegistrations.length,
      pending: visibleRegistrations.filter((r) => r.status === "pending").length,
      accepted: visibleRegistrations.filter((r) => r.status === "accepted").length,
      rejected: visibleRegistrations.filter((r) => r.status === "rejected").length,
    }),
    [visibleRegistrations]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleRegistrations
      .map((reg, idx) => ({
        reg,
        displayTitle:
          translatedAgendas[idx]?.title || reg.agenda?.title || t("untitledAgenda"),
        displayCategory:
          translatedAgendas[idx]?.category || reg.agenda?.category || "",
      }))
      .filter(({ reg, displayTitle }) => {
        if (statusFilter !== "all" && reg.status !== statusFilter) return false;
        if (q) {
          const matchTitle = displayTitle.toLowerCase().includes(q);
          const matchItem = (reg.item_name || "").toLowerCase().includes(q);
          if (!matchTitle && !matchItem) return false;
        }
        return true;
      });
  }, [visibleRegistrations, translatedAgendas, statusFilter, searchQuery, t]);

  const handleRefresh = () => {
    setRefreshing(true);
    router.refresh();
    setTimeout(() => setRefreshing(false), 600);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-on-surface">
            {t("activitiesPageTitle")}
          </h2>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5 max-w-2xl">
            {t("activitiesPageSubtitle")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-surface border border-outline-variant/40 text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors self-start sm:self-auto cursor-pointer"
        >
          <FiRefreshCw size={14} className={refreshing ? "animate-spin text-primary" : ""} />
          <span>{t("refreshBtn")}</span>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="bg-surface border border-outline-variant/30 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", t("filterAll"), counts.all],
              ["pending", t("filterPending"), counts.pending],
              ["accepted", t("filterAccepted"), counts.accepted],
              ["rejected", t("filterRejected"), counts.rejected],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                statusFilter === key
                  ? "bg-primary text-white shadow-xs"
                  : "bg-surface-variant/30 text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span>{label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  statusFilter === key ? "bg-white/20 text-white" : "bg-surface text-on-surface"
                }`}
              >
                {count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <FiSearch
            size={15}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="w-full bg-background border border-outline-variant/50 rounded-xl pl-9 pr-3 py-2 text-xs focus:border-primary outline-none"
          />
        </div>
      </div>

      {/* Registration Cards */}
      {visibleRegistrations.length === 0 ? (
        <div className="bg-surface border border-outline-variant/30 rounded-3xl p-10 text-center flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-3">
            <FiCalendar size={26} />
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-on-surface">
            {t("emptyRegistrationsTitle")}
          </h3>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-1 max-w-md">
            {t("emptyRegistrationsDesc")}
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
          <h3 className="text-base font-extrabold text-on-surface">
            {t("emptyFilterTitle")}
          </h3>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-1">
            {t("emptyFilterDesc")}
          </p>
          <button
            type="button"
            onClick={() => {
              setStatusFilter("all");
              setSearchQuery("");
            }}
            className="mt-4 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors cursor-pointer"
          >
            {t("resetFilter")}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map(({ reg, displayTitle, displayCategory }) => {
            const agendaType =
              reg.agenda?.type === "volunteer"
                ? "volunteer"
                : reg.agenda?.type === "lomba"
                ? "lomba"
                : "event";
            const poster = getKegiatanPosterUrl(reg.agenda?.image_url, agendaType);
            const isDefault = isDefaultPosterPath(poster);
            const detailHref = `/agenda/${reg.agenda?.slug || reg.agenda_id}?from=dashboard-kegiatan`;
            const catLabel = dedupeCategoryLabel(displayCategory);

            const isAccepted = reg.status === "accepted";
            const isRejected = reg.status === "rejected";
            const hasActiveReapplication =
              isRejected &&
              registrations.some(
                (other) =>
                  other.id !== reg.id &&
                  other.agenda_id === reg.agenda_id &&
                  (other.status === "pending" || other.status === "accepted") &&
                  (other.item_id || null) === (reg.item_id || null)
              );
            const reapplyHref =
              isRejected && !hasActiveReapplication
                ? `/agenda/${reg.agenda?.slug || reg.agenda_id}/apply${
                    reg.item_id ? `?item=${reg.item_id}` : ""
                  }`
                : null;
            const itemNameLower = (reg.item_name || "").trim().toLowerCase();
            const isPrimaryAcceptedForAgenda =
              registrations.find(
                (other) => other.status === "accepted" && other.agenda_id === reg.agenda_id
              )?.id === reg.id;
            const directCertMatches = isAccepted
              ? certificates.filter(
                  (c) => c.status === "issued" && c.application_id === reg.id
                )
              : [];
            const legacyCertMatches =
              isAccepted && directCertMatches.length === 0
                ? (() => {
                    if (itemNameLower) {
                      const byItem = certificates.filter(
                        (c) =>
                          c.status === "issued" &&
                          !c.application_id &&
                          c.agenda_id === reg.agenda_id &&
                          c.role_title.toLowerCase().includes(itemNameLower)
                      );
                      if (byItem.length > 0) return byItem;
                    }
                    if (isPrimaryAcceptedForAgenda) {
                      const byAgenda = certificates.filter(
                        (c) =>
                          c.status === "issued" &&
                          !c.application_id &&
                          Boolean(c.agenda_id) &&
                          c.agenda_id === reg.agenda_id
                      );
                      if (byAgenda.length > 0) return byAgenda;
                    }
                    return [];
                  })()
                : [];
            const matchedCertificates =
              directCertMatches.length > 0 ? directCertMatches : legacyCertMatches;
            const primaryMatchedCert = matchedCertificates[0] || null;
            const allMatchedCertsUnlocked = matchedCertificates.every((mc) =>
              isCertificateFeedbackUnlocked({
                cert: mc,
                feedbacks: allFeedbacks,
                feedbackSchemaReady,
              })
            );
            const existingAgendaFeedback = findMatchingStudentFeedback(allFeedbacks, {
              agendaId: reg.agenda_id,
              certificateId: primaryMatchedCert?.id,
              templateId: primaryMatchedCert?.template_id,
            });
            const canGiveRegFeedback =
              feedbackSchemaReady &&
              canSubmitAgendaFeedback({
                agendaType,
                windowOpen: reg.agenda
                  ? isAgendaFeedbackWindowOpen({ ...reg.agenda, is_published: true })
                  : false,
                isAcceptedParticipant: isAccepted,
                hasEligibleCertificate: matchedCertificates.some((mc) => mc.status === "issued"),
              });

            return (
              <div
                key={reg.id}
                className="bg-surface border border-outline-variant/30 rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-xs hover:border-primary/40 transition-all flex flex-col md:flex-row gap-4 sm:gap-5"
              >
                {/* Poster Thumbnail */}
                <Link
                  href={detailHref}
                  className={`w-full md:w-52 aspect-[16/9] rounded-xl sm:rounded-2xl overflow-hidden relative shrink-0 ${
                    isDefault ? getDefaultPosterBgClass(agendaType) : "bg-surface-variant"
                  }`}
                >
                  <Image
                    src={poster}
                    alt={displayTitle}
                    fill
                    unoptimized={isSvgImageUrl(poster)}
                    sizes="(max-width: 768px) 100vw, 220px"
                    className="object-cover"
                  />
                </Link>

                {/* Info */}
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                            agendaType === "volunteer"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : agendaType === "lomba"
                              ? "bg-orange-50 text-orange-700 border border-orange-200"
                              : "bg-primary/10 text-primary"
                          }`}
                        >
                          {agendaType === "volunteer"
                            ? t("typeVolunteer")
                            : agendaType === "lomba"
                            ? (t.has("typeLomba") ? t("typeLomba") : "Lomba")
                            : t("typeEvent")}
                        </span>
                        {catLabel && (
                          <span className="text-[10px] font-bold text-secondary uppercase tracking-wider">
                            {catLabel}
                          </span>
                        )}
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold ${
                          isAccepted
                            ? "bg-emerald-100 text-emerald-700"
                            : isRejected
                              ? "bg-rose-100 text-rose-700"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {isAccepted ? (
                          <FiCheckCircle size={13} />
                        ) : isRejected ? (
                          <FiXCircle size={13} />
                        ) : (
                          <FiClock size={13} />
                        )}
                        {isAccepted
                          ? t("statusAccepted")
                          : isRejected
                            ? t("statusRejected")
                            : t("statusPending")}
                      </span>
                    </div>

                    <Link
                      href={detailHref}
                      className="font-extrabold text-base sm:text-lg text-on-surface hover:text-primary transition-colors line-clamp-2"
                    >
                      {displayTitle}
                    </Link>

                    <p
                      className={`text-xs mt-1 font-medium ${
                        isAccepted
                          ? "text-emerald-700"
                          : isRejected
                            ? "text-rose-600"
                            : "text-amber-700"
                      }`}
                    >
                      {isAccepted
                        ? t("statusAcceptedHint")
                        : isRejected
                          ? t("statusRejectedHint")
                          : t("statusPendingHint")}
                    </p>
                  </div>

                  {/* Metadata & E-Certificate Slot */}
                  <div className="pt-3 border-t border-outline-variant/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-on-surface-variant">
                      {reg.item_name && (
                        <span>
                          {t("positionLabel")}:{" "}
                          <strong className="text-on-surface">{reg.item_name}</strong>
                        </span>
                      )}
                      {reg.agenda?.date && (
                        <span>
                          {t("eventDateLabel")}:{" "}
                          <strong className="text-on-surface">
                            {formatShortDate(reg.agenda.date, locale)}
                          </strong>
                        </span>
                      )}
                      <span>
                        {t("appliedAtLabel")}:{" "}
                        <strong className="text-on-surface">
                          {formatShortDate(reg.created_at, locale)}
                        </strong>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                      {isAccepted &&
                        matchedCertificates.map((certItem) => {
                          const certUnlocked = isCertificateFeedbackUnlocked({
                            cert: certItem,
                            feedbacks: allFeedbacks,
                            feedbackSchemaReady,
                          });
                          const hasDistinctNames =
                            matchedCertificates.length > 1 &&
                            new Set(
                              matchedCertificates.map((m) =>
                                m.recipient_name.trim().toLowerCase()
                              )
                            ).size > 1;
                          const multiSuffix =
                            matchedCertificates.length > 1
                              ? ` (${
                                  hasDistinctNames
                                    ? formatRecipientInlineSummary(certItem.recipient_name, {
                                        maxNames: 1,
                                      })
                                    : certItem.role_title
                                })`
                              : "";

                          return (
                            <button
                              key={certItem.id}
                              type="button"
                              onClick={() => {
                                if (!certUnlocked) {
                                  setFeedbackModalCtx({
                                    activityTitle: displayTitle,
                                    target: {
                                      agendaId: certItem.agenda_id || reg.agenda_id,
                                      templateId: certItem.template_id,
                                      certificateId: certItem.id,
                                      applicationId: reg.id,
                                      source: "certificate",
                                      roleLabel: certItem.role_title,
                                    },
                                    existingFeedback: existingAgendaFeedback,
                                    gateCertificate: certItem,
                                  });
                                } else {
                                  setPreviewCert(certItem);
                                }
                              }}
                              className={`flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl text-white text-xs sm:text-[11px] font-bold shadow-2xs transition-colors cursor-pointer ${
                                !certUnlocked
                                  ? "bg-amber-600 hover:bg-amber-700"
                                  : "bg-emerald-600 hover:bg-emerald-700"
                              }`}
                            >
                              {!certUnlocked ? (
                                <>
                                  <FiLock size={13} className="shrink-0" />
                                  <span>{tFb("unlockCertBtn")}{multiSuffix}</span>
                                </>
                              ) : (
                                <>
                                  <FiDownload size={13} className="shrink-0" />
                                  <span>{t("certificateIssuedBtn")}{multiSuffix}</span>
                                </>
                              )}
                            </button>
                          );
                        })}
                      {canGiveRegFeedback && (matchedCertificates.length === 0 || allMatchedCertsUnlocked) && (
                        existingAgendaFeedback ? (
                          <span
                            title={tFb("lockedOnceBadge")}
                            className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold border bg-emerald-50 text-emerald-800 border-emerald-200 select-none"
                          >
                            <FiStar size={12} className="fill-amber-400 text-amber-500 shrink-0" />
                            <span>
                              {tFb("ratedShortBtn", {
                                rating: existingAgendaFeedback.rating,
                              })}
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setFeedbackModalCtx({
                                activityTitle: displayTitle,
                                target: {
                                  agendaId: reg.agenda_id,
                                  applicationId: reg.id,
                                  source: "registration",
                                  roleLabel:
                                    reg.item_name?.trim() ||
                                    (agendaType === "lomba"
                                      ? "Peserta Lomba"
                                      : agendaType === "volunteer"
                                        ? "Panitia / Volunteer"
                                        : "Peserta Kegiatan"),
                                },
                                existingFeedback: null,
                                gateCertificate: null,
                              })
                            }
                            className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl text-xs sm:text-[11px] font-bold border transition-colors cursor-pointer bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100"
                          >
                            <FiMessageSquare size={12} className="shrink-0" />
                            <span>{tFb("giveFeedbackBtn")}</span>
                          </button>
                        )
                      )}
                      {isRejected && reg.rejection_reason && (
                        <button
                          type="button"
                          onClick={() =>
                            setActiveReasonModal({
                              title: displayTitle,
                              itemName: reg.item_name,
                              reason: reg.rejection_reason!,
                              reapplyHref,
                            })
                          }
                          className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <FiAlertCircle size={13} className="shrink-0" />
                          <span>
                            {t.has("rejectionReasonLabel")
                              ? t("rejectionReasonLabel")
                              : "Alasan Penolakan"}
                          </span>
                        </button>
                      )}
                      {reapplyHref && (
                        <Link
                          href={reapplyHref}
                          className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-primary text-white hover:bg-primary/90 text-xs font-bold shadow-2xs transition-colors"
                        >
                          <FiRefreshCw size={12} className="shrink-0" />
                          <span>{t.has("reapplyBtn") ? t("reapplyBtn") : "Daftar Ulang"}</span>
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setActiveDetailModal({
                            reg,
                            displayTitle,
                            detailHref,
                            reapplyHref,
                          })
                        }
                        className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-surface-variant/40 hover:bg-primary hover:text-white text-on-surface text-xs font-bold transition-colors cursor-pointer"
                      >
                        <FiEye size={13} className="shrink-0" />
                        <span>{t("viewDetailBtn")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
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

      {feedbackModalCtx && (
        <FeedbackModal
          isOpen={Boolean(feedbackModalCtx)}
          onClose={() => setFeedbackModalCtx(null)}
          activityTitle={feedbackModalCtx.activityTitle}
          target={feedbackModalCtx.target}
          existingFeedback={feedbackModalCtx.existingFeedback}
          isCertificateGate={Boolean(feedbackModalCtx.gateCertificate)}
          onSubmitted={(saved) => {
            const gateCertToOpen = feedbackModalCtx.gateCertificate || null;
            setLocalFeedbacks((prev) => [
              saved,
              ...prev.filter((item) => item.id !== saved.id),
            ]);
            setFeedbackModalCtx(null);
            if (gateCertToOpen) {
              setPreviewCert(gateCertToOpen);
            }
            router.refresh();
          }}
        />
      )}

      {activeReasonModal && (
        <div
          className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveReasonModal(null)}
        >
          <div
            className="bg-surface rounded-2xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-outline-variant/30 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <FiAlertCircle size={18} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-extrabold text-sm sm:text-base text-on-surface">
                    {t.has("rejectionReasonLabel")
                      ? t("rejectionReasonLabel")
                      : "Alasan Penolakan"}
                  </h3>
                  <p className="text-[11px] text-on-surface-variant truncate">
                    {activeReasonModal.title}
                    {activeReasonModal.itemName ? ` • ${activeReasonModal.itemName}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveReasonModal(null)}
                className="p-1.5 rounded-full hover:bg-surface-variant/50 text-on-surface-variant shrink-0"
                aria-label={t.has("closeReasonBtn") ? t("closeReasonBtn") : "Tutup"}
              >
                <FiX size={18} />
              </button>
            </div>

            <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 sm:p-4 text-xs sm:text-sm text-rose-900 whitespace-pre-wrap break-words leading-relaxed max-h-[45vh] overflow-y-auto">
              {activeReasonModal.reason}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setActiveReasonModal(null)}
                className="w-full sm:w-auto px-4 py-2 rounded-xl border border-outline-variant text-xs font-bold text-on-surface hover:bg-surface-variant/30 transition-colors"
              >
                {t.has("closeReasonBtn") ? t("closeReasonBtn") : "Tutup"}
              </button>
              {activeReasonModal.reapplyHref && (
                <Link
                  href={activeReasonModal.reapplyHref}
                  onClick={() => setActiveReasonModal(null)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                >
                  <FiRefreshCw size={12} />
                  <span>{t.has("reapplyBtn") ? t("reapplyBtn") : "Daftar Ulang"}</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {activeDetailModal && (() => {
        const { reg, displayTitle, detailHref, reapplyHref } = activeDetailModal;
        const responses = reg.responses || {};
        const detailFields = translatedDetailFields.length > 0
          ? translatedDetailFields
          : reg.fields || [];
        const isAcc = reg.status === "accepted";
        const isRej = reg.status === "rejected";
        const slotAngkatan = (responses[SLOT_ANGKATAN_FIELD_ID] || "").trim();
        const slotJurusan = (responses[SLOT_JURUSAN_FIELD_ID] || "").trim();
        const knownIds = new Set(detailFields.map((f) => f.id));
        const legacyEntries = Object.entries(responses).filter(
          ([k, v]) =>
            !knownIds.has(k) &&
            k !== SLOT_ANGKATAN_FIELD_ID &&
            k !== SLOT_JURUSAN_FIELD_ID &&
            String(v ?? "").trim().length > 0
        );

        return (
          <div
            className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={() => setActiveDetailModal(null)}
            dir={locale === "ar" ? "rtl" : "ltr"}
          >
            <div
              className="bg-surface rounded-2xl sm:rounded-3xl max-w-xl w-full shadow-2xl border border-outline-variant/30 flex flex-col max-h-[92dvh] overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="p-4 sm:p-6 border-b border-outline-variant/20 bg-surface-variant/15 flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {reg.item_name && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-primary/10 text-primary text-xs font-bold">
                        {reg.item_name}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                        isAcc
                          ? "bg-emerald-100 text-emerald-700"
                          : isRej
                            ? "bg-rose-100 text-rose-700"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {isAcc ? (
                        <FiCheckCircle size={12} />
                      ) : isRej ? (
                        <FiXCircle size={12} />
                      ) : (
                        <FiClock size={12} />
                      )}
                      <span>
                        {isAcc
                          ? t("statusAccepted")
                          : isRej
                            ? t("statusRejected")
                            : t("statusPending")}
                      </span>
                    </span>
                  </div>
                  <h3 className="font-extrabold text-base sm:text-lg text-on-surface leading-snug">
                    {t.has("detailModalTitle")
                      ? t("detailModalTitle")
                      : "Detail Pendaftaran Saya"}
                  </h3>
                  <p className="text-xs text-on-surface-variant break-words font-medium">
                    {displayTitle}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-on-surface-variant pt-0.5">
                    <span>
                      {t("appliedAtLabel")}:{" "}
                      <strong className="text-on-surface">
                        {formatDateTimeShort(reg.created_at, locale)}
                      </strong>
                    </span>
                    {reg.status !== "pending" && reg.reviewed_at && (
                      <span>
                        • {t.has("reviewedAtLabel") ? t("reviewedAtLabel") : "Direview Pada"}:{" "}
                        <strong className="text-on-surface">
                          {formatDateTimeShort(reg.reviewed_at, locale)}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveDetailModal(null)}
                  className="p-1.5 rounded-full hover:bg-surface-variant/50 text-on-surface-variant shrink-0"
                  aria-label={t.has("closeReasonBtn") ? t("closeReasonBtn") : "Tutup"}
                >
                  <FiX size={18} />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-3.5 text-xs">
                {isRej && reg.rejection_reason && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50/75 p-3.5 text-rose-900 space-y-1">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700">
                      {t.has("rejectionReasonLabel")
                        ? t("rejectionReasonLabel")
                        : "Alasan Penolakan"}
                    </p>
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {reg.rejection_reason}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-variant">
                    {t.has("submittedDataTitle")
                      ? t("submittedDataTitle")
                      : "Data yang Kamu Kirim"}
                  </p>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-on-surface-variant">
                    <FiLock size={11} />
                    <span>
                      {t.has("readOnlyBadge") ? t("readOnlyBadge") : "Hanya Baca"}
                    </span>
                  </span>
                </div>

                {(slotAngkatan || slotJurusan) && (
                  <div className="p-3 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                      {t.has("slotInfoLabel") ? t("slotInfoLabel") : "Asal Angkatan & Jurusan"}
                    </p>
                    <p className="text-sm font-semibold text-on-surface">
                      {[slotAngkatan, slotJurusan].filter(Boolean).join(" • ")}
                    </p>
                  </div>
                )}

                {detailFields.map((field, idx) => {
                  const answer = responses[field.id];
                  const safeLink = getSafeHttpsUrl(answer);
                  const isPrivate = isRegistrationPrivatePath(answer);
                  const isImage =
                    Boolean(answer) &&
                    (field.type === "image" ||
                      isPrivate ||
                      Boolean(getRegistrationImagePreviewUrl(answer)));
                  const resolvedImgUrl = isPrivate
                    ? ownSignedUrls[answer] || null
                    : getRegistrationImagePreviewUrl(answer);

                  return (
                    <div
                      key={field.id}
                      className="p-3.5 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-1.5"
                    >
                      <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                        {idx + 1}. {field.label}
                      </p>

                      {isImage ? (
                        loadingOwnPhotos && isPrivate && !resolvedImgUrl ? (
                          <div className="inline-flex items-center gap-2 text-xs text-on-surface-variant italic">
                            <FiImage size={14} />
                            <span>
                              {t.has("loadingPhotoLabel")
                                ? t("loadingPhotoLabel")
                                : "Memuat foto..."}
                            </span>
                          </div>
                        ) : resolvedImgUrl ? (
                          <div className="flex flex-wrap items-center gap-3">
                            <a
                              href={resolvedImgUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group relative w-20 h-20 rounded-xl overflow-hidden border border-outline-variant/40 bg-surface shrink-0"
                            >
                              <img
                                src={resolvedImgUrl}
                                alt={field.label}
                                className="w-full h-full object-cover"
                              />
                            </a>
                            <a
                              href={resolvedImgUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 text-primary font-bold hover:bg-primary/20 transition-colors"
                            >
                              <FiExternalLink size={12} />
                              <span>
                                {t.has("openPhotoBtn") ? t("openPhotoBtn") : "Lihat Foto"}
                              </span>
                            </a>
                          </div>
                        ) : (
                          <p className="text-xs italic text-on-surface-variant/70">
                            {t.has("photoLoadError")
                              ? t("photoLoadError")
                              : "Foto belum tersedia."}
                          </p>
                        )
                      ) : field.type === "file" ? (
                        safeLink ? (
                          <a
                            href={safeLink.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-primary bg-primary/10 px-3 py-1.5 rounded-lg font-semibold hover:bg-primary/20 transition-colors break-all"
                          >
                            <span>{safeLink.href}</span>
                            <FiExternalLink size={12} className="shrink-0" />
                          </a>
                        ) : (
                          <p className="italic text-on-surface-variant/70">
                            {answer || (t.has("emptyAnswerLabel") ? t("emptyAnswerLabel") : "Kosong")}
                          </p>
                        )
                      ) : field.type === "repeater" ? (
                        (() => {
                          const subFields = getRepeaterSubFields(field);
                          const parsed = parseRepeaterValue(answer);
                          const nonEmpty = parsed
                            ? parsed.filter((r) => !isRepeaterRowEmpty(r))
                            : [];
                          if (nonEmpty.length === 0) {
                            return (
                              <p className="text-sm text-on-surface whitespace-pre-wrap break-words">
                                {answer && !parsed ? (
                                  answer
                                ) : (
                                  <span className="italic text-xs text-on-surface-variant/70">
                                    {t.has("emptyAnswerLabel") ? t("emptyAnswerLabel") : "Kosong"}
                                  </span>
                                )}
                              </p>
                            );
                          }
                          return (
                            <div className="overflow-x-auto rounded-xl border border-outline-variant/30 bg-surface">
                              <table className="w-full text-xs text-left border-collapse">
                                <thead>
                                  <tr className="bg-surface-variant/30 border-b border-outline-variant/30 text-on-surface-variant">
                                    <th className="px-2.5 py-2 font-bold w-8">#</th>
                                    {subFields.map((sf) => (
                                      <th key={sf.key} className="px-2.5 py-2 font-bold whitespace-nowrap">
                                        {sf.label}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-outline-variant/20">
                                  {nonEmpty.map((row, rowIdx) => (
                                    <tr key={rowIdx}>
                                      <td className="px-2.5 py-2 font-bold text-on-surface-variant">
                                        {rowIdx + 1}
                                      </td>
                                      {subFields.map((sf) => (
                                        <td key={sf.key} className="px-2.5 py-2 text-on-surface break-words">
                                          {row[sf.key]?.trim() || "-"}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          );
                        })()
                      ) : (
                        <p className="text-sm text-on-surface whitespace-pre-wrap break-words leading-relaxed">
                          {answer || (
                            <span className="italic text-xs text-on-surface-variant/70">
                              {t.has("emptyAnswerLabel") ? t("emptyAnswerLabel") : "Kosong"}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  );
                })}

                {legacyEntries.map(([legacyKey, legacyVal], legIdx) => (
                  <div
                    key={legacyKey}
                    className="p-3.5 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-1"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                      {t.has("legacyDataLabel") ? t("legacyDataLabel") : "Data Form Sebelumnya"}
                      {legacyEntries.length > 1 ? ` #${legIdx + 1}` : ""}
                    </p>
                    <p className="text-sm text-on-surface whitespace-pre-wrap break-words">
                      {legacyVal}
                    </p>
                  </div>
                ))}

                <p className="text-[11px] text-on-surface-variant leading-relaxed pt-1">
                  {t.has("readOnlyEditHint")
                    ? t("readOnlyEditHint")
                    : "Ada salah ketik pada data di atas? Hubungi panitia/admin agar dibantu perbarui."}
                </p>
              </div>

              {/* Footer */}
              <div className="p-4 sm:p-5 border-t border-outline-variant/20 bg-surface flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveDetailModal(null)}
                  className="w-full sm:w-auto px-4 py-2 rounded-xl border border-outline-variant text-xs font-bold text-on-surface hover:bg-surface-variant/30 transition-colors"
                >
                  {t.has("closeReasonBtn") ? t("closeReasonBtn") : "Tutup"}
                </button>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  {reapplyHref && (
                    <Link
                      href={reapplyHref}
                      onClick={() => setActiveDetailModal(null)}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 transition-colors"
                    >
                      <FiRefreshCw size={12} />
                      <span>{t.has("reapplyBtn") ? t("reapplyBtn") : "Daftar Ulang"}</span>
                    </Link>
                  )}
                  <Link
                    href={detailHref}
                    onClick={() => setActiveDetailModal(null)}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                  >
                    <span>
                      {t.has("openEventPageBtn")
                        ? t("openEventPageBtn")
                        : "Buka Halaman Acara"}
                    </span>
                    <FiArrowRight size={12} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
