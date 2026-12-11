"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, getServiceRoleClient } from "@/lib/auth";
import {
  computeFeedbackAggregateStats,
  formatFeedbackDisplayName,
  isAgendaFeedbackWindowOpen,
  isMissingFeedbackSchemaError,
  mapRawFeedbackToAdminEntry,
} from "@/lib/feedback-utils";
import { getAdminEventStatusLabel } from "@/lib/registration-validation";
import type { AgendaKegiatan } from "@/types/agenda";
import type { AdminFeedbackEntry, AgendaFeedbackAggregate } from "@/types/feedback";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AdminAgendaFeedbackDetail {
  schemaReady: boolean;
  agenda: {
    id: string;
    title: string;
    type: string;
    date: string | null;
    end_date?: string | null;
    time_range?: string | null;
    deadline?: string | null;
    category: string | null;
    is_published?: boolean;
    is_feedback_open?: boolean;
  } | null;
  stats: AgendaFeedbackAggregate;
  feedbacks: AdminFeedbackEntry[];
}

export async function getAdminAgendaFeedbackDetail(
  agendaId: string
): Promise<AdminAgendaFeedbackDetail> {
  await requireAdmin();
  if (!UUID_REGEX.test(agendaId)) {
    return {
      schemaReady: true,
      agenda: null,
      stats: computeFeedbackAggregateStats([]),
      feedbacks: [],
    };
  }

  const service = getServiceRoleClient();
  const [agendaRes, fbRes] = await Promise.all([
    service
      .from("agendas")
      .select("id, title, type, date, end_date, time_range, deadline, category, is_published")
      .eq("id", agendaId)
      .maybeSingle(),
    service
      .from("agenda_feedbacks")
      .select(
        "id, agenda_id, template_id, certificate_id, application_id, rating, comment, suggestion, is_anonymous, reviewer_name, role_label, source, created_at, updated_at"
      )
      .eq("agenda_id", agendaId)
      .order("created_at", { ascending: false }),
  ]);

  if (isMissingFeedbackSchemaError(fbRes.error)) {
    return {
      schemaReady: false,
      agenda: (agendaRes.data as AdminAgendaFeedbackDetail["agenda"]) || null,
      stats: computeFeedbackAggregateStats([]),
      feedbacks: [],
    };
  }

  const rows = (fbRes.data || []) as Parameters<typeof mapRawFeedbackToAdminEntry>[0][];
  const feedbacks = rows.map(mapRawFeedbackToAdminEntry);
  const rawAgenda = agendaRes.data as
    | (NonNullable<AdminAgendaFeedbackDetail["agenda"]> & { is_published?: boolean })
    | null;

  return {
    schemaReady: true,
    agenda: rawAgenda
      ? {
          ...rawAgenda,
          is_feedback_open: isAgendaFeedbackWindowOpen(rawAgenda as AgendaKegiatan),
        }
      : null,
    stats: computeFeedbackAggregateStats(feedbacks),
    feedbacks,
  };
}

export async function deleteAdminFeedbackEntry(
  feedbackId: string,
  options?: { agendaId?: string | null; templateId?: string | null }
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(feedbackId)) {
      return { ok: false, error: "ID feedback tidak valid." };
    }
    const service = getServiceRoleClient();
    const { error } = await service
      .from("agenda_feedbacks")
      .delete()
      .eq("id", feedbackId);
    if (error) {
      return { ok: false, error: error.message };
    }

    if (options?.agendaId) {
      revalidatePath(`/admin/kegiatan/${options.agendaId}/feedback`);
    }
    if (options?.templateId) {
      revalidatePath(`/admin/sertifikat/${options.templateId}`);
    }
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Gagal menghapus feedback.",
    };
  }
}

export interface AdminFeedbackBellNotif {
  id: string;
  type: "feedback";
  title: string;
  author: string;
  created_at: string;
  href: string;
  feedbackRating: number;
  feedbackSource: "agenda" | "registration" | "certificate";
  feedbackText: string;
  agendaTitle: string;
}

