"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireAdmin, getServiceRoleClient } from "@/lib/auth";
import { attachDigitalSeals } from "@/lib/certificate-seal";
import { cleanupUnreferencedPublicImages } from "@/lib/storage-cleanup";
import { toPublicStorageProxyUrl } from "@/lib/storage-paths";
import type { AgendaKegiatan, VolunteerApplication } from "@/types/agenda";
import type {
  CertificateDesignPreset,
  CertificateLayoutConfig,
  CertificateRecord,
  CertificateRegisteredAccountOption,
  CertificateSigner,
  CertificateStatus,
  CertificateTemplate,
} from "@/types/certificate";
import type { AdminFeedbackEntry, AgendaFeedbackAggregate } from "@/types/feedback";
import {
  computeFeedbackAggregateStats,
  isMissingFeedbackSchemaError,
  mapRawFeedbackToAdminEntry,
} from "@/lib/feedback-utils";
import {
  buildTemplateSnapshot,
  CERTIFICATE_TEAM_HEADER_PREFIX_RE,
  clampCertificateLayoutConfig,
  computeCertificateAccountStats,
  DEFAULT_CERTIFICATE_SIGNERS,
  extractApplicantDetailForCertificate,
  extractOwnCertificateStoragePath,
  extractSequenceFromCertificateNumber,
  formatCertificateNumber,
  formatCertificateTeamName,
  formatIndonesianLongDate,
  formatRecipientInlineSummary,
  generateCertificateCode,
  normalizeCertificateRecipientEmail,
  sanitizeCertificateAssetUrl,
  sanitizeCertificateMultilineText,
  sanitizeCertificateText,
  sanitizeSignerMode,
  splitRecipientTeamLines,
  type ExtractedTeamMember,
} from "@/lib/certificate-utils";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_PRESETS = new Set<CertificateDesignPreset>([
  "classic-navy",
  "emerald-gold",
  "modern-royal",
  "custom-bg",
]);
const MAX_BATCH_RECIPIENTS = 500;

function isMissingCertificatesTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || "").toLowerCase();
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    msg.includes("certificate_templates") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

function isMissingRecipientEmailColumnError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = (err.message || "").toLowerCase();
  return (
    (code === "42703" || code === "PGRST204" || msg.includes("column")) &&
    msg.includes("recipient_email")
  );
}

async function lookupProfilesByEmails(
  service: ReturnType<typeof getServiceRoleClient>,
  emails: string[]
): Promise<Map<string, { id: string; email: string; full_name: string | null }>> {
  const result = new Map<string, { id: string; email: string; full_name: string | null }>();
  const cleanEmails = Array.from(
    new Set(
      emails
        .map((e) => normalizeCertificateRecipientEmail(e))
        .filter((r): r is { ok: true; email: string } => r.ok && Boolean(r.email))
        .map((r) => r.email)
    )
  );
  if (cleanEmails.length === 0) return result;

  for (let i = 0; i < cleanEmails.length; i += 35) {
    const chunk = cleanEmails.slice(i, i + 35);
    const orFilter = chunk.map((em) => `email.ilike.${em}`).join(",");
    const { data } = await service
      .from("profiles")
      .select("id, email, full_name")
      .or(orFilter);
    for (const p of (data || []) as Array<{
      id: string;
      email?: string | null;
      full_name?: string | null;
    }>) {
      const norm = normalizeCertificateRecipientEmail(p.email);
      if (norm.ok && norm.email && p.id) {
        result.set(norm.email, {
          id: p.id,
          email: norm.email,
          full_name: p.full_name || null,
        });
      }
    }
  }
  return result;
}

async function hydrateCertificateLinkedAccounts(
  service: ReturnType<typeof getServiceRoleClient>,
  certs: CertificateRecord[]
): Promise<CertificateRecord[]> {
  const userIds = Array.from(
    new Set(
      certs
        .map((c) => c.user_id)
        .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id))
    )
  );

  const profileMap = new Map<string, { email: string | null; full_name: string | null }>();
  for (let i = 0; i < userIds.length; i += 100) {
    const chunk = userIds.slice(i, i + 100);
    const { data } = await service
      .from("profiles")
      .select("id, email, full_name")
      .in("id", chunk);
    for (const p of (data || []) as Array<{
      id: string;
      email?: string | null;
      full_name?: string | null;
    }>) {
      profileMap.set(p.id, {
        email: p.email || null,
        full_name: p.full_name || null,
      });
    }
  }

  return certs.map((c) => {
    const prof = c.user_id ? profileMap.get(c.user_id) : undefined;
    return {
      ...c,
      recipient_email: c.recipient_email || null,
      linked_user_name: prof?.full_name || null,
      linked_user_email: prof?.email || null,
    };
  });
}

async function loadRegisteredAccountOptions(
  service: ReturnType<typeof getServiceRoleClient>
): Promise<CertificateRegisteredAccountOption[]> {
  const { data } = await service
    .from("profiles")
    .select("id, email, full_name")
    .not("email", "is", null)
    .order("full_name", { ascending: true })
    .limit(400);

  return ((data || []) as Array<{
    id: string;
    email?: string | null;
    full_name?: string | null;
  }>)
    .filter((row) => typeof row.email === "string" && row.email.trim() !== "")
    .map((row) => ({
      id: row.id,
      email: row.email!.trim().toLowerCase(),
      full_name: row.full_name || null,
    }));
}

function revalidateCertificatePaths(templateId?: string | null) {
  try {
    revalidatePath("/admin/sertifikat");
    if (templateId) {
      revalidatePath(`/admin/sertifikat/${templateId}`);
    }
    revalidatePath("/[locale]/dashboard", "page");
    revalidatePath("/[locale]/dashboard/kegiatan", "page");
    revalidatePath("/[locale]/dashboard/sertifikat", "page");
    revalidatePath("/[locale]/sertifikat", "page");
  } catch (err) {
    console.warn("[revalidateCertificatePaths] Non-fatal cache warning:", err);
  }
}

async function cleanupUnreferencedCertificateAssets(assetUrls: Array<string | null | undefined>) {
  const storagePaths = Array.from(
    new Set(
      assetUrls
        .map((url) => (url ? extractOwnCertificateStoragePath(url) : null))
        .filter((p): p is string => Boolean(p))
    )
  );
  if (storagePaths.length === 0) return;

  await cleanupUnreferencedPublicImages(
    storagePaths.map((p) => toPublicStorageProxyUrl(p)),
    "cleanupUnreferencedCertificateAssets"
  );
}

export interface CertificateAgendaOption {
  id: string;
  title: string;
  type: "event" | "lomba" | "volunteer" | "dokumentasi";
  date: string | null;
  location: string | null;
  accepted_count: number;
}

export interface CertificateTeamInfo {
  teamName: string | null;
  memberNames: string[];
}

export interface CertificateAdminOverview {
  schemaReady: boolean;
  templates: CertificateTemplate[];
  agendas: CertificateAgendaOption[];
  stats: {
    totalTemplates: number;
    totalDraft: number;
    totalIssued: number;
    totalRevoked: number;
    linkedToAccountCount: number;
    linkedDraftCount: number;
    pendingEmailCount: number;
  };
  certificates: CertificateRecord[];
  recentCertificates: CertificateRecord[];
  registeredAccounts: CertificateRegisteredAccountOption[];
  teamInfoByAppId: Record<string, CertificateTeamInfo>;
}

