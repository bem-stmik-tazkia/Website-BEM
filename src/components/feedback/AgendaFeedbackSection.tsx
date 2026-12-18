"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/routing";
import {
  FiCheckCircle,
  FiLock,
  FiLogIn,
  FiMessageSquare,
  FiStar,
} from "react-icons/fi";
import type { AgendaFeedbackAggregate, StudentFeedbackRecord } from "@/types/feedback";
import FeedbackModal from "./FeedbackModal";

export default function AgendaFeedbackSection({
  agendaId,
  agendaTitle,
  agendaType,
  isFeedbackOpen,
  returnPath,
}: {
  agendaId: string;
  agendaTitle: string;
  agendaType?: string;
  isFeedbackOpen: boolean;
  returnPath: string;
}) {
  const t = useTranslations("AgendaFeedback");

  const [loading, setLoading] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [loggedIn, setLoggedIn] = useState(false);
  const [canSubmit, setCanSubmit] = useState<boolean | null>(null);
  const [serverIsVolunteer, setServerIsVolunteer] = useState(false);
  const [stats, setStats] = useState<AgendaFeedbackAggregate>({
    totalCount: 0,
    averageRating: 0,
    ratingCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  });
  const [myFeedback, setMyFeedback] = useState<Pick<
    StudentFeedbackRecord,
    "id" | "rating" | "created_at"
  > | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    fetch(`/api/agenda-feedbacks?agendaId=${encodeURIComponent(agendaId)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json) return;
        setSchemaReady(json.schemaReady !== false);
        setLoggedIn(Boolean(json.loggedIn));
        setCanSubmit(typeof json.canSubmit === "boolean" ? json.canSubmit : null);
        setServerIsVolunteer(Boolean(json.isVolunteerAgenda));
        if (json.stats) setStats(json.stats);
        setMyFeedback(json.myFeedback || null);
      })
      .catch(() => {
        // ignore transient client fetch error
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [agendaId, reloadTick]);

  if (!schemaReady) return null;

  const isVolunteer = agendaType === "volunteer" || serverIsVolunteer;
  const loginNextHref = `/masuk?next=${encodeURIComponent(returnPath)}`;

  return (
    <div
      id="evaluasi-kegiatan"
      className="scroll-mt-24 p-5 sm:p-7 bg-surface rounded-2xl md:rounded-3xl border border-outline-variant/30 shadow-sm space-y-4"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-extrabold">
            <FiMessageSquare size={11} /> {t("sectionBadge")}
          </div>
          <h3 className="text-lg sm:text-xl font-extrabold text-on-surface tracking-tight">
            {t("sectionTitle")}
          </h3>
          <p className="text-xs sm:text-sm text-on-surface-variant max-w-2xl leading-relaxed">
            {t("sectionDesc")}
          </p>
        </div>

        {/* Public Rating Summary (No text/comments exposed publicly) */}
        <div className="flex items-center justify-between sm:justify-start gap-3.5 px-4 py-3 rounded-2xl bg-amber-50/70 border border-amber-200/80 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-400 text-white flex items-center justify-center shrink-0 shadow-2xs">
              <FiStar size={22} className="fill-white" />
            </div>
            <div>
              <div className="flex items-baseline gap-1">
                <span className="text-xl sm:text-2xl font-black text-on-surface leading-none">
                  {loading ? "—" : stats.totalCount > 0 ? stats.averageRating.toFixed(1) : "0.0"}
                </span>
                <span className="text-xs font-bold text-on-surface-variant">/ 5.0</span>
              </div>
              <p className="text-[11px] font-semibold text-amber-900/80 mt-0.5">
                {stats.totalCount > 0
                  ? t("ratingCountLabel", { count: stats.totalCount })
                  : t("ratingEmptyLabel")}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Action / Status Strip */}
      <div className="pt-3 border-t border-outline-variant/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {myFeedback ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full bg-emerald-50/75 border border-emerald-200 rounded-2xl p-3.5 sm:p-4">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                <FiCheckCircle size={15} />
              </div>
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-extrabold text-emerald-900">
                  {t("alreadySubmittedLabel", { rating: myFeedback.rating })}
                </p>
                <p className="text-[11px] text-emerald-800/80 leading-relaxed">
                  {t("recordedPrivateNote")}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-emerald-200/90 text-[11px] font-bold text-emerald-700 shrink-0 self-start sm:self-center shadow-2xs whitespace-nowrap">
              <FiLock size={12} className="shrink-0" />
              <span>{t("lockedOnceBadge")}</span>
            </span>
          </div>
        ) : !loggedIn ? (
          !isFeedbackOpen && !isVolunteer ? (
            <div className="flex items-center gap-2 text-xs text-on-surface-variant bg-surface-variant/20 border border-outline-variant/25 rounded-2xl px-4 py-3 w-full">
              <FiLock size={14} className="shrink-0 text-on-surface-variant" />
              <span>{t("windowClosedNotice")}</span>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full bg-primary/5 border border-primary/20 rounded-2xl p-3.5 sm:p-4">
              <p className="text-xs font-medium text-on-surface">
                {isVolunteer ? t("volunteerLoginPrompt") : t("loginRequiredPrompt")}
              </p>
              <Link
                href={loginNextHref}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 shrink-0"
              >
                <FiLogIn size={13} /> {t("loginBtn")}
              </Link>
            </div>
          )
        ) : loading && canSubmit === null ? (
          <div className="flex items-center gap-2 text-xs text-on-surface-variant bg-surface-variant/15 border border-outline-variant/20 rounded-2xl px-4 py-3 w-full animate-pulse">
            <span>{t("sectionTitle")}...</span>
          </div>
        ) : canSubmit === false || (!isVolunteer && !isFeedbackOpen && canSubmit === null) ? (
          <div className="flex items-center gap-2 text-xs text-on-surface-variant bg-surface-variant/20 border border-outline-variant/25 rounded-2xl px-4 py-3 w-full">
            <FiLock size={14} className="shrink-0 text-on-surface-variant" />
            <span>
              {isVolunteer ? t("volunteerParticipantsOnlyNotice") : t("windowClosedNotice")}
            </span>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full bg-primary/5 border border-primary/20 rounded-2xl p-3.5 sm:p-4">
            <p className="text-xs font-medium text-on-surface">{t("readyToSubmitPrompt")}</p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 shadow-xs shrink-0 cursor-pointer"
            >
              <FiStar size={14} /> {t("giveFeedbackBtn")}
            </button>
          </div>
        )}
      </div>

      {!myFeedback && (
        <FeedbackModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          activityTitle={agendaTitle}
          target={{
            agendaId,
            source: "agenda",
          }}
          onSubmitted={(saved) => {
            setMyFeedback(saved);
            setModalOpen(false);
            setReloadTick((prev) => prev + 1);
          }}
        />
      )}
    </div>
  );
}