/**
 * Mengambil masukan/evaluasi mahasiswa terbaru untuk lonceng notifikasi Admin Topbar.
 * Identitas pengirim tetap mematuhi status is_anonymous (dikosongkan agar Bell menampilkan "Anonim").
 */
export async function fetchRecentFeedbacksForBell(
  sinceIso?: string
): Promise<AdminFeedbackBellNotif[]> {
  try {
    await requireAdmin();
    const service = getServiceRoleClient();
    const cutoff =
      sinceIso || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: rows, error } = await service
      .from("agenda_feedbacks")
      .select(
        "id, agenda_id, template_id, rating, comment, is_anonymous, reviewer_name, source, created_at"
      )
      .gt("created_at", cutoff)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      if (!isMissingFeedbackSchemaError(error)) {
        console.warn("[feedback-actions:fetchRecentFeedbacksForBell] Query error:", error.message);
      }
      return [];
    }

    if (!rows || rows.length === 0) return [];

    const agendaIds = Array.from(
      new Set(rows.map((r) => r.agenda_id).filter((id): id is string => Boolean(id)))
    );
    const templateIds = Array.from(
      new Set(rows.map((r) => r.template_id).filter((id): id is string => Boolean(id)))
    );

    const [agendasRes, templatesRes] = await Promise.all([
      agendaIds.length > 0
        ? service
            .from("agendas")
            .select("id, title, type, date, end_date, time_range, deadline")
            .in("id", agendaIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      templateIds.length > 0
        ? service
            .from("certificate_templates")
            .select("id, title")
            .in("id", templateIds)
        : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
    ]);

    const agendaMap = new Map(
      ((agendasRes.data || []) as Array<{
        id: string;
        title: string;
        type: string;
        date?: string | null;
        end_date?: string | null;
        time_range?: string | null;
        deadline?: string | null;
      }>).map((ag) => [ag.id, ag])
    );
    const templateMap = new Map(
      ((templatesRes.data || []) as Array<{ id: string; title: string }>).map((tpl) => [
        tpl.id,
        tpl.title,
      ])
    );

    return rows.map((row) => {
      const agenda = row.agenda_id ? agendaMap.get(row.agenda_id) : undefined;
      const tplTitle = row.template_id ? templateMap.get(row.template_id) : undefined;
      const activityTitle = agenda?.title || tplTitle || "Kegiatan BEM";

      let isInDokumentasi = false;
      if (agenda) {
        const statusLabel = getAdminEventStatusLabel(agenda);
        isInDokumentasi =
          agenda.type === "dokumentasi" ||
          ((agenda.type === "event" || agenda.type === "lomba") &&
            (statusLabel === "Selesai" || statusLabel === "Live"));
      }

      const href = row.agenda_id
        ? `/admin/kegiatan/${row.agenda_id}/feedback${isInDokumentasi ? "?from=dokumentasi" : ""}`
        : row.template_id
          ? `/admin/sertifikat/${row.template_id}?tab=feedback`
          : "/admin/kegiatan";

      const rating = Math.max(1, Math.min(5, Math.round(Number(row.rating) || 5)));
      const source: "agenda" | "registration" | "certificate" =
        row.source === "certificate" || row.source === "registration" ? row.source : "agenda";

      return {
        id: `fb-${row.id}`,
        type: "feedback" as const,
        title: `${rating}★ — ${activityTitle}`,
        author: row.is_anonymous
          ? ""
          : formatFeedbackDisplayName({ is_anonymous: false, reviewer_name: row.reviewer_name }),
        created_at: row.created_at,
        href,
        feedbackRating: rating,
        feedbackSource: source,
        feedbackText: row.comment || "",
        agendaTitle: activityTitle,
      };
    });
  } catch (err) {
    console.warn("[feedback-actions:fetchRecentFeedbacksForBell] Error:", err);
    return [];
  }
}