export async function getCertificateAdminOverview(): Promise<CertificateAdminOverview> {
  await requireAdmin();
  const service = getServiceRoleClient();

  const [templatesRes, certsRes, agendasRes, registeredAccounts] = await Promise.all([
    service
      .from("certificate_templates")
      .select("*")
      .order("created_at", { ascending: false }),
    service
      .from("certificates")
      .select("*")
      .order("issued_at", { ascending: false }),
    service
      .from("agendas")
      .select("id, title, type, date, location, form_schema")
      .order("created_at", { ascending: false }),
    loadRegisteredAccountOptions(service),
  ]);

  if (isMissingCertificatesTableError(templatesRes.error) || isMissingCertificatesTableError(certsRes.error)) {
    return {
      schemaReady: false,
      templates: [],
      agendas: [],
      stats: {
        totalTemplates: 0,
        totalDraft: 0,
        totalIssued: 0,
        totalRevoked: 0,
        linkedToAccountCount: 0,
        linkedDraftCount: 0,
        pendingEmailCount: 0,
      },
      certificates: [],
      recentCertificates: [],
      registeredAccounts: [],
      teamInfoByAppId: {},
    };
  }

  const agendaIds = ((agendasRes.data || []) as Array<{ id: string }>).map((a) => a.id);
  const acceptedCountMap = new Map<string, number>();
  if (agendaIds.length > 0) {
    const rpcCounts = await service.rpc("get_agenda_application_counts", {
      p_agenda_ids: agendaIds,
    });
    if (!rpcCounts.error && Array.isArray(rpcCounts.data)) {
      for (const row of rpcCounts.data as Array<{
        agenda_id: string;
        status?: string | null;
        row_count?: number;
      }>) {
        if (row.status !== "rejected" && row.status !== "pending") {
          acceptedCountMap.set(
            row.agenda_id,
            (acceptedCountMap.get(row.agenda_id) || 0) + Number(row.row_count || 0)
          );
        }
      }
    } else {
      const appsRes = await service
        .from("volunteer_applications")
        .select("agenda_id, status")
        .in("agenda_id", agendaIds);
      for (const app of (appsRes.data || []) as Array<{ agenda_id: string; status: string | null }>) {
        if (app.status !== "rejected" && app.status !== "pending") {
          acceptedCountMap.set(app.agenda_id, (acceptedCountMap.get(app.agenda_id) || 0) + 1);
        }
      }
    }
  }

  const certs = (certsRes.data || []) as CertificateRecord[];
  const hydratedCerts = await hydrateCertificateLinkedAccounts(
    service,
    attachDigitalSeals(certs)
  );
  const templateCountMap = new Map<
    string,
    { total: number; issued: number; draft: number }
  >();
  for (const cert of certs) {
    if (!cert.template_id) continue;
    const prev = templateCountMap.get(cert.template_id) || {
      total: 0,
      issued: 0,
      draft: 0,
    };
    prev.total += 1;
    if (cert.status === "issued") prev.issued += 1;
    if (cert.status === "draft") prev.draft += 1;
    templateCountMap.set(cert.template_id, prev);
  }

  const templates = ((templatesRes.data || []) as CertificateTemplate[]).map((tpl) => {
    const counts = templateCountMap.get(tpl.id);
    return {
      ...tpl,
      signers: Array.isArray(tpl.signers) ? tpl.signers : DEFAULT_CERTIFICATE_SIGNERS,
      layout_config: tpl.layout_config || {},
      certificate_count: counts?.total || 0,
      issued_count: counts?.issued || 0,
      draft_count: counts?.draft || 0,
    };
  });

  const agendas: CertificateAgendaOption[] = ((agendasRes.data || []) as any[]).map((ag) => ({
    id: ag.id,
    title: ag.title,
    type: ag.type || "event",
    date: ag.date || null,
    location: ag.location || null,
    accepted_count: acceptedCountMap.get(ag.id) || 0,
  }));

  const teamInfoByAppId: Record<string, CertificateTeamInfo> = {};
  const linkedAppIds = Array.from(
    new Set(
      certs
        .map((c) => c.application_id)
        .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id))
    )
  ).slice(0, 500);

  if (linkedAppIds.length > 0) {
    const agendaRowMap = new Map(
      ((agendasRes.data || []) as Array<{
        id: string;
        type?: "event" | "lomba" | "volunteer" | "dokumentasi" | null;
        form_schema?: unknown;
      }>).map((ag) => [ag.id, ag])
    );
    const { data: linkedApps } = await service
      .from("volunteer_applications")
      .select("id, agenda_id, item_id, item_name, applicant_email, user_id, responses, status, created_at")
      .in("id", linkedAppIds);

    const appAgendaIds = Array.from(
      new Set(
        ((linkedApps || []) as Array<{ agenda_id?: string | null }>)
          .map((a) => a.agenda_id)
          .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id))
      )
    );
    const itemsByAgenda = new Map<string, any[]>();
    if (appAgendaIds.length > 0) {
      const { data: itemsData } = await service
        .from("agenda_items")
        .select("*")
        .in("agenda_id", appAgendaIds);
      for (const it of (itemsData || []) as any[]) {
        const arr = itemsByAgenda.get(it.agenda_id) || [];
        arr.push(it);
        itemsByAgenda.set(it.agenda_id, arr);
      }
    }

    for (const app of (linkedApps || []) as VolunteerApplication[]) {
      const ag = agendaRowMap.get(app.agenda_id);
      const formSchema = Array.isArray(ag?.form_schema) ? ag.form_schema : [];
      const agItems = itemsByAgenda.get(app.agenda_id) || [];
      const info = extractApplicantDetailForCertificate(
        app,
        formSchema,
        agItems,
        ag?.type || "event"
      );
      if (info.team_name || info.team_members.length > 0) {
        teamInfoByAppId[app.id] = {
          teamName: info.team_name,
          memberNames: info.team_members.map((m) => m.name),
        };
      }
    }
  }

  const accountStats = computeCertificateAccountStats(certs);

  return {
    schemaReady: true,
    templates,
    agendas,
    stats: {
      totalTemplates: templates.length,
      ...accountStats,
    },
    certificates: hydratedCerts.slice(0, 500),
    recentCertificates: hydratedCerts.slice(0, 12),
    registeredAccounts,
    teamInfoByAppId,
  };
}

export interface CandidateIssuedCertificateSummary {
  id: string;
  certificate_code: string;
  recipient_name: string;
  role_title: string;
  status: CertificateStatus;
}

export interface AcceptedApplicantCandidate {
  application_id: string;
  user_id: string | null;
  item_name: string | null;
  applicant_email: string | null;
  team_name: string | null;
  team_members: ExtractedTeamMember[];
  recipient_name: string;
  role_title: string;
  created_at: string;
  already_issued: boolean;
  existing_certificate_code: string | null;
  existing_certificates: CandidateIssuedCertificateSummary[];
  revoked_count: number;
}

export interface CertificateTemplateDetailData {
  schemaReady: boolean;
  template: CertificateTemplate | null;
  linkedAgendaType: "event" | "lomba" | "volunteer" | "dokumentasi" | null;
  certificates: CertificateRecord[];
  agendas: CertificateAgendaOption[];
  acceptedCandidates: AcceptedApplicantCandidate[];
  feedbacks: AdminFeedbackEntry[];
  feedbackStats: AgendaFeedbackAggregate;
  feedbackSchemaReady: boolean;
  registeredAccounts: CertificateRegisteredAccountOption[];
}

