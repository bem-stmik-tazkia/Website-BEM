import { NextRequest, NextResponse, after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { sendAgendaFeedbackNotification } from "@/lib/telegram";
import { getAdminEventStatusLabel } from "@/lib/registration-validation";
import {
  checkRateLimit,
  createRateLimitResponse,
  getClientIp,
} from "@/lib/rateLimit";
import {
  canSubmitAgendaFeedback,
  computeFeedbackAggregateStats,
  isAgendaFeedbackWindowOpen,
  isMissingFeedbackSchemaError,
  sanitizeFeedbackText,
  validateFeedbackSubmission,
} from "@/lib/feedback-utils";
import type { AgendaKegiatan } from "@/types/agenda";
import type {
  AgendaFeedbackAggregate,
  FeedbackSource,
  StudentFeedbackRecord,
} from "@/types/feedback";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_FEEDBACK_PAYLOAD_BYTES = 8 * 1024; // 8 KB batas ketat payload body
const DUPLICATE_FEEDBACK_MSG =
  "Feedback hanya dapat dikirim 1 kali per akun dan tidak dapat diubah lagi.";

function withNoStoreHeaders(
  rateHeaders?: Record<string, string>
): Record<string, string> {
  return {
    ...(rateHeaders || {}),
    "Cache-Control": "private, no-store",
  };
}

export async function GET(request: NextRequest) {
  const agendaId = request.nextUrl.searchParams.get("agendaId")?.trim() || "";
  if (!UUID_REGEX.test(agendaId)) {
    return NextResponse.json(
      { error: "ID agenda tidak valid." },
      { status: 400, headers: withNoStoreHeaders() }
    );
  }

  try {
    // 1. Rate Limit per IP sebelum menyentuh DB/Auth (anti HTTP GET flood)
    const clientIp = getClientIp(request);
    const ipLimit = await checkRateLimit(`agenda_feedback_get_ip_${clientIp}`, {
      limit: 90,
      windowMs: 5 * 60 * 1000,
    });
    if (!ipLimit.success) {
      return createRateLimitResponse(
        "Terlalu banyak permintaan ke halaman evaluasi. Silakan tunggu sebentar.",
        ipLimit
      );
    }

    const supabase = await createClient();
    const service = getServiceRoleClient();

    // 2. Agregasi langsung di PostgreSQL lewat RPC agar ringan di bawah lonjakan trafik
    const [{ data: rpcData, error: rpcErr }, { data: authData }, { data: agendaRow }] =
      await Promise.all([
        service.rpc("get_agenda_feedback_summary", { p_agenda_id: agendaId }),
        supabase.auth.getUser(),
        service
          .from("agendas")
          .select("id, type, date, end_date, time_range, deadline, is_published")
          .eq("id", agendaId)
          .maybeSingle(),
      ]);

    let stats: AgendaFeedbackAggregate;
    if (rpcErr) {
      if (isMissingFeedbackSchemaError(rpcErr)) {
        // Fallback aman jika RPC summary belum terpasang namun tabel sudah ada
        const { data: ratingRows, error: aggErr } = await service
          .from("agenda_feedbacks")
          .select("rating")
          .eq("agenda_id", agendaId);

        if (aggErr) {
          if (isMissingFeedbackSchemaError(aggErr)) {
            return NextResponse.json(
              {
                schemaReady: false,
                stats: computeFeedbackAggregateStats([]),
                loggedIn: Boolean(authData?.user),
                myFeedback: null,
              },
              { headers: withNoStoreHeaders(ipLimit.headers) }
            );
          }
          console.warn("[api/agenda-feedbacks] GET fallback error:", aggErr.message);
          return NextResponse.json(
            { error: "Gagal memuat ringkasan rating kegiatan." },
            { status: 500, headers: withNoStoreHeaders(ipLimit.headers) }
          );
        }

        stats = computeFeedbackAggregateStats(
          (ratingRows || []) as Array<{ rating: number }>
        );
      } else {
        console.warn("[api/agenda-feedbacks] GET RPC error:", rpcErr.message);
        return NextResponse.json(
          { error: "Gagal memuat ringkasan rating kegiatan." },
          { status: 500, headers: withNoStoreHeaders(ipLimit.headers) }
        );
      }
    } else {
      const summary = (rpcData || {}) as {
        total_count?: number | string;
        average_rating?: number | string;
      };
      stats = {
        totalCount: Math.max(0, Number(summary.total_count) || 0),
        averageRating: Math.max(0, Number(summary.average_rating) || 0),
        ratingCounts: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      };
    }

    const user = authData?.user || null;
    const isVolunteerAgenda = agendaRow?.type === "volunteer";
    const windowOpen = agendaRow
      ? isAgendaFeedbackWindowOpen(agendaRow as AgendaKegiatan)
      : false;
    let myFeedback: Pick<
      StudentFeedbackRecord,
      | "id"
      | "agenda_id"
      | "template_id"
      | "certificate_id"
      | "application_id"
      | "user_id"
      | "rating"
      | "is_anonymous"
      | "role_label"
      | "source"
      | "created_at"
      | "updated_at"
    > | null = null;
    let canSubmit = false;
    if (user) {
      const [{ data: ownRow }, { data: acceptedApp }, { data: issuedCert }] = await Promise.all([
        service
          .from("agenda_feedbacks")
          .select(
            "id, agenda_id, template_id, certificate_id, application_id, user_id, rating, is_anonymous, role_label, source, created_at, updated_at"
          )
          .eq("agenda_id", agendaId)
          .eq("user_id", user.id)
          .maybeSingle(),
        service
          .from("volunteer_applications")
          .select("id")
          .eq("agenda_id", agendaId)
          .eq("user_id", user.id)
          .eq("status", "accepted")
          .limit(1)
          .maybeSingle(),
        service
          .from("certificates")
          .select("id")
          .eq("agenda_id", agendaId)
          .eq("user_id", user.id)
          .eq("status", "issued")
          .limit(1)
          .maybeSingle(),
      ]);
      if (ownRow) {
        myFeedback = ownRow as NonNullable<typeof myFeedback>;
      }
      if (!myFeedback && agendaRow) {
        canSubmit = canSubmitAgendaFeedback({
          agendaType: agendaRow.type,
          windowOpen,
          isAcceptedParticipant: Boolean(acceptedApp),
          hasEligibleCertificate: Boolean(issuedCert),
        });
      }
    }

    return NextResponse.json(
      {
        schemaReady: true,
        stats,
        loggedIn: Boolean(user),
        myFeedback,
        canSubmit,
        isVolunteerAgenda,
      },
      { headers: withNoStoreHeaders(ipLimit.headers) }
    );
  } catch (err) {
    console.error("[api/agenda-feedbacks] GET error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan memuat rating kegiatan." },
      { status: 500, headers: withNoStoreHeaders() }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // 1. Batasi ukuran header/payload sejak awal (anti payload amplification)
    const contentLengthHeader = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_FEEDBACK_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: "Ukuran payload terlalu besar." },
        { status: 413 }
      );
    }

    // 2. Rate limit per IP + circuit breaker global per menit SEBELUM Auth/DB berat
    const clientIp = getClientIp(request);
    const ipLimit = await checkRateLimit(`agenda_feedback_post_ip_${clientIp}`, {
      limit: 25,
      windowMs: 10 * 60 * 1000,
    });
    if (!ipLimit.success) {
      return createRateLimitResponse(
        "Terlalu banyak percobaan pengiriman feedback dari jaringan Anda. Silakan tunggu sebentar.",
        ipLimit
      );
    }

    const globalLimit = await checkRateLimit("agenda_feedback_global_min", {
      limit: 200,
      windowMs: 60 * 1000,
    });
    if (!globalLimit.success) {
      return createRateLimitResponse(
        "Sistem sedang menerima lonjakan masukan. Mohon tunggu 1 menit lalu coba kembali.",
        globalLimit
      );
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json(
        { error: "Silakan masuk terlebih dahulu untuk mengirim pendapat & saran." },
        { status: 401, headers: ipLimit.headers }
      );
    }

    // 3. Rate limit ketat per akun pengguna
    const rateLimit = await checkRateLimit(`agenda_feedback_user_${user.id}`, {
      limit: 10,
      windowMs: 10 * 60 * 1000,
    });
    if (!rateLimit.success) {
      return createRateLimitResponse(
        "Terlalu banyak pengiriman feedback. Silakan tunggu sebentar.",
        rateLimit
      );
    }

    let rawText = "";
    try {
      rawText = await request.text();
    } catch {
      return NextResponse.json(
        { error: "Gagal membaca data payload." },
        { status: 400, headers: rateLimit.headers }
      );
    }

    if (Buffer.byteLength(rawText, "utf8") > MAX_FEEDBACK_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: "Ukuran payload melebihi batas maksimal 8 KB." },
        { status: 413, headers: rateLimit.headers }
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid object");
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Format payload tidak valid." },
        { status: 400, headers: rateLimit.headers }
      );
    }

    const validation = validateFeedbackSubmission({
      rating: body.rating,
      comment: body.comment,
      suggestion: body.suggestion,
    });
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: 400, headers: rateLimit.headers }
      );
    }

    const rawAgendaId =
      typeof body.agendaId === "string" && UUID_REGEX.test(body.agendaId.trim())
        ? body.agendaId.trim()
        : null;
    const rawCertificateId =
      typeof body.certificateId === "string" && UUID_REGEX.test(body.certificateId.trim())
        ? body.certificateId.trim()
        : null;
    const rawApplicationId =
      typeof body.applicationId === "string" && UUID_REGEX.test(body.applicationId.trim())
        ? body.applicationId.trim()
        : null;
    const isAnonymous = Boolean(body.isAnonymous);

    const requestedSource: FeedbackSource =
      body.source === "certificate" || body.source === "registration"
        ? body.source
        : "agenda";

    const service = getServiceRoleClient();

    let resolvedAgendaId: string | null = null;
    let resolvedTemplateId: string | null = null;
    let resolvedCertificateId: string | null = null;
    let resolvedApplicationId: string | null = null;
    let derivedRoleLabel: string | null = null;
    let certRecipientName: string | null = null;
    let resolvedActivityTitle = "";
    let resolvedIsDokumentasi = false;

    if (rawCertificateId) {
      const { data: cert } = await service
        .from("certificates")
        .select("id, user_id, agenda_id, template_id, application_id, role_title, recipient_name, status")
        .eq("id", rawCertificateId)
        .maybeSingle();

      if (!cert || cert.user_id !== user.id) {
        return NextResponse.json(
          { error: "Sertifikat tidak ditemukan atau bukan milik akun Anda." },
          { status: 403, headers: rateLimit.headers }
        );
      }
      if (cert.status === "revoked") {
        return NextResponse.json(
          { error: "Sertifikat sedang dicabut sehingga tidak dapat diklaim." },
          { status: 403, headers: rateLimit.headers }
        );
      }
      if (cert.status === "draft") {
        return NextResponse.json(
          { error: "Sertifikat belum diterbitkan oleh admin." },
          { status: 403, headers: rateLimit.headers }
        );
      }

      resolvedCertificateId = cert.id;
      resolvedAgendaId = cert.agenda_id || null;
      resolvedTemplateId = cert.template_id || null;
      resolvedApplicationId = cert.application_id || null;
      derivedRoleLabel = cert.role_title || null;
      certRecipientName = cert.recipient_name || null;
    } else if (rawApplicationId) {
      const { data: app } = await service
        .from("volunteer_applications")
        .select("id, agenda_id, user_id, item_name, status")
        .eq("id", rawApplicationId)
        .maybeSingle();

      if (!app || app.user_id !== user.id) {
        return NextResponse.json(
          { error: "Pendaftaran kegiatan tidak ditemukan untuk akun Anda." },
          { status: 403, headers: rateLimit.headers }
        );
      }

      resolvedApplicationId = app.id;
      resolvedAgendaId = app.agenda_id || null;
      if (!derivedRoleLabel) {
        derivedRoleLabel = app.item_name?.trim() || "Pendaftar Kegiatan";
      }
    } else {
      // Tanpa sertifikat atau pendaftaran terverifikasi, hanya izinkan feedback untuk agenda publik
      resolvedAgendaId = rawAgendaId;
    }

    if (!resolvedAgendaId && !resolvedCertificateId) {
      return NextResponse.json(
        { error: "Target kegiatan atau sertifikat yang valid wajib dipilih." },
        { status: 400, headers: rateLimit.headers }
      );
    }

    if (resolvedAgendaId) {
      const { data: agendaRow } = await service
        .from("agendas")
        .select("id, title, type, date, end_date, time_range, deadline, is_published")
        .eq("id", resolvedAgendaId)
        .maybeSingle();

      if (agendaRow?.title) {
        resolvedActivityTitle = agendaRow.title;
        const statusLabel = getAdminEventStatusLabel(agendaRow as AgendaKegiatan);
        resolvedIsDokumentasi =
          agendaRow.type === "dokumentasi" ||
          ((agendaRow.type === "event" || agendaRow.type === "lomba") &&
            (statusLabel === "Selesai" || statusLabel === "Live"));
      }

      if (!agendaRow || !agendaRow.is_published) {
        if (!resolvedCertificateId) {
          return NextResponse.json(
            { error: "Kegiatan tidak ditemukan atau belum dipublikasikan." },
            { status: 404, headers: rateLimit.headers }
          );
        }
      } else if (!resolvedCertificateId) {
        // Event/lomba/dokumentasi: terbuka saat acara berjalan/selesai (atau peserta diterima / pemilik sertifikat).
        // Volunteer: khusus panitia/volunteer berstatus diterima atau penerima sertifikat terkait.
        const windowOpen = isAgendaFeedbackWindowOpen(agendaRow as AgendaKegiatan);
        const needParticipantCheck =
          agendaRow.type === "volunteer" || !windowOpen;

        let isAcceptedParticipant = false;
        let hasIssuedCertificate = false;

        if (needParticipantCheck) {
          const [{ data: acceptedApp }, { data: issuedCert }] = await Promise.all([
            service
              .from("volunteer_applications")
              .select("id, item_name")
              .eq("agenda_id", resolvedAgendaId)
              .eq("user_id", user.id)
              .eq("status", "accepted")
              .limit(1)
              .maybeSingle(),
            service
              .from("certificates")
              .select("id")
              .eq("agenda_id", resolvedAgendaId)
              .eq("user_id", user.id)
              .eq("status", "issued")
              .limit(1)
              .maybeSingle(),
          ]);

          isAcceptedParticipant = Boolean(acceptedApp);
          hasIssuedCertificate = Boolean(issuedCert);

          if (acceptedApp) {
            if (!resolvedApplicationId) resolvedApplicationId = acceptedApp.id;
            if (!derivedRoleLabel) {
              derivedRoleLabel = acceptedApp.item_name?.trim() || "Peserta Diterima";
            }
          }
        }

        const eligible = canSubmitAgendaFeedback({
          agendaType: agendaRow.type,
          windowOpen,
          isAcceptedParticipant,
          hasEligibleCertificate: hasIssuedCertificate,
        });

        if (!eligible) {
          return NextResponse.json(
            {
              error:
                agendaRow.type === "volunteer"
                  ? "Evaluasi program volunteer hanya terbuka untuk panitia atau volunteer yang diterima pada kegiatan ini."
                  : "Feedback acara baru dibuka ketika kegiatan sedang berlangsung atau setelah acara selesai.",
            },
            { status: 403, headers: rateLimit.headers }
          );
        }
      }
    }

    if (resolvedAgendaId && !derivedRoleLabel) {
      const { data: ownApp } = await service
        .from("volunteer_applications")
        .select("id, item_name, status")
        .eq("agenda_id", resolvedAgendaId)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (ownApp) {
        if (!resolvedApplicationId) resolvedApplicationId = ownApp.id;
        derivedRoleLabel =
          ownApp.item_name?.trim() ||
          (ownApp.status === "accepted" ? "Peserta Diterima" : "Pendaftar Lomba/Kegiatan");
      }
    }

    const { data: profile } = await service
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle();

    const fallbackUserName =
      profile?.full_name ||
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.name as string | undefined) ||
      certRecipientName ||
      user.email?.split("@")[0] ||
      "Mahasiswa";

    const cleanReviewerName = isAnonymous
      ? null
      : sanitizeFeedbackText(fallbackUserName, 120) || "Mahasiswa";

    const resolvedSource: FeedbackSource = resolvedCertificateId
      ? "certificate"
      : rawApplicationId && resolvedApplicationId
        ? "registration"
        : requestedSource === "registration" && resolvedApplicationId
          ? "registration"
          : "agenda";

    const payload = {
      agenda_id: resolvedAgendaId,
      template_id: resolvedTemplateId,
      certificate_id: resolvedCertificateId,
      application_id: resolvedApplicationId,
      user_id: user.id,
      rating: validation.rating,
      comment: validation.comment,
      suggestion: validation.suggestion,
      is_anonymous: isAnonymous,
      reviewer_name: cleanReviewerName,
      role_label:
        sanitizeFeedbackText(
          derivedRoleLabel ||
            (typeof body.roleLabel === "string" ? body.roleLabel : "Pengunjung Login"),
          120
        ) || "Pengunjung Login",
      source: resolvedSource,
    };

    // Cari baris existing agar 1 user tetap hanya 1 feedback per acara / per sertifikat mandiri
    let existingId: string | null = null;
    if (resolvedAgendaId) {
      const { data: existing } = await service
        .from("agenda_feedbacks")
        .select("id")
        .eq("agenda_id", resolvedAgendaId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (existing?.id) existingId = existing.id;
    } else if (resolvedCertificateId) {
      const { data: existing } = await service
        .from("agenda_feedbacks")
        .select("id")
        .eq("certificate_id", resolvedCertificateId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (existing?.id) existingId = existing.id;
    }

    // Wajib 1 feedback permanen per acara / per sertifikat mandiri (tidak boleh edit/timpa)
    if (existingId) {
      return NextResponse.json(
        { error: DUPLICATE_FEEDBACK_MSG },
        { status: 409, headers: rateLimit.headers }
      );
    }

    const { data: inserted, error: insErr } = await service
      .from("agenda_feedbacks")
      .insert([payload])
      .select(
        "id, agenda_id, template_id, certificate_id, application_id, user_id, rating, comment, suggestion, is_anonymous, role_label, source, created_at, updated_at"
      )
      .single();

    if (insErr) {
      if (insErr.code === "23505") {
        return NextResponse.json(
          { error: DUPLICATE_FEEDBACK_MSG },
          { status: 409, headers: rateLimit.headers }
        );
      }
      if (isMissingFeedbackSchemaError(insErr)) {
        return NextResponse.json(
          {
            error:
              "Tabel database feedback belum dijalankan. Hubungi admin untuk menjalankan migrasi SQL.",
          },
          { status: 503, headers: rateLimit.headers }
        );
      }
      return NextResponse.json(
        { error: insErr.message || "Gagal menyimpan feedback." },
        { status: 500, headers: rateLimit.headers }
      );
    }

    const savedRow = inserted as StudentFeedbackRecord;

    try {
      revalidatePath("/[locale]/dashboard/sertifikat", "page");
      revalidatePath("/[locale]/dashboard/kegiatan", "page");
      revalidatePath("/admin");
      revalidatePath("/admin/sertifikat");
      if (resolvedTemplateId) revalidatePath(`/admin/sertifikat/${resolvedTemplateId}`);
      if (resolvedAgendaId) revalidatePath(`/admin/kegiatan/${resolvedAgendaId}/feedback`);
    } catch {
      // ignore revalidate exceptions in route handler
    }

    // Kirim notifikasi internal Telegram di background setelah respons cepat terkirim
    after(async () => {
      try {
        let activityTitle = resolvedActivityTitle;
        if (!activityTitle && resolvedTemplateId) {
          const { data: tpl } = await service
            .from("certificate_templates")
            .select("title")
            .eq("id", resolvedTemplateId)
            .maybeSingle();
          if (tpl?.title) activityTitle = tpl.title;
        }

        const teleRes = await sendAgendaFeedbackNotification({
          agendaId: resolvedAgendaId,
          templateId: resolvedTemplateId,
          activityTitle: activityTitle || "Kegiatan BEM",
          rating: payload.rating,
          comment: payload.comment,
          suggestion: payload.suggestion,
          senderName: isAnonymous ? "Anonim" : payload.reviewer_name || "Mahasiswa",
          roleLabel: payload.role_label,
          source: payload.source,
          isDokumentasi: resolvedIsDokumentasi,
        });
        if (!teleRes.ok && teleRes.error) {
          console.warn("[api/agenda-feedbacks] Telegram notify info:", teleRes.error);
        }
      } catch (bgErr) {
        console.warn("[api/agenda-feedbacks] Background Telegram notify error:", bgErr);
      }
    });

    return NextResponse.json(
      { ok: true, feedback: savedRow },
      { headers: rateLimit.headers }
    );
  } catch (err) {
    console.error("[api/agenda-feedbacks] POST error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan saat menyimpan pendapat dan saran." },
      { status: 500 }
    );
  }
}
