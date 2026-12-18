import type { CertificateRecord } from "@/types/certificate";
import type {
  AdminFeedbackEntry,
  AgendaFeedbackAggregate,
  StudentFeedbackRecord,
} from "@/types/feedback";
import {
  classifyWibEventStatus,
  isDeadlinePassedJakarta,
} from "./registration-validation";

export function isMissingFeedbackSchemaError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    msg.includes("agenda_feedbacks") ||
    msg.includes("require_feedback") ||
    msg.includes("get_agenda_feedback_summary")
  );
}

/**
 * Strips ASCII control characters while preserving printable newlines/tabs in feedback text.
 */
export function sanitizeFeedbackText(raw: unknown, maxLen = 1000): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, maxLen);
}

export function validateFeedbackSubmission(input: {
  rating: unknown;
  comment: unknown;
  suggestion?: unknown;
}):
  | {
      ok: true;
      rating: number;
      comment: string;
      suggestion: string | null;
    }
  | {
      ok: false;
      error: string;
    } {
  const numRating = Number(input.rating);
  if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
    return { ok: false, error: "Silakan pilih penilaian bintang antara 1 sampai 5." };
  }

  const countDistinctMeaningfulChars = (value: string): number => {
    const stripped = value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
    return new Set(stripped).size;
  };

  const cleanComment = sanitizeFeedbackText(input.comment, 1000);
  if (cleanComment.length < 5 || countDistinctMeaningfulChars(cleanComment) < 3) {
    return {
      ok: false,
      error:
        "Pendapat atau kesan minimal berisi 5 karakter bermakna (bukan huruf berulang/acak).",
    };
  }

  const cleanSuggestion = sanitizeFeedbackText(input.suggestion, 1000);
  if (
    cleanSuggestion.length > 0 &&
    (cleanSuggestion.length < 4 || countDistinctMeaningfulChars(cleanSuggestion) < 3)
  ) {
    return {
      ok: false,
      error:
        "Jika diisi, kritik atau saran minimal berisi 4 karakter bermakna (atau kosongkan saja).",
    };
  }

  return {
    ok: true,
    rating: numRating,
    comment: cleanComment,
    suggestion: cleanSuggestion || null,
  };
}

/**
 * Public feedback form opens once a published event/lomba has started (live) or ended (past),
 * for documentation pages, or for volunteer programs once their date/deadline has passed.
 */
export function isAgendaFeedbackWindowOpen(
  agenda: {
    type?: string | null;
    date?: string | null;
    end_date?: string | null;
    time_range?: string | null;
    deadline?: string | null;
    is_published?: boolean | null;
  },
  now: Date = new Date()
): boolean {
  if (!agenda.is_published) return false;
  if (agenda.type === "dokumentasi") return true;

  if (agenda.type === "volunteer") {
    if (agenda.date) {
      const phase = classifyWibEventStatus(agenda, now);
      if (phase === "live" || phase === "past") return true;
    }
    if (agenda.deadline && isDeadlinePassedJakarta(agenda.deadline, now)) {
      return true;
    }
    return false;
  }

  const phase = classifyWibEventStatus(agenda, now);
  return phase === "live" || phase === "past";
}

/**
 * Volunteer feedback is restricted exclusively to accepted participants or
 * issued-certificate holders, while events, competitions (lomba), and
 * documentation remain open to any logged-in student once the window opens.
 */
export function canSubmitAgendaFeedback({
  agendaType,
  windowOpen,
  isAcceptedParticipant = false,
  hasEligibleCertificate = false,
}: {
  agendaType?: string | null;
  windowOpen: boolean;
  isAcceptedParticipant?: boolean;
  hasEligibleCertificate?: boolean;
}): boolean {
  if (agendaType === "volunteer") {
    return isAcceptedParticipant || hasEligibleCertificate;
  }
  return windowOpen || isAcceptedParticipant || hasEligibleCertificate;
}

export function isCertificateFeedbackRequired(
  cert: Pick<CertificateRecord, "render_snapshot">,
  liveRequireFeedback?: boolean | null
): boolean {
  if (typeof liveRequireFeedback === "boolean") return liveRequireFeedback;
  if (typeof cert.render_snapshot?.require_feedback === "boolean") {
    return cert.render_snapshot.require_feedback;
  }
  return true;
}