export async function getCertificateTemplateDetail(
  templateId: string
): Promise<CertificateTemplateDetailData> {
  await requireAdmin();
  const emptyStats = computeFeedbackAggregateStats([]);
  if (!UUID_REGEX.test(templateId)) {
    return {
      schemaReady: true,
      template: null,
      linkedAgendaType: null,
      certificates: [],
      agendas: [],
      acceptedCandidates: [],
      feedbacks: [],
      feedbackStats: emptyStats,
      feedbackSchemaReady: true,
      registeredAccounts: [],
    };
  }

  const service = getServiceRoleClient();
  const [tplRes, certsRes, agendasRes, registeredAccounts] = await Promise.all([
    service
      .from("certificate_templates")
      .select("*")
      .eq("id", templateId)
      .maybeSingle(),
    service
      .from("certificates")
      .select("*")
      .eq("template_id", templateId)
      .order("created_at", { ascending: false }),
    service
      .from("agendas")
      .select("id, title, type, date, location, form_schema")
      .order("created_at", { ascending: false }),
    loadRegisteredAccountOptions(service),
  ]);

  if (isMissingCertificatesTableError(tplRes.error)) {
    return {
      schemaReady: false,
      template: null,
      linkedAgendaType: null,
      certificates: [],
      agendas: [],
      acceptedCandidates: [],
      feedbacks: [],
      feedbackStats: emptyStats,
      feedbackSchemaReady: false,
      registeredAccounts: [],
    };
  }

  if (tplRes.error || !tplRes.data) {
    return {
      schemaReady: true,
      template: null,
      linkedAgendaType: null,
      certificates: [],
      agendas: [],
      acceptedCandidates: [],
      feedbacks: [],
      feedbackStats: emptyStats,
      feedbackSchemaReady: true,
      registeredAccounts: [],
    };
  }

  const template = {
    ...(tplRes.data as CertificateTemplate),
    require_feedback:
      typeof (tplRes.data as CertificateTemplate).require_feedback === "boolean"
        ? (tplRes.data as CertificateTemplate).require_feedback
        : true,
    signers: Array.isArray(tplRes.data.signers)
      ? (tplRes.data.signers as CertificateSigner[])
      : DEFAULT_CERTIFICATE_SIGNERS,
    layout_config: (tplRes.data.layout_config || {}) as CertificateLayoutConfig,
  };
  const certificates = await hydrateCertificateLinkedAccounts(
    service,
    attachDigitalSeals((certsRes.data || []) as CertificateRecord[])
  );

  const agendasData = (agendasRes.data || []) as Array<
    Pick<AgendaKegiatan, "id" | "title" | "type" | "date" | "location" | "form_schema">
  >;
  const linkedAgenda = template.agenda_id
    ? agendasData.find((a) => a.id === template.agenda_id) || null
    : null;
  const linkedAgendaType = linkedAgenda?.type || null;

  let acceptedCandidates: AcceptedApplicantCandidate[] = [];
  if (template.agenda_id) {
    const [appsRes, itemsRes] = await Promise.all([
      service
        .from("volunteer_applications")
        .select("*")
        .eq("agenda_id", template.agenda_id)
        .or("status.is.null,and(status.neq.rejected,status.neq.pending)")
        .order("created_at", { ascending: true }),
      service
        .from("agenda_items")
        .select("*")
        .eq("agenda_id", template.agenda_id),
    ]);

    const apps = (appsRes.data || []) as VolunteerApplication[];
    const items = (itemsRes.data || []) as any[];
    const formSchema = Array.isArray(linkedAgenda?.form_schema)
      ? linkedAgenda.form_schema
      : [];

    // Cek status terbit HANYA pada template ini & hanya sertifikat aktif (status === "issued").
    // Ini memungkinkan 1 agenda punya >1 template (misal Peserta + Juara) serta terbit ulang jika sertifikat sebelumnya dicabut.
    const issuedByAppId = new Map<string, CandidateIssuedCertificateSummary[]>();
    const revokedCountByAppId = new Map<string, number>();
    for (const c of certificates) {
      if (!c.application_id) continue;
      if (c.status === "revoked") {
        revokedCountByAppId.set(
          c.application_id,
          (revokedCountByAppId.get(c.application_id) || 0) + 1
        );
        continue;
      }
      const list = issuedByAppId.get(c.application_id) || [];
      list.push({
        id: c.id,
        certificate_code: c.certificate_code,
        recipient_name: c.recipient_name,
        role_title: c.role_title,
        status: c.status,
      });
      issuedByAppId.set(c.application_id, list);
    }

    acceptedCandidates = apps.map((app) => {
      const info = extractApplicantDetailForCertificate(
        app,
        formSchema,
        items,
        linkedAgenda?.type || "event"
      );
      const existingCerts = issuedByAppId.get(app.id) || [];
      const firstActive = existingCerts[0] || null;
      return {
        application_id: app.id,
        user_id: app.user_id || null,
        item_name: app.item_name || null,
        applicant_email: info.applicant_email,
        team_name: info.team_name,
        team_members: info.team_members,
        recipient_name: info.recipient_name,
        role_title: info.role_title,
        created_at: app.created_at,
        already_issued: existingCerts.length > 0,
        existing_certificate_code: firstActive?.certificate_code || null,
        existing_certificates: existingCerts,
        revoked_count: revokedCountByAppId.get(app.id) || 0,
      };
    });
  }

  const fbQuery = service
    .from("agenda_feedbacks")
    .select(
      "id, agenda_id, template_id, certificate_id, application_id, rating, comment, suggestion, is_anonymous, reviewer_name, role_label, source, created_at, updated_at"
    );

  const fbFilterQuery = template.agenda_id
    ? fbQuery.or(`template_id.eq.${templateId},agenda_id.eq.${template.agenda_id}`)
    : fbQuery.eq("template_id", templateId);

  const fbRes = await fbFilterQuery.order("created_at", { ascending: false });
  const feedbackSchemaReady = !isMissingFeedbackSchemaError(fbRes.error);
  const rawFeedbacks = feedbackSchemaReady
    ? ((fbRes.data || []) as Parameters<typeof mapRawFeedbackToAdminEntry>[0][])
    : [];
  const feedbacks = rawFeedbacks.map(mapRawFeedbackToAdminEntry);
  const feedbackStats = computeFeedbackAggregateStats(feedbacks);

  return {
    schemaReady: true,
    template,
    linkedAgendaType,
    certificates,
    agendas: agendasData.map((a) => ({
      id: a.id,
      title: a.title,
      type: a.type || "event",
      date: a.date || null,
      location: a.location || null,
      accepted_count: 0,
    })),
    acceptedCandidates,
    feedbacks,
    feedbackStats,
    feedbackSchemaReady,
    registeredAccounts,
  };
}

export interface SaveCertificateTemplateInput {
  id?: string;
  agenda_id?: string | null;
  title: string;
  subtitle?: string;
  description?: string | null;
  event_date_label?: string | null;
  location?: string | null;
  number_prefix?: string;
  design_preset: CertificateDesignPreset;
  background_image_url?: string | null;
  layout_config?: CertificateLayoutConfig;
  signers?: CertificateSigner[];
  issued_city?: string;
  issued_date_label?: string | null;
  require_feedback?: boolean;
}

