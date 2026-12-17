import "server-only";
import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { attachDigitalSeals } from "@/lib/certificate-seal";
import type { ApplicationStatus, DynamicFormField } from "@/types/agenda";
import type { CertificateRecord } from "@/types/certificate";
import type { StudentFeedbackRecord } from "@/types/feedback";
import { isMissingFeedbackSchemaError } from "@/lib/feedback-utils";
import { isAnswerableFormField } from "@/lib/registration-validation";
import { isSlotRuleFieldId } from "@/lib/slot-quota";

export interface StudentRegistrationRecord {
  id: string;
  agenda_id: string;
  item_id: string | null;
  item_name: string | null;
  status: ApplicationStatus;
  rejection_reason?: string | null;
  reviewed_at?: string | null;
  applicant_email: string | null;
  created_at: string;
  responses?: Record<string, string>;
  fields?: DynamicFormField[];
  agenda: {
    id: string;
    slug: string | null;
    title: string;
    type: "event" | "lomba" | "volunteer" | "dokumentasi";
    date: string | null;
    end_date: string | null;
    time_range: string | null;
    location: string | null;
    image_url: string | null;
    category: string | null;
    deadline: string | null;
  } | null;
}

export interface StudentArticleSummary {
  id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at?: string | null;
}

export interface StudentDashboardUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: string;
}