export function findMatchingStudentFeedback(
  feedbacks: Pick<
    StudentFeedbackRecord,
    "id" | "agenda_id" | "certificate_id" | "template_id" | "application_id" | "rating" | "comment" | "suggestion" | "is_anonymous" | "source" | "created_at" | "updated_at" | "user_id" | "role_label"
  >[],
  target: {
    agendaId?: string | null;
    certificateId?: string | null;
    templateId?: string | null;
  }
): StudentFeedbackRecord | null {
  if (!Array.isArray(feedbacks) || feedbacks.length === 0) return null;

  if (target.certificateId) {
    const byCert = feedbacks.find((f) => f.certificate_id === target.certificateId);
    if (byCert) return byCert;
  }
  if (target.agendaId) {
    const byAgenda = feedbacks.find((f) => f.agenda_id === target.agendaId);
    if (byAgenda) return byAgenda;
  }
  if (target.templateId && !target.agendaId) {
    const byTpl = feedbacks.find((f) => f.template_id === target.templateId);
    if (byTpl) return byTpl;
  }
  return null;
}

export function isCertificateFeedbackUnlocked({
  cert,
  feedbacks,
  liveRequireFeedback,
  feedbackSchemaReady = true,
}: {
  cert: Pick<
    CertificateRecord,
    "id" | "agenda_id" | "template_id" | "status" | "render_snapshot"
  >;
  feedbacks: StudentFeedbackRecord[];
  liveRequireFeedback?: boolean | null;
  feedbackSchemaReady?: boolean;
}): boolean {
  if (cert.status === "revoked") return false;
  if (!feedbackSchemaReady) return true;
  if (!isCertificateFeedbackRequired(cert, liveRequireFeedback)) return true;

  const existing = findMatchingStudentFeedback(feedbacks, {
    certificateId: cert.id,
    agendaId: cert.agenda_id,
    templateId: cert.template_id,
  });
  return Boolean(existing);
}

export function computeFeedbackAggregateStats(
  rows: Array<{ rating: number }>
): AgendaFeedbackAggregate {
  const counts: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let total = 0;

  for (const row of rows) {
    const r = Math.round(Number(row.rating));
    if (r >= 1 && r <= 5) {
      counts[r as 1 | 2 | 3 | 4 | 5] += 1;
      sum += r;
      total += 1;
    }
  }

  return {
    totalCount: total,
    averageRating: total > 0 ? Number((sum / total).toFixed(2)) : 0,
    ratingCounts: counts,
  };
}

export function formatFeedbackDisplayName(row: {
  is_anonymous?: boolean | null;
  reviewer_name?: string | null;
}): string {
  if (row.is_anonymous) return "Anonim";
  const clean = sanitizeFeedbackText(row.reviewer_name, 120);
  return clean || "Mahasiswa";
}

export function mapRawFeedbackToAdminEntry(raw: {
  id: string;
  agenda_id?: string | null;
  template_id?: string | null;
  certificate_id?: string | null;
  application_id?: string | null;
  rating: number;
  comment: string;
  suggestion?: string | null;
  is_anonymous?: boolean | null;
  reviewer_name?: string | null;
  role_label?: string | null;
  source?: string | null;
  created_at: string;
  updated_at?: string | null;
}): AdminFeedbackEntry {
  const isAnon = Boolean(raw.is_anonymous);
  return {
    id: raw.id,
    agenda_id: raw.agenda_id || null,
    template_id: raw.template_id || null,
    certificate_id: raw.certificate_id || null,
    application_id: raw.application_id || null,
    rating: Math.max(1, Math.min(5, Math.round(Number(raw.rating) || 5))),
    comment: raw.comment,
    suggestion: raw.suggestion || null,
    is_anonymous: isAnon,
    display_name: formatFeedbackDisplayName({
      is_anonymous: isAnon,
      reviewer_name: raw.reviewer_name,
    }),
    role_label: raw.role_label || null,
    source:
      raw.source === "certificate" || raw.source === "registration"
        ? raw.source
        : "agenda",
    created_at: raw.created_at,
    updated_at: raw.updated_at || raw.created_at,
  };
}