export async function saveCertificateTemplate(
  input: SaveCertificateTemplateInput
): Promise<{
  ok: boolean;
  id?: string;
  template?: CertificateTemplate;
  error?: string;
}> {
  try {
    const { user } = await requireAdmin();
    const service = getServiceRoleClient();

    const cleanTitle = sanitizeCertificateText(input.title, 200);
    if (!cleanTitle) {
      return { ok: false, error: "Judul kegiatan pada sertifikat wajib diisi." };
    }

    if (
      input.background_image_url &&
      input.background_image_url.trim() !== "" &&
      !sanitizeCertificateAssetUrl(input.background_image_url, { allowPdf: false })
    ) {
      return {
        ok: false,
        error: "URL background template tidak valid atau tidak menggunakan HTTPS yang aman.",
      };
    }

    const cleanBgUrl = sanitizeCertificateAssetUrl(input.background_image_url, {
      allowPdf: false,
    });

    const cleanSigners: CertificateSigner[] = [];
    for (const s of (input.signers || []).slice(0, 3)) {
      const sigName = sanitizeCertificateText(s?.name, 100);
      const sigRole = sanitizeCertificateText(s?.role, 120);
      let safeSig: string | null = null;
      if (s?.signature_url && s.signature_url.trim() !== "") {
        safeSig = sanitizeCertificateAssetUrl(s.signature_url, { allowPdf: false });
        if (!safeSig) {
          return {
            ok: false,
            error: "URL gambar tanda tangan tidak valid atau diblokir demi keamanan.",
          };
        }
      }
      const mode = sanitizeSignerMode(s?.signature_mode, safeSig);
      if (sigName || sigRole) {
        cleanSigners.push({
          name: sigName,
          role: sigRole,
          signature_url: mode === "image" ? safeSig : null,
          signature_mode: mode,
        });
      }
    }

    const preset = VALID_PRESETS.has(input.design_preset)
      ? input.design_preset
      : "classic-navy";

    const payload = {
      agenda_id: input.agenda_id && UUID_REGEX.test(input.agenda_id) ? input.agenda_id : null,
      title: cleanTitle,
      subtitle: sanitizeCertificateText(input.subtitle, 120) || "SERTIFIKAT PENGHARGAAN",
      description: input.description ? sanitizeCertificateText(input.description, 600) : null,
      event_date_label: input.event_date_label
        ? sanitizeCertificateText(input.event_date_label, 120)
        : null,
      location: input.location ? sanitizeCertificateText(input.location, 200) : null,
      number_prefix:
        sanitizeCertificateText(input.number_prefix, 80) || "SERT/BEM-TAZKIA",
      design_preset: preset,
      background_image_url: cleanBgUrl,
      layout_config: clampCertificateLayoutConfig(input.layout_config),
      signers: cleanSigners,
      issued_city: sanitizeCertificateText(input.issued_city, 80) || "Bogor",
      issued_date_label:
        sanitizeCertificateText(input.issued_date_label, 120) ||
        formatIndonesianLongDate(new Date()),
      require_feedback:
        typeof input.require_feedback === "boolean" ? input.require_feedback : true,
    };

    if (input.id && UUID_REGEX.test(input.id)) {
      const { data: prevTpl } = await service
        .from("certificate_templates")
        .select("background_image_url, signers, issued_date_label")
        .eq("id", input.id)
        .maybeSingle();

      let { data: savedTplRow, error } = await service
        .from("certificate_templates")
        .update(payload)
        .eq("id", input.id)
        .select("*")
        .single();

      if (error && isMissingFeedbackSchemaError(error)) {
        const { require_feedback: _omit, ...fallbackPayload } = payload;
        void _omit;
        const retry = await service
          .from("certificate_templates")
          .update(fallbackPayload)
          .eq("id", input.id)
          .select("*")
          .single();
        savedTplRow = retry.data;
        error = retry.error;
      }

      if (error || !savedTplRow) {
        return {
          ok: false,
          error: error?.message || "Gagal memperbarui template sertifikat.",
        };
      }

      // Sinkronkan render_snapshot & metadata acara pada seluruh sertifikat terhubung (termasuk Draft)
      const snapshot = buildTemplateSnapshot(payload);
      const { error: syncCertErr } = await service
        .from("certificates")
        .update({
          agenda_id: payload.agenda_id,
          activity_title: payload.title,
          activity_date_label: payload.event_date_label,
          render_snapshot: snapshot,
        })
        .eq("template_id", input.id);

      if (syncCertErr) {
        return {
          ok: false,
          error: `Desain tersimpan, namun gagal menyinkronkan ke sertifikat terbit: ${syncCertErr.message}`,
        };
      }

      if (prevTpl && prevTpl.issued_date_label !== payload.issued_date_label) {
        const syncDateQueries = [
          service
            .from("certificates")
            .update({ issued_date_label: payload.issued_date_label })
            .eq("template_id", input.id)
            .is("issued_date_label", null),
        ];
        if (prevTpl.issued_date_label) {
          syncDateQueries.push(
            service
              .from("certificates")
              .update({ issued_date_label: payload.issued_date_label })
              .eq("template_id", input.id)
              .eq("issued_date_label", prevTpl.issued_date_label)
          );
        }
        await Promise.all(syncDateQueries);
      }

      if (prevTpl) {
        const nextAssetSet = new Set<string>(
          [
            payload.background_image_url,
            ...cleanSigners.map((s) => s.signature_url),
          ].filter((u): u is string => Boolean(u))
        );
        const oldAssets: Array<string | null | undefined> = [
          prevTpl.background_image_url,
          ...(Array.isArray(prevTpl.signers)
            ? prevTpl.signers.map((s: any) => s?.signature_url)
            : []),
        ].filter((u): u is string => Boolean(u) && !nextAssetSet.has(u));

        if (oldAssets.length > 0) {
          after(() => cleanupUnreferencedCertificateAssets(oldAssets));
        }
      }

      revalidateCertificatePaths(input.id);
      return {
        ok: true,
        id: input.id,
        template: {
          ...(savedTplRow as CertificateTemplate),
          signers: Array.isArray(savedTplRow.signers)
            ? (savedTplRow.signers as CertificateSigner[])
            : cleanSigners,
          layout_config: (savedTplRow.layout_config || payload.layout_config) as CertificateLayoutConfig,
        },
      };
    }

    let { data: inserted, error } = await service
      .from("certificate_templates")
      .insert([{ ...payload, created_by: user.id }])
      .select("id")
      .single();

    if (error && isMissingFeedbackSchemaError(error)) {
      const { require_feedback: _omit, ...fallbackPayload } = payload;
      void _omit;
      const retry = await service
        .from("certificate_templates")
        .insert([{ ...fallbackPayload, created_by: user.id }])
        .select("id")
        .single();
      inserted = retry.data;
      error = retry.error;
    }

    if (error || !inserted) {
      return { ok: false, error: error?.message || "Gagal membuat template sertifikat." };
    }

    revalidateCertificatePaths(inserted.id);
    return { ok: true, id: inserted.id };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Terjadi kesalahan server." };
  }
}

export async function updateTemplateFeedbackRequirement(
  templateId: string,
  requireFeedback: boolean
): Promise<{ ok: boolean; require_feedback?: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(templateId)) {
      return { ok: false, error: "ID template sertifikat tidak valid." };
    }
    const service = getServiceRoleClient();
    const { error } = await service
      .from("certificate_templates")
      .update({
        require_feedback: Boolean(requireFeedback),
        updated_at: new Date().toISOString(),
      })
      .eq("id", templateId);

    if (error) {
      if (isMissingFeedbackSchemaError(error)) {
        return {
          ok: false,
          error:
            "Kolom require_feedback belum aktif di database. Jalankan migrasi SQL feedback terlebih dahulu.",
        };
      }
      return { ok: false, error: error.message };
    }

    revalidateCertificatePaths(templateId);
    return { ok: true, require_feedback: Boolean(requireFeedback) };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal memperbarui pengaturan feedback." };
  }
}

export async function deleteCertificateTemplate(
  templateId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(templateId)) {
      return { ok: false, error: "ID template tidak valid." };
    }
    const service = getServiceRoleClient();
    const { data: existingTpl } = await service
      .from("certificate_templates")
      .select("background_image_url, signers")
      .eq("id", templateId)
      .maybeSingle();

    const { error } = await service
      .from("certificate_templates")
      .delete()
      .eq("id", templateId);

    if (error) return { ok: false, error: error.message };

    if (existingTpl) {
      const assetsToCheck: Array<string | null | undefined> = [
        existingTpl.background_image_url,
        ...(Array.isArray(existingTpl.signers)
          ? existingTpl.signers.map((s: any) => s?.signature_url)
          : []),
      ];
      after(() => cleanupUnreferencedCertificateAssets(assetsToCheck));
    }

    revalidateCertificatePaths(templateId);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal menghapus template." };
  }
}

export interface IssueRecipientPayload {
  application_id?: string | null;
  user_id?: string | null;
  recipient_name: string;
  role_title: string;
  recipient_email?: string | null;
  certificate_number?: string | null;
  description_override?: string | null;
  custom_file_url?: string | null;
  issued_date_label?: string | null;
}

function normalizeEmailForLookup(raw?: string | null): string | null {
  const norm = normalizeCertificateRecipientEmail(raw);
  return norm.ok ? norm.email : null;
}

function buildActiveIssueKey(appId: string, recipientName: string, roleTitle: string): string {
  return `${appId}::${recipientName.trim().toLowerCase()}::${roleTitle.trim().toLowerCase()}`;
}