export async function getStudentDashboardData(): Promise<{
  user: StudentDashboardUser | null;
  registrations: StudentRegistrationRecord[];
  articles: StudentArticleSummary[];
  certificates: CertificateRecord[];
  feedbacks: StudentFeedbackRecord[];
  feedbackSchemaReady: boolean;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      user: null,
      registrations: [],
      articles: [],
      certificates: [],
      feedbacks: [],
      feedbackSchemaReady: true,
    };
  }

  let profileRole = "mahasiswa";
  let profileFullName =
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    user.email?.split("@")[0] ||
    "Mahasiswa";
  let profileAvatar: string | null =
    (user.user_metadata?.avatar_url as string | undefined) ||
    (user.user_metadata?.picture as string | undefined) ||
    null;

  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, avatar_url, role")
      .eq("id", user.id)
      .maybeSingle();
    if (profile) {
      if (profile.full_name) profileFullName = profile.full_name;
      if (profile.avatar_url) profileAvatar = profile.avatar_url;
      if (profile.role) profileRole = profile.role;
    }
  } catch {
    // Gunakan fallback metadata auth
  }

  let registrations: StudentRegistrationRecord[] = [];
  let articles: StudentArticleSummary[] = [];
  let certificates: CertificateRecord[] = [];
  let feedbacks: StudentFeedbackRecord[] = [];
  let feedbackSchemaReady = true;

  try {
    const service = getServiceRoleClient();

    // Auto-tautkan sertifikat yang memang disiapkan untuk email akun terverifikasi mahasiswa (tanpa daftar acara)
    const verifiedUserEmail =
      user.email &&
      (Boolean(user.email_confirmed_at) ||
        Boolean(user.user_metadata?.email_verified))
        ? user.email.trim().toLowerCase()
        : null;
    if (verifiedUserEmail) {
      const { error: claimErr } = await service
        .from("certificates")
        .update({ user_id: user.id })
        .is("user_id", null)
        .ilike("recipient_email", verifiedUserEmail);
      if (claimErr) {
        const msg = (claimErr.message || "").toLowerCase();
        if (
          claimErr.code !== "42703" &&
          claimErr.code !== "PGRST204" &&
          !msg.includes("recipient_email")
        ) {
          console.warn("[student-dashboard] Pending email claim warning:", claimErr.message);
        }
      }
    }

    const [appsRes, articlesRes, certsRes, feedbacksRes] = await Promise.all([
      service
        .from("volunteer_applications")
        .select(
          "id, agenda_id, item_id, item_name, status, rejection_reason, reviewed_at, applicant_email, created_at, responses"
        )
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("my_articles")
        .select("id, title, status, created_at, updated_at")
        .order("created_at", { ascending: false }),
      service
        .from("certificates")
        .select("*")
        .eq("user_id", user.id)
        .in("status", ["issued", "revoked"])
        .order("issued_at", { ascending: false }),
      service
        .from("agenda_feedbacks")
        .select(
          "id, agenda_id, template_id, certificate_id, application_id, user_id, rating, comment, suggestion, is_anonymous, role_label, source, created_at, updated_at"
        )
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
    ]);

    if (!articlesRes.error && Array.isArray(articlesRes.data)) {
      articles = articlesRes.data as StudentArticleSummary[];
    }

    if (feedbacksRes.error) {
      if (isMissingFeedbackSchemaError(feedbacksRes.error)) {
        feedbackSchemaReady = false;
      }
    } else if (Array.isArray(feedbacksRes.data)) {
      feedbacks = feedbacksRes.data as StudentFeedbackRecord[];
    }

    if (!certsRes.error && Array.isArray(certsRes.data)) {
      let rawCerts = certsRes.data as CertificateRecord[];
      const tplIds = Array.from(
        new Set(rawCerts.map((c) => c.template_id).filter(Boolean))
      ) as string[];
      if (tplIds.length > 0 && feedbackSchemaReady) {
        const { data: tplFlags, error: tplFlagsErr } = await service
          .from("certificate_templates")
          .select("id, require_feedback")
          .in("id", tplIds);
        if (tplFlagsErr && isMissingFeedbackSchemaError(tplFlagsErr)) {
          feedbackSchemaReady = false;
        } else if (Array.isArray(tplFlags)) {
          const flagMap = new Map<string, boolean>(
            (tplFlags as Array<{ id: string; require_feedback?: boolean }>).map((t) => [
              t.id,
              typeof t.require_feedback === "boolean" ? t.require_feedback : true,
            ])
          );
          rawCerts = rawCerts.map((c) => ({
            ...c,
            render_snapshot: {
              ...(c.render_snapshot || {}),
              require_feedback:
                c.template_id && flagMap.has(c.template_id)
                  ? flagMap.get(c.template_id)
                  : c.render_snapshot?.require_feedback,
            },
          }));
        }
      }
      certificates = attachDigitalSeals(rawCerts);
    }

    if (!appsRes.error && Array.isArray(appsRes.data) && appsRes.data.length > 0) {
      const agendaIds = Array.from(
        new Set(appsRes.data.map((r: any) => r.agenda_id).filter(Boolean))
      );
      const itemIds = Array.from(
        new Set(appsRes.data.map((r: any) => r.item_id).filter(Boolean))
      );

      let agendaMap = new Map<
        string,
        NonNullable<StudentRegistrationRecord["agenda"]> & { form_schema?: DynamicFormField[] | null }
      >();
      let itemExtraMap = new Map<string, DynamicFormField[]>();

      const [agendasRes, itemsRes] = await Promise.all([
        agendaIds.length > 0
          ? service
              .from("agendas")
              .select(
                "id, slug, title, type, date, end_date, time_range, location, image_url, category, deadline, form_schema"
              )
              .in("id", agendaIds)
          : Promise.resolve({ data: null }),
        itemIds.length > 0
          ? service
              .from("agenda_items")
              .select("id, extra_fields")
              .in("id", itemIds)
          : Promise.resolve({ data: null }),
      ]);

      if (Array.isArray(agendasRes.data)) {
        agendaMap = new Map(agendasRes.data.map((ag: any) => [ag.id, ag]));
      }
      if (Array.isArray(itemsRes.data)) {
        itemExtraMap = new Map(
          itemsRes.data.map((it: any) => [
            it.id,
            Array.isArray(it.extra_fields) ? (it.extra_fields as DynamicFormField[]) : [],
          ])
        );
      }

      registrations = appsRes.data.map((row: any) => {
        const rawAgenda = agendaMap.get(row.agenda_id) || null;
        const commonFields = Array.isArray(rawAgenda?.form_schema)
          ? rawAgenda.form_schema.filter(
              (f) => isAnswerableFormField(f) && !isSlotRuleFieldId(f.id)
            )
          : [];
        const itemExtras = row.item_id
          ? (itemExtraMap.get(row.item_id) || []).filter(
              (ef) => isAnswerableFormField(ef) && !isSlotRuleFieldId(ef.id)
            )
          : [];

        const cleanResponses: Record<string, string> = {};
        if (row.responses && typeof row.responses === "object") {
          for (const [k, v] of Object.entries(row.responses as Record<string, unknown>)) {
            if (typeof v === "string") {
              cleanResponses[k] = v;
            } else if (v !== null && v !== undefined) {
              cleanResponses[k] = String(v);
            }
          }
        }

        const agendaSummary: StudentRegistrationRecord["agenda"] = rawAgenda
          ? {
              id: rawAgenda.id,
              slug: rawAgenda.slug,
              title: rawAgenda.title,
              type: rawAgenda.type,
              date: rawAgenda.date,
              end_date: rawAgenda.end_date,
              time_range: rawAgenda.time_range,
              location: rawAgenda.location,
              image_url: rawAgenda.image_url,
              category: rawAgenda.category,
              deadline: rawAgenda.deadline,
            }
          : null;

        return {
          id: row.id,
          agenda_id: row.agenda_id,
          item_id: row.item_id || null,
          item_name: row.item_name || null,
          status:
            row.status === "rejected"
              ? "rejected"
              : row.status === "pending"
                ? "pending"
                : "accepted",
          rejection_reason: row.rejection_reason || null,
          reviewed_at: row.reviewed_at || null,
          applicant_email: row.applicant_email || null,
          created_at: row.created_at,
          responses: cleanResponses,
          fields: [...commonFields, ...itemExtras],
          agenda: agendaSummary,
        };
      });
    }
  } catch (err) {
    console.warn("[student-dashboard] Error loading dashboard data:", err);
  }

  return {
    user: {
      id: user.id,
      email: user.email || "",
      fullName: profileFullName,
      avatarUrl: profileAvatar,
      role: profileRole,
    },
    registrations,
    articles,
    certificates,
    feedbacks,
    feedbackSchemaReady,
  };
}
