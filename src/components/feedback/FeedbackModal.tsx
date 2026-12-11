"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { FiCheckCircle, FiLock, FiMessageSquare, FiStar, FiX } from "react-icons/fi";
import type { FeedbackSource, StudentFeedbackRecord } from "@/types/feedback";
import { validateFeedbackSubmission } from "@/lib/feedback-utils";
import { useToast } from "@/components/ui/Toast";

export interface FeedbackTargetContext {
  agendaId?: string | null;
  templateId?: string | null;
  certificateId?: string | null;
  applicationId?: string | null;
  source: FeedbackSource;
  roleLabel?: string | null;
}

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  activityTitle: string;
  target: FeedbackTargetContext;
  existingFeedback?: StudentFeedbackRecord | null;
  isCertificateGate?: boolean;
  onSubmitted: (feedback: StudentFeedbackRecord) => void;
}

export default function FeedbackModal(props: FeedbackModalProps) {
  if (!props.isOpen) return null;
  return (
    <FeedbackModalBody
      key={`${props.target.certificateId || props.target.applicationId || props.target.agendaId || "fb"}-${props.existingFeedback?.id || "new"}`}
      {...props}
    />
  );
}

function FeedbackModalBody({
  onClose,
  activityTitle,
  target,
  existingFeedback = null,
  isCertificateGate = false,
  onSubmitted,
}: FeedbackModalProps) {
  const t = useTranslations("AgendaFeedback");
  const { success, error: showError } = useToast();

  const [rating, setRating] = useState<number>(existingFeedback?.rating || 5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [comment, setComment] = useState<string>(existingFeedback?.comment || "");
  const [suggestion, setSuggestion] = useState<string>(existingFeedback?.suggestion || "");
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    existingFeedback?.is_anonymous || false
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateFeedbackSubmission({ rating, comment, suggestion });
    if (!check.ok) {
      showError(check.error);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/agenda-feedbacks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agendaId: target.agendaId || null,
          templateId: target.templateId || null,
          certificateId: target.certificateId || null,
          applicationId: target.applicationId || null,
          source: target.source,
          roleLabel: target.roleLabel || null,
          rating: check.rating,
          comment: check.comment,
          suggestion: check.suggestion,
          isAnonymous,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.feedback) {
        showError(json?.error || t("submitFailed"));
        return;
      }

      success(isCertificateGate ? t("submitSuccessCert") : t("submitSuccess"));
      onSubmitted(json.feedback as StudentFeedbackRecord);
    } catch {
      showError(t("submitFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  const displayStar = hoverRating || rating;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="bg-surface w-full max-w-lg rounded-2xl sm:rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-outline-variant/25 bg-surface-variant/15 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                isCertificateGate
                  ? "bg-amber-100 text-amber-800"
                  : "bg-primary/10 text-primary"
              }`}
            >
              {isCertificateGate ? <FiLock size={11} /> : <FiMessageSquare size={11} />}
              {isCertificateGate ? t("certGateBadge") : t("modalBadge")}
            </span>
            <h3 className="text-base sm:text-lg font-extrabold text-on-surface mt-1.5 line-clamp-2">
              {activityTitle}
            </h3>
            <p className="text-xs text-on-surface-variant mt-0.5 leading-relaxed">
              {isCertificateGate ? t("certGateDesc") : t("modalDesc")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-surface-variant/50 text-on-surface-variant shrink-0 cursor-pointer"
            aria-label="Tutup"
          >
            <FiX size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Star Rating */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-on-surface block">
              {t("ratingLabel")} <span className="text-rose-500">*</span>
            </label>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= displayStar;
                return (
                  <button
                    key={star}
                    type="button"
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => setRating(star)}
                    className={`p-2 rounded-xl border transition-all cursor-pointer ${
                      filled
                        ? "bg-amber-50 border-amber-300 text-amber-500 scale-105"
                        : "bg-background border-outline-variant/40 text-on-surface-variant/40 hover:text-amber-400"
                    }`}
                    aria-label={`${star} bintang`}
                  >
                    <FiStar size={20} className={filled ? "fill-amber-400" : ""} />
                  </button>
                );
              })}
              <span className="ml-2 text-xs font-extrabold text-amber-700">
                {displayStar}/5
              </span>
            </div>
          </div>

          {/* Pendapat / Kesan */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-on-surface block">
              {t("commentLabel")} <span className="text-rose-500">*</span>
            </label>
            <textarea
              rows={3}
              required
              minLength={5}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={t("commentPlaceholder")}
              className="w-full bg-background border border-outline-variant/50 rounded-xl p-3 text-xs sm:text-sm outline-none focus:border-primary resize-none"
            />
          </div>

          {/* Kritik & Saran */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-on-surface block">
              {t("suggestionLabel")}
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={suggestion}
              onChange={(e) => setSuggestion(e.target.value)}
              placeholder={t("suggestionPlaceholder")}
              className="w-full bg-background border border-outline-variant/50 rounded-xl p-3 text-xs sm:text-sm outline-none focus:border-primary resize-none"
            />
          </div>

          {/* Anonymous Privacy Checkbox */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-variant/20 border border-outline-variant/25 text-xs text-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={isAnonymous}
              onChange={(e) => setIsAnonymous(e.target.checked)}
              className="mt-0.5 rounded"
            />
            <div>
              <span className="font-bold block">{t("anonymousLabel")}</span>
              <span className="text-[11px] text-on-surface-variant">{t("privacyNote")}</span>
            </div>
          </label>

          <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 bg-amber-50/80 border border-amber-200/70 rounded-xl px-3 py-2 w-full">
            <FiLock size={12} className="shrink-0 text-amber-600" />
            <span>{t("onceOnlyNote")}</span>
          </p>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              {t("cancelBtn")}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 shadow-sm disabled:opacity-60 cursor-pointer"
            >
              <FiCheckCircle size={14} />
              <span>
                {submitting
                  ? t("submittingBtn")
                  : isCertificateGate
                    ? t("submitAndOpenCertBtn")
                    : t("submitBtn")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