export async function issueCertificatesBatch({
  templateId,
  recipients,
  initialStatus = "issued",
}: {
  templateId: string;
  recipients: IssueRecipientPayload[];
  initialStatus?: "draft" | "issued";
}): Promise<{
  ok: boolean;
  insertedCount: number;
  skippedCount: number;
  error?: string;
}> {
  try {
    const { user } = await requireAdmin();
    if (!UUID_REGEX.test(templateId)) {
      return { ok: false, insertedCount: 0, skippedCount: 0, error: "ID template tidak valid." };
    }
    if (!Array.isArray(recipients) || recipients.length === 0) {
      return { ok: false, insertedCount: 0, skippedCount: 0, error: "Pilih minimal 1 penerima." };
    }
    if (recipients.length > MAX_BATCH_RECIPIENTS) {
      return {
        ok: false,
        insertedCount: 0,
        skippedCount: 0,
        error: `Maksimal ${MAX_BATCH_RECIPIENTS} sertifikat dalam sekali penerbitan.`,
      };
    }

    const service = getServiceRoleClient();
    const candidateAppIds = Array.from(
      new Set(
        recipients
          .map((r) => r.application_id)
          .filter((v): v is string => typeof v === "string" && UUID_REGEX.test(v))
      )
    );
    const customNumbersToCheck = Array.from(
      new Set(
        recipients
          .map((r) => sanitizeCertificateText(r.certificate_number, 100))
          .filter((v): v is string => Boolean(v))
      )
    );

    const [{ data: tpl, error: tplErr }, { data: existingCerts }, appsLookupRes, customNumCollisionRes] =
      await Promise.all([
        service.from("certificate_templates").select("*").eq("id", templateId).single(),
        service
          .from("certificates")
          .select("id, application_id, recipient_name, role_title, status, certificate_code, certificate_number")
          .eq("template_id", templateId),
        candidateAppIds.length > 0
          ? service
              .from("volunteer_applications")
              .select("id, agenda_id, user_id, applicant_email")
              .in("id", candidateAppIds)
          : Promise.resolve({
              data: [] as Array<{
                id: string;
                agenda_id: string;
                user_id: string | null;
                applicant_email: string | null;
              }>,
            }),
        customNumbersToCheck.length > 0
          ? service
              .from("certificates")
              .select("certificate_number")
              .in("certificate_number", customNumbersToCheck)
          : Promise.resolve({ data: [] as Array<{ certificate_number: string }> }),
      ]);

    if (tplErr || !tpl) {
      return { ok: false, insertedCount: 0, skippedCount: 0, error: "Template sertifikat tidak ditemukan." };
    }

    const appRecordMap = new Map<
      string,
      { agenda_id: string; user_id: string | null; applicant_email: string | null }
    >();
    for (const appRow of (appsLookupRes.data || []) as Array<{
      id: string;
      agenda_id: string;
      user_id: string | null;
      applicant_email: string | null;
    }>) {
      appRecordMap.set(appRow.id, {
        agenda_id: appRow.agenda_id,
        user_id: appRow.user_id,
        applicant_email: appRow.applicant_email,
      });
    }

    // Validasi awal email eksplisit sebelum memproses batch
    for (const r of recipients) {
      if (r.recipient_email !== undefined && r.recipient_email !== null && r.recipient_email !== "") {
        const emailCheck = normalizeCertificateRecipientEmail(r.recipient_email);
        if (!emailCheck.ok) {
          return {
            ok: false,
            insertedCount: 0,
            skippedCount: 0,
            error: `Email untuk "${sanitizeCertificateText(r.recipient_name, 80) || "Penerima"}": ${emailCheck.error}`,
          };
        }
      }
    }

    // Lookup email -> user_id di profiles untuk menautkan sertifikat manual/CSV maupun pendaftar tim/guest ke akun mahasiswa
    const lookupEmailsSet = new Set<string>();
    for (const r of recipients) {
      const em = normalizeEmailForLookup(r.recipient_email);
      if (em) lookupEmailsSet.add(em);
    }
    for (const appRow of appRecordMap.values()) {
      const em = normalizeEmailForLookup(appRow.applicant_email);
      if (em) lookupEmailsSet.add(em);
    }
    const emailToUserMap = await lookupProfilesByEmails(service, Array.from(lookupEmailsSet));
    const emailToUserId = new Map<string, string>();
    for (const [em, prof] of emailToUserMap.entries()) {
      emailToUserId.set(em, prof.id);
    }

    // Cek angka seri global untuk prefix yang sama agar antar-template ber-prefix sama tidak tabrakan nomor
    const rawPrefix = String(tpl.number_prefix || "").trim().replace(/^\/+|\/+$/g, "");
    let globalPrefixNumbers: string[] = [];
    if (rawPrefix.length >= 3) {
      const escapedBase = rawPrefix
        .replace(/[%_\\]/g, "\\$&")
        .replace(/\{(?:SEQ|ROMAN_MONTH|YEAR)\}/gi, "%");
      const likePattern = `%${escapedBase}%`.replace(/%{2,}/g, "%");
      if (likePattern.replace(/%/g, "").length >= 2) {
        const { data: samePrefixRows } = await service
          .from("certificates")
          .select("certificate_number")
          .ilike("certificate_number", likePattern);
        globalPrefixNumbers = ((samePrefixRows || []) as Array<{ certificate_number?: string | null }>)
          .map((row) => String(row.certificate_number || "").trim())
          .filter(Boolean);
      }
    }

    // Deduplikasi aktif pada template ini berdasar (application_id, nama, peran) dengan status "issued" atau "draft"
    const targetStatus: CertificateStatus =
      initialStatus === "draft" ? "draft" : "issued";
    const existingActiveKeys = new Set<string>();
    for (const cert of existingCerts || []) {
      const row = cert as any;
      if (
        (row.status === "issued" || row.status === "draft") &&
        typeof row.application_id === "string"
      ) {
        existingActiveKeys.add(
          buildActiveIssueKey(
            row.application_id,
            String(row.recipient_name || ""),
            String(row.role_title || "")
          )
        );
      }
    }

    const usedCodes = new Set(
      (existingCerts || []).map((c: any) => String(c.certificate_code || "").toUpperCase())
    );
    const usedNumbers = new Set(
      [
        ...(existingCerts || []).map((c: any) => String(c.certificate_number || "").trim().toUpperCase()),
        ...((customNumCollisionRes.data || []) as Array<{ certificate_number?: string | null }>).map((c) =>
          String(c.certificate_number || "").trim().toUpperCase()
        ),
        ...globalPrefixNumbers.map((n) => n.toUpperCase()),
      ].filter(Boolean)
    );

    const snapshot = buildTemplateSnapshot(tpl as CertificateTemplate);
    const now = new Date();
    const defaultIssuedLabel =
      (tpl as CertificateTemplate).issued_date_label || formatIndonesianLongDate(now);

    let maxExistingSeq = (existingCerts || []).length;
    for (const numStr of [
      ...(existingCerts || []).map((c: any) => String(c.certificate_number || "")),
      ...globalPrefixNumbers,
    ]) {
      const parsedSeq = extractSequenceFromCertificateNumber(numStr, tpl.number_prefix);
      if (parsedSeq !== null && parsedSeq > maxExistingSeq) {
        maxExistingSeq = parsedSeq;
      }
    }
    let seq = maxExistingSeq + 1;
    let skippedCount = 0;

    const rowsToInsert: Record<string, unknown>[] = [];
    const rowHasCustomNumber: boolean[] = [];
    for (const r of recipients) {
      const cleanName = sanitizeCertificateMultilineText(r.recipient_name, 800, 16);
      if (!cleanName) {
        skippedCount++;
        continue;
      }
      const cleanRole = sanitizeCertificateText(r.role_title, 120) || "Peserta";

      if (
        r.custom_file_url &&
        r.custom_file_url.trim() !== "" &&
        !sanitizeCertificateAssetUrl(r.custom_file_url, { allowPdf: true })
      ) {
        return {
          ok: false,
          insertedCount: 0,
          skippedCount,
          error: `URL berkas khusus untuk "${cleanName}" tidak valid atau diblokir keamanan.`,
        };
      }

      const rawAppId =
        r.application_id && UUID_REGEX.test(r.application_id) ? r.application_id : null;
      const appRow = rawAppId ? appRecordMap.get(rawAppId) : undefined;
      let appId: string | null = null;

      if (rawAppId) {
        if (!appRow || (tpl.agenda_id && appRow.agenda_id !== tpl.agenda_id)) {
          return {
            ok: false,
            insertedCount: 0,
            skippedCount,
            error: `Referensi pendaftaran untuk "${cleanName}" tidak cocok dengan agenda template.`,
          };
        }
        appId = rawAppId;
      }

      const recipientEmailNorm = normalizeEmailForLookup(r.recipient_email);
      const appEmailNorm = normalizeEmailForLookup(appRow?.applicant_email);
      const effectiveRecipientEmail = recipientEmailNorm || appEmailNorm || null;
      // Jika dari pendaftaran agenda dan admin menargetkan email anggota tim berbeda, JANGAN jatuh ke user_id ketua tim
      const resolvedUserId: string | null = rawAppId
        ? recipientEmailNorm && recipientEmailNorm !== appEmailNorm
          ? emailToUserId.get(recipientEmailNorm) || null
          : appRow?.user_id || (appEmailNorm ? emailToUserId.get(appEmailNorm) || null : null) || null
        : (recipientEmailNorm ? emailToUserId.get(recipientEmailNorm) || null : null) ||
          (r.user_id && UUID_REGEX.test(r.user_id) ? r.user_id : null) ||
          null;

      if (appId) {
        const activeKey = buildActiveIssueKey(appId, cleanName, cleanRole);
        if (existingActiveKeys.has(activeKey)) {
          skippedCount++;
          continue;
        }
        existingActiveKeys.add(activeKey);
      }

      let code = generateCertificateCode(now);
      let guard = 0;
      while (usedCodes.has(code) && guard < 15) {
        code = generateCertificateCode(now);
        guard++;
      }
      usedCodes.add(code);

      const cleanCustomNum = sanitizeCertificateText(r.certificate_number, 100);
      let certNumber: string;
      if (cleanCustomNum) {
        if (usedNumbers.has(cleanCustomNum.toUpperCase())) {
          return {
            ok: false,
            insertedCount: 0,
            skippedCount,
            error: `Nomor sertifikat "${cleanCustomNum}" sudah digunakan.`,
          };
        }
        certNumber = cleanCustomNum;
      } else {
        do {
          certNumber = formatCertificateNumber({
            prefix: tpl.number_prefix,
            sequence: seq,
            issuedDate: now,
          });
          seq++;
        } while (usedNumbers.has(certNumber.toUpperCase()));
      }
      usedNumbers.add(certNumber.toUpperCase());

      rowHasCustomNumber.push(Boolean(cleanCustomNum));
      rowsToInsert.push({
        certificate_code: code,
        certificate_number: certNumber,
        template_id: templateId,
        agenda_id: tpl.agenda_id || null,
        application_id: appId,
        user_id: resolvedUserId,
        recipient_email: effectiveRecipientEmail,
        recipient_name: cleanName,
        role_title: cleanRole,
        activity_title: tpl.title,
        activity_date_label: tpl.event_date_label || null,
        description_override: r.description_override
          ? sanitizeCertificateText(r.description_override, 400)
          : null,
        issued_at: now.toISOString(),
        issued_date_label:
          sanitizeCertificateText(r.issued_date_label, 120) || defaultIssuedLabel,
        custom_file_url: sanitizeCertificateAssetUrl(r.custom_file_url, {
          allowPdf: true,
        }),
        render_snapshot: snapshot,
        status: targetStatus,
        created_by: user.id,
      });
    }

    if (rowsToInsert.length === 0) {
      return {
        ok: false,
        insertedCount: 0,
        skippedCount,
        error: "Semua penerima terpilih sudah memiliki sertifikat aktif yang sama atau datanya kosong.",
      };
    }

    // Pastikan kode acak & nomor urut otomatis tidak bertabrakan lintas template sebelum insert massal
    const candidateCodes = rowsToInsert.map((row) => String(row.certificate_code));
    const { data: collidingCodes } = await service
      .from("certificates")
      .select("certificate_code")
      .in("certificate_code", candidateCodes);

    if (Array.isArray(collidingCodes) && collidingCodes.length > 0) {
      const globalUsed = new Set(
        (collidingCodes as Array<{ certificate_code?: string | null }>).map((c) =>
          String(c.certificate_code || "").toUpperCase()
        )
      );
      for (const row of rowsToInsert) {
        let curCode = String(row.certificate_code);
        if (!globalUsed.has(curCode)) continue;
        let regenGuard = 0;
        while ((globalUsed.has(curCode) || usedCodes.has(curCode)) && regenGuard < 15) {
          curCode = generateCertificateCode(now);
          regenGuard++;
        }
        row.certificate_code = curCode;
        usedCodes.add(curCode);
      }
    }

    for (let pass = 0; pass < 4; pass++) {
      const candidateNumbers = rowsToInsert.map((row) => String(row.certificate_number));
      const { data: collidingNumbers } = await service
        .from("certificates")
        .select("certificate_number")
        .in("certificate_number", candidateNumbers);

      if (!Array.isArray(collidingNumbers) || collidingNumbers.length === 0) {
        break;
      }

      const globalUsedNumbers = new Set(
        (collidingNumbers as Array<{ certificate_number?: string | null }>).map((c) =>
          String(c.certificate_number || "").trim().toUpperCase()
        )
      );
      for (const num of globalUsedNumbers) usedNumbers.add(num);
      for (let i = 0; i < rowsToInsert.length; i++) {
        const curNum = String(rowsToInsert[i].certificate_number);
        if (!globalUsedNumbers.has(curNum.toUpperCase())) continue;
        if (rowHasCustomNumber[i]) {
          return {
            ok: false,
            insertedCount: 0,
            skippedCount,
            error: `Nomor sertifikat "${curNum}" sudah digunakan.`,
          };
        }
        let nextNum: string;
        do {
          nextNum = formatCertificateNumber({
            prefix: tpl.number_prefix,
            sequence: seq,
            issuedDate: now,
          });
          seq++;
        } while (usedNumbers.has(nextNum.toUpperCase()));
        usedNumbers.add(nextNum.toUpperCase());
        rowsToInsert[i].certificate_number = nextNum;
      }
    }

    let { error: insertErr } = await service.from("certificates").insert(rowsToInsert);
    if (insertErr && isMissingRecipientEmailColumnError(insertErr)) {
      const fallbackRows = rowsToInsert.map((row) => {
        const { recipient_email: _omit, ...rest } = row;
        void _omit;
        return rest;
      });
      const retryRes = await service.from("certificates").insert(fallbackRows);
      insertErr = retryRes.error;
    }
    if (insertErr) {
      const errMsg = (insertErr.message || "").toLowerCase();
      if (insertErr.code === "23505" && errMsg.includes("application_id")) {
        return {
          ok: false,
          insertedCount: 0,
          skippedCount,
          error:
            "Database masih memiliki batasan UNIQUE pada kolom application_id tabel certificates. Hapus indeks unik application_id di Supabase SQL Editor agar 1 pendaftaran dapat menerbitkan beberapa sertifikat (mis. tim/multi-template).",
        };
      }
      if (insertErr.code === "23505" && errMsg.includes("certificate_number")) {
        return {
          ok: false,
          insertedCount: 0,
          skippedCount,
          error: "Terdapat nomor sertifikat yang sudah terdaftar. Silakan coba lagi atau gunakan awalan nomor yang berbeda.",
        };
      }
      if (insertErr.code === "23514" && errMsg.includes("status")) {
        return {
          ok: false,
          insertedCount: 0,
          skippedCount,
          error:
            "Database belum mengaktifkan status 'draft'. Jalankan file SQL 20261217160000_certificates_draft_status.sql di Supabase SQL Editor terlebih dahulu.",
        };
      }
      return {
        ok: false,
        insertedCount: 0,
        skippedCount,
        error: insertErr.message,
      };
    }

    revalidateCertificatePaths(templateId);
    return {
      ok: true,
      insertedCount: rowsToInsert.length,
      skippedCount,
    };
  } catch (err: any) {
    return {
      ok: false,
      insertedCount: 0,
      skippedCount: 0,
      error: err?.message || "Gagal menerbitkan sertifikat.",
    };
  }
}

export async function updateCertificateRecord(
  certId: string,
  patch: {
    recipient_name: string;
    role_title: string;
    certificate_number: string;
    recipient_email?: string | null;
    issued_date_label?: string | null;
    description_override?: string | null;
    custom_file_url?: string | null;
  }
): Promise<{
  ok: boolean;
  linkedImmediately?: boolean;
  error?: string;
}> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certId)) {
      return { ok: false, error: "ID sertifikat tidak valid." };
    }
    const cleanName = sanitizeCertificateMultilineText(patch.recipient_name, 800, 16);
    const cleanNumber = sanitizeCertificateText(patch.certificate_number, 100);
    if (!cleanName || !cleanNumber) {
      return { ok: false, error: "Nama penerima dan nomor sertifikat wajib diisi." };
    }

    if (
      patch.custom_file_url &&
      patch.custom_file_url.trim() !== "" &&
      !sanitizeCertificateAssetUrl(patch.custom_file_url, { allowPdf: true })
    ) {
      return {
        ok: false,
        error: "URL file sertifikat khusus tidak valid atau diblokir demi keamanan.",
      };
    }

    let emailUpdate:
      | { provided: false }
      | { provided: true; email: string | null; matchedUserId: string | null } = {
      provided: false,
    };
    const service = getServiceRoleClient();

    if (patch.recipient_email !== undefined) {
      const emailNorm = normalizeCertificateRecipientEmail(patch.recipient_email);
      if (!emailNorm.ok) {
        return { ok: false, error: emailNorm.error };
      }
      if (emailNorm.email) {
        const profiles = await lookupProfilesByEmails(service, [emailNorm.email]);
        const matched = profiles.get(emailNorm.email);
        emailUpdate = {
          provided: true,
          email: emailNorm.email,
          matchedUserId: matched?.id || null,
        };
      } else {
        emailUpdate = {
          provided: true,
          email: null,
          matchedUserId: null,
        };
      }
    }

    const { data: existingCert } = await service
      .from("certificates")
      .select("custom_file_url")
      .eq("id", certId)
      .maybeSingle();

    const nextCustomFileUrl = sanitizeCertificateAssetUrl(patch.custom_file_url, {
      allowPdf: true,
    });

    const updatePayload: Record<string, unknown> = {
      recipient_name: cleanName,
      role_title: sanitizeCertificateText(patch.role_title, 120) || "Peserta",
      certificate_number: cleanNumber,
      issued_date_label: patch.issued_date_label
        ? sanitizeCertificateText(patch.issued_date_label, 120)
        : null,
      description_override: patch.description_override
        ? sanitizeCertificateText(patch.description_override, 400)
        : null,
      custom_file_url: nextCustomFileUrl,
    };

    if (emailUpdate.provided) {
      updatePayload.recipient_email = emailUpdate.email;
      updatePayload.user_id = emailUpdate.matchedUserId;
    }

    let { data: updated, error } = await service
      .from("certificates")
      .update(updatePayload)
      .eq("id", certId)
      .select("template_id")
      .single();

    if (error && isMissingRecipientEmailColumnError(error)) {
      const { recipient_email: _omit, ...fallbackPayload } = updatePayload;
      void _omit;
      const retry = await service
        .from("certificates")
        .update(fallbackPayload)
        .eq("id", certId)
        .select("template_id")
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) return { ok: false, error: error.message };

    if (
      existingCert?.custom_file_url &&
      existingCert.custom_file_url !== nextCustomFileUrl
    ) {
      after(() => cleanupUnreferencedCertificateAssets([existingCert.custom_file_url]));
    }

    revalidateCertificatePaths(updated?.template_id);
    return {
      ok: true,
      linkedImmediately: emailUpdate.provided ? Boolean(emailUpdate.matchedUserId) : undefined,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal memperbarui sertifikat." };
  }
}

export async function applyRegisteredTeamNamesToCertificates(
  certIds: string[]
): Promise<{
  ok: boolean;
  updatedCount: number;
  updatedRecords?: Array<{ id: string; recipient_name: string }>;
  error?: string;
}> {
  try {
    await requireAdmin();
    const validIds = Array.from(
      new Set(
        (certIds || []).filter((id) => typeof id === "string" && UUID_REGEX.test(id))
      )
    ).slice(0, MAX_BATCH_RECIPIENTS);

    if (validIds.length === 0) {
      return { ok: false, updatedCount: 0, error: "Tidak ada sertifikat yang dipilih." };
    }

    const service = getServiceRoleClient();
    const { data: certRows, error: certErr } = await service
      .from("certificates")
      .select("id, application_id, recipient_name, template_id")
      .in("id", validIds);

    if (certErr) {
      return { ok: false, updatedCount: 0, error: certErr.message };
    }

    const targetCerts = (certRows || []) as Array<{
      id: string;
      application_id: string | null;
      recipient_name: string;
      template_id: string | null;
    }>;
    const appIds = Array.from(
      new Set(
        targetCerts
          .map((c) => c.application_id)
          .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id))
      )
    );
    if (appIds.length === 0) {
      return { ok: false, updatedCount: 0, error: "Sertifikat tidak terhubung ke pendaftaran tim." };
    }

    const { data: appsData } = await service
      .from("volunteer_applications")
      .select("id, agenda_id, item_id, item_name, applicant_email, user_id, responses, status, created_at")
      .in("id", appIds);
    const apps = (appsData || []) as VolunteerApplication[];
    const agendaIds = Array.from(
      new Set(
        apps
          .map((a) => a.agenda_id)
          .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id))
      )
    );

    const [agendasRes, itemsRes] = await Promise.all([
      agendaIds.length > 0
        ? service.from("agendas").select("id, type, form_schema").in("id", agendaIds)
        : Promise.resolve({ data: [] as any[] }),
      agendaIds.length > 0
        ? service.from("agenda_items").select("*").in("agenda_id", agendaIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);

    const agendaMap = new Map(
      ((agendasRes.data || []) as Array<{
        id: string;
        type?: "event" | "lomba" | "volunteer" | "dokumentasi" | null;
        form_schema?: unknown;
      }>).map((a) => [a.id, a])
    );
    const itemsByAgenda = new Map<string, any[]>();
    for (const it of (itemsRes.data || []) as any[]) {
      const arr = itemsByAgenda.get(it.agenda_id) || [];
      arr.push(it);
      itemsByAgenda.set(it.agenda_id, arr);
    }

    const teamLabelByAppId = new Map<string, string>();
    for (const app of apps) {
      const ag = agendaMap.get(app.agenda_id);
      const info = extractApplicantDetailForCertificate(
        app,
        Array.isArray(ag?.form_schema) ? ag.form_schema : [],
        itemsByAgenda.get(app.agenda_id) || [],
        ag?.type || "event"
      );
      if (info.team_name) {
        teamLabelByAppId.set(app.id, formatCertificateTeamName(info.team_name));
      }
    }

    const updatedRecords: Array<{ id: string; recipient_name: string }> = [];
    const touchedTemplates = new Set<string>();

    for (const cert of targetCerts) {
      if (!cert.application_id) continue;
      const teamLabel = teamLabelByAppId.get(cert.application_id);
      if (!teamLabel) continue;
      const parsed = splitRecipientTeamLines(cert.recipient_name);
      const firstLine = parsed.allLines[0] || "";
      if (
        parsed.teamHeaderLine ||
        CERTIFICATE_TEAM_HEADER_PREFIX_RE.test(firstLine) ||
        firstLine.toLowerCase() === teamLabel.toLowerCase()
      ) {
        continue;
      }

      const nextName = sanitizeCertificateMultilineText(
        [teamLabel, ...parsed.allLines].join("\n"),
        800,
        16
      );
      if (!nextName || nextName === cert.recipient_name) continue;

      const { error: upErr } = await service
        .from("certificates")
        .update({ recipient_name: nextName })
        .eq("id", cert.id);
      if (upErr) {
        return { ok: false, updatedCount: updatedRecords.length, error: upErr.message };
      }
      updatedRecords.push({ id: cert.id, recipient_name: nextName });
      if (cert.template_id) touchedTemplates.add(cert.template_id);
    }

    for (const tplId of touchedTemplates) {
      revalidateCertificatePaths(tplId);
    }
    if (touchedTemplates.size === 0) {
      revalidateCertificatePaths();
    }

    return { ok: true, updatedCount: updatedRecords.length, updatedRecords };
  } catch (err: any) {
    return {
      ok: false,
      updatedCount: 0,
      error: err?.message || "Gagal menambahkan nama tim secara otomatis.",
    };
  }
}

export async function unlinkCertificateFromUser(
  certId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certId)) {
      return { ok: false, error: "ID sertifikat tidak valid." };
    }
    const service = getServiceRoleClient();
    let { data: updated, error } = await service
      .from("certificates")
      .update({ user_id: null, recipient_email: null })
      .eq("id", certId)
      .select("template_id")
      .single();

    if (error && isMissingRecipientEmailColumnError(error)) {
      const retry = await service
        .from("certificates")
        .update({ user_id: null })
        .eq("id", certId)
        .select("template_id")
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) return { ok: false, error: error.message };

    revalidateCertificatePaths(updated?.template_id);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal mencabut sertifikat dari akun user." };
  }
}

export async function linkCertificateToUserEmail(
  certId: string,
  email: string
): Promise<{
  ok: boolean;
  linkedImmediately?: boolean;
  linkedUserName?: string | null;
  linkedUserEmail?: string | null;
  recipientEmail?: string;
  error?: string;
}> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certId)) {
      return { ok: false, error: "ID sertifikat tidak valid." };
    }
    const emailNorm = normalizeCertificateRecipientEmail(email);
    if (!emailNorm.ok || !emailNorm.email) {
      return {
        ok: false,
        error: emailNorm.ok ? "Masukkan alamat email tujuan yang valid." : emailNorm.error,
      };
    }

    const service = getServiceRoleClient();
    const profiles = await lookupProfilesByEmails(service, [emailNorm.email]);
    const matched = profiles.get(emailNorm.email) || null;

    const payload: Record<string, unknown> = {
      user_id: matched?.id || null,
      recipient_email: emailNorm.email,
    };

    let { data: updated, error } = await service
      .from("certificates")
      .update(payload)
      .eq("id", certId)
      .select("template_id")
      .single();

    if (error && isMissingRecipientEmailColumnError(error)) {
      if (!matched) {
        return {
          ok: false,
          error:
            "Email ini belum pernah login ke website dan kolom recipient_email belum aktif di database. Jalankan file SQL 20261218100000_certificates_recipient_email_and_user_link.sql terlebih dahulu agar email dapat disimpan.",
        };
      }
      const retry = await service
        .from("certificates")
        .update({ user_id: matched.id })
        .eq("id", certId)
        .select("template_id")
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) return { ok: false, error: error.message };

    revalidateCertificatePaths(updated?.template_id);
    return {
      ok: true,
      linkedImmediately: Boolean(matched),
      linkedUserName: matched?.full_name || null,
      linkedUserEmail: matched?.email || null,
      recipientEmail: emailNorm.email,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal menautkan sertifikat ke akun user." };
  }
}

export async function swapCertificateNumbers(
  certIdA: string,
  certIdB: string
): Promise<{
  ok: boolean;
  swapped?: {
    aOldNumber: string;
    aNewNumber: string;
    aName: string;
    bOldNumber: string;
    bNewNumber: string;
    bName: string;
  };
  error?: string;
}> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certIdA) || !UUID_REGEX.test(certIdB)) {
      return { ok: false, error: "ID sertifikat yang dipilih tidak valid." };
    }
    if (certIdA === certIdB) {
      return { ok: false, error: "Pilih sertifikat lain yang berbeda untuk ditukar nomornya." };
    }

    const service = getServiceRoleClient();
    const { data: rows, error: fetchErr } = await service
      .from("certificates")
      .select("id, certificate_number, recipient_name, template_id")
      .in("id", [certIdA, certIdB]);

    if (fetchErr || !Array.isArray(rows) || rows.length < 2) {
      return {
        ok: false,
        error: fetchErr?.message || "Salah satu sertifikat tidak ditemukan di database.",
      };
    }

    const rowA = rows.find((r: { id: string }) => r.id === certIdA) as
      | {
          id: string;
          certificate_number: string;
          recipient_name: string;
          template_id?: string | null;
        }
      | undefined;
    const rowB = rows.find((r: { id: string }) => r.id === certIdB) as
      | {
          id: string;
          certificate_number: string;
          recipient_name: string;
          template_id?: string | null;
        }
      | undefined;

    if (!rowA || !rowB) {
      return { ok: false, error: "Data kedua sertifikat tidak lengkap." };
    }

    const numA = sanitizeCertificateText(rowA.certificate_number, 100);
    const numB = sanitizeCertificateText(rowB.certificate_number, 100);
    if (!numA || !numB) {
      return { ok: false, error: "Nomor sertifikat asal atau tujuan tidak valid." };
    }
    if (numA === numB) {
      return {
        ok: false,
        error: `Kedua sertifikat sudah memiliki nomor yang sama (${numA}).`,
      };
    }

    // Coba update langsung; jika DB punya unique constraint pada certificate_number, pakai temp marker + rollback aman
    const firstTryA = await service
      .from("certificates")
      .update({ certificate_number: numB })
      .eq("id", certIdA);

    if (firstTryA.error) {
      if (firstTryA.error.code === "23505") {
        const tempNum = `__SWAP_${certIdA.slice(0, 8)}_${Date.now().toString(36)}__`.slice(0, 95);
        const step1 = await service
          .from("certificates")
          .update({ certificate_number: tempNum })
          .eq("id", certIdA);
        if (step1.error) {
          return { ok: false, error: step1.error.message };
        }

        const step2 = await service
          .from("certificates")
          .update({ certificate_number: numA })
          .eq("id", certIdB);
        if (step2.error) {
          await service
            .from("certificates")
            .update({ certificate_number: numA })
            .eq("id", certIdA);
          return { ok: false, error: step2.error.message };
        }

        const step3 = await service
          .from("certificates")
          .update({ certificate_number: numB })
          .eq("id", certIdA);
        if (step3.error) {
          await service
            .from("certificates")
            .update({ certificate_number: numB })
            .eq("id", certIdB);
          await service
            .from("certificates")
            .update({ certificate_number: numA })
            .eq("id", certIdA);
          return { ok: false, error: step3.error.message };
        }
      } else {
        return { ok: false, error: firstTryA.error.message };
      }
    } else {
      const secondTryB = await service
        .from("certificates")
        .update({ certificate_number: numA })
        .eq("id", certIdB);
      if (secondTryB.error) {
        await service
          .from("certificates")
          .update({ certificate_number: numA })
          .eq("id", certIdA);
        return { ok: false, error: secondTryB.error.message };
      }
    }

    const touchedTpls = Array.from(
      new Set([rowA.template_id, rowB.template_id].filter((t): t is string => Boolean(t)))
    );
    for (const tplId of touchedTpls) {
      revalidateCertificatePaths(tplId);
    }
    if (touchedTpls.length === 0) {
      revalidateCertificatePaths();
    }

    return {
      ok: true,
      swapped: {
        aOldNumber: numA,
        aNewNumber: numB,
        aName: formatRecipientInlineSummary(rowA.recipient_name, { maxNames: 2 }),
        bOldNumber: numB,
        bNewNumber: numA,
        bName: formatRecipientInlineSummary(rowB.recipient_name, { maxNames: 2 }),
      },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal menukar nomor sertifikat." };
  }
}

export async function publishDraftCertificates(
  certIds: string[]
): Promise<{ ok: boolean; publishedCount: number; error?: string }> {
  try {
    await requireAdmin();
    const validIds = Array.from(
      new Set(
        (certIds || []).filter((id) => typeof id === "string" && UUID_REGEX.test(id))
      )
    ).slice(0, MAX_BATCH_RECIPIENTS);

    if (validIds.length === 0) {
      return { ok: false, publishedCount: 0, error: "Pilih minimal 1 draft sertifikat." };
    }

    const service = getServiceRoleClient();
    const nowIso = new Date().toISOString();
    const { data: updatedRows, error } = await service
      .from("certificates")
      .update({
        status: "issued",
        issued_at: nowIso,
        revoked_reason: null,
        revoked_at: null,
      })
      .in("id", validIds)
      .eq("status", "draft")
      .select("id, template_id");

    if (error) return { ok: false, publishedCount: 0, error: error.message };

    const rows = (updatedRows || []) as Array<{ id: string; template_id?: string | null }>;
    const touchedTemplates = Array.from(
      new Set(rows.map((r) => r.template_id).filter((t): t is string => Boolean(t)))
    );
    for (const tplId of touchedTemplates) {
      revalidateCertificatePaths(tplId);
    }
    if (touchedTemplates.length === 0) {
      revalidateCertificatePaths();
    }

    return { ok: true, publishedCount: rows.length };
  } catch (err: any) {
    return {
      ok: false,
      publishedCount: 0,
      error: err?.message || "Gagal mengirim draft sertifikat ke pendaftar.",
    };
  }
}

export async function setCertificateStatus(
  certId: string,
  status: CertificateStatus,
  reason?: string | null,
  options?: { unlinkFromUser?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certId)) {
      return { ok: false, error: "ID sertifikat tidak valid." };
    }
    if (status !== "draft" && status !== "issued" && status !== "revoked") {
      return { ok: false, error: "Status sertifikat tidak valid." };
    }

    const service = getServiceRoleClient();
    const cleanReason = reason ? sanitizeCertificateText(reason, 300) : null;
    const payload: Record<string, unknown> = {
      status,
      revoked_reason: status === "revoked" ? cleanReason || "Dicabut oleh admin." : null,
      revoked_at: status === "revoked" ? new Date().toISOString() : null,
    };
    if (status === "issued") {
      payload.issued_at = new Date().toISOString();
    }
    if (status === "revoked" && options?.unlinkFromUser) {
      payload.user_id = null;
      payload.recipient_email = null;
    }

    let { data: updated, error } = await service
      .from("certificates")
      .update(payload)
      .eq("id", certId)
      .select("template_id")
      .single();

    if (error && isMissingRecipientEmailColumnError(error)) {
      const { recipient_email: _omit, ...fallbackPayload } = payload;
      void _omit;
      const retry = await service
        .from("certificates")
        .update(fallbackPayload)
        .eq("id", certId)
        .select("template_id")
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) return { ok: false, error: error.message };

    revalidateCertificatePaths(updated?.template_id);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal mengubah status sertifikat." };
  }
}

export async function deleteCertificateRecord(
  certId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(certId)) {
      return { ok: false, error: "ID sertifikat tidak valid." };
    }
    const service = getServiceRoleClient();
    const { data: existing } = await service
      .from("certificates")
      .select("id, template_id, custom_file_url")
      .eq("id", certId)
      .maybeSingle();

    const { error } = await service.from("certificates").delete().eq("id", certId);
    if (error) return { ok: false, error: error.message };

    if (existing?.custom_file_url) {
      after(() => cleanupUnreferencedCertificateAssets([existing.custom_file_url]));
    }

    revalidateCertificatePaths(existing?.template_id);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal menghapus sertifikat." };
  }
}
