import { NextResponse, after } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { checkUserIsAdmin, getServiceRoleClient } from "@/lib/auth";
import { createClient } from "@/utils/supabase/server";
import { getClientIp, checkRateLimit, createRateLimitResponse } from "@/lib/rateLimit";
import { sendVolunteerAppliedNotification } from "@/lib/telegram";
import {
  hasAnyFormQuestions,
  isDeadlinePassedJakarta,
  isHostnameAllowed,
  isRegistrationNotYetOpenJakarta,
  validateItemSelection,
  validateMultiItemRegistrationResponses,
  validateRegistrationResponses,
} from "@/lib/registration-validation";
import {
  formatRepeaterValueText,
  getRepeaterSubFields,
  isMissingColumnError,
} from "@/lib/registration-utils";
import type { DynamicFormField } from "@/types/agenda";
import { getLocaleFromRequest, getPublicApiMessage } from "@/lib/public-api-i18n";

export { isHostnameAllowed };

const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY;

// Skema dasar request pendaftaran
const requestSchema = z.object({
  agendaId: z.string().uuid(),
  itemId: z.string().uuid().optional(),
  itemIds: z.array(z.string().uuid()).max(20).optional(),
  turnstileToken: z.string().min(1),
  locale: z.string().max(16).optional(),
  responses: z.record(z.string(), z.string()).refine(
    (obj) => Object.keys(obj).length <= 80
  ),
});

export async function POST(req: Request) {
  const headerLocale = getLocaleFromRequest(req);
  try {
    // 1. Rate Limiting Cadangan Longgar per IP (untuk proteksi awal / shared campus Wi-Fi)
    const clientIp = getClientIp(req);
    const ipRateLimitResult = await checkRateLimit(`volunteer_apply_ip_${clientIp}`, {
      limit: 30,
      windowMs: 10 * 60 * 1000,
    });

    if (!ipRateLimitResult.success) {
      return createRateLimitResponse(
        getPublicApiMessage(headerLocale, "applyRateLimit"),
        ipRateLimitResult
      );
    }

    // 2. Parse & Validasi Dasar Request Body
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: getPublicApiMessage(headerLocale, "invalidJson") },
        { status: 400, headers: ipRateLimitResult.headers }
      );
    }

    const explicitLocale =
      rawBody && typeof rawBody === "object" && "locale" in rawBody && typeof (rawBody as any).locale === "string"
        ? (rawBody as any).locale
        : null;
    const locale = getLocaleFromRequest(req, explicitLocale);

    // 2b. Verifikasi sesi login (wajib) & Rate Limit ketat per user.id (5 per 10 menit)
    const supabaseAuth = await createClient();
    const {
      data: { user: authUser },
    } = await supabaseAuth.auth.getUser();

    if (!authUser) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "loginRequired") },
        { status: 401, headers: ipRateLimitResult.headers }
      );
    }

    if (await checkUserIsAdmin(supabaseAuth, authUser.id)) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "adminCannotApply") },
        { status: 403, headers: ipRateLimitResult.headers }
      );
    }

    const rateLimitResult = await checkRateLimit(`volunteer_apply_user_${authUser.id}`, {
      limit: 5,
      windowMs: 10 * 60 * 1000,
    });

    if (!rateLimitResult.success) {
      return createRateLimitResponse(
        getPublicApiMessage(locale, "applyRateLimit"),
        rateLimitResult
      );
    }

    const parseResult = requestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "invalidApplyData") },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    const { agendaId, itemId, itemIds, responses, turnstileToken } = parseResult.data;
    const requestedItemIds = Array.from(
      new Set([...(itemIds || []), ...(itemId ? [itemId] : [])].filter(Boolean))
    );

    // 3. Verifikasi Cloudflare Turnstile Captcha (GAGAL TERTUTUP / FAIL-CLOSED)
    if (!TURNSTILE_SECRET_KEY) {
      console.error("[volunteer/apply] TURNSTILE_SECRET_KEY belum dikonfigurasi di server.");
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "captchaUnavailable") },
        { status: 500, headers: rateLimitResult.headers }
      );
    }

    const formData = new URLSearchParams();
    formData.append("secret", TURNSTILE_SECRET_KEY);
    formData.append("response", turnstileToken);
    if (clientIp && clientIp !== "unknown-ip" && clientIp !== "127.0.0.1") {
      formData.append("remoteip", clientIp);
    }

    let outcome: any;
    try {
      const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body: formData,
      });
      outcome = await verifyRes.json();
    } catch (fetchErr) {
      console.error("[volunteer/apply] Gagal menghubungi Turnstile siteverify:", fetchErr);
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "captchaVerifyError") },
        { status: 502, headers: rateLimitResult.headers }
      );
    }

    if (!outcome?.success) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "captchaFailed") },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    // 4. Ambil Definisi Form, Sub-Item, & Status Agenda dari Database Server
    const supabaseAdmin = getServiceRoleClient();

    let { data: agenda, error: agendaError } = await supabaseAdmin
      .from("agendas")
      .select("id, title, slug, is_published, registration_open_at, deadline, form_schema, type, max_participants, allow_multiple_items, require_login")
      .eq("id", agendaId)
      .maybeSingle();

    if (agendaError && isMissingColumnError(agendaError, "registration_open_at")) {
      const legacy = await supabaseAdmin
        .from("agendas")
        .select("id, title, slug, is_published, deadline, form_schema, type, max_participants, allow_multiple_items, require_login")
        .eq("id", agendaId)
        .maybeSingle();
      agenda = legacy.data ? { ...legacy.data, registration_open_at: null } : null;
      agendaError = legacy.error;
    }

    if (agendaError) {
      console.error("[volunteer/apply] Error reading agenda:", agendaError.message);
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "internalServerError") },
        { status: 500, headers: rateLimitResult.headers }
      );
    }

    if (!agenda) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "agendaNotFound") },
        { status: 404, headers: rateLimitResult.headers }
      );
    }

    if (!agenda.is_published) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "agendaNotPublished") },
        { status: 403, headers: rateLimitResult.headers }
      );
    }

    const formSchema: DynamicFormField[] = Array.isArray(agenda.form_schema)
      ? agenda.form_schema
      : [];

    // Ambil sub-items (posisi / cabang lomba) beserta extra_fields jika tersedia
    const { data: agendaItems, error: itemsError } = await supabaseAdmin
      .from("agenda_items")
      .select("id, name, quota, extra_fields")
      .eq("agenda_id", agendaId)
      .order("sort_order", { ascending: true });

    if (itemsError) {
      console.error("[volunteer/apply] Error reading agenda_items:", itemsError.message);
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "itemsCheckFailed") },
        { status: 500, headers: rateLimitResult.headers }
      );
    }

    const items = (agendaItems || []) as Array<{
      id: string;
      name: string;
      quota: number | null;
      extra_fields?: DynamicFormField[] | null;
    }>;

    if (!hasAnyFormQuestions(formSchema, items)) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "noRegistrationForm") },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    if (isRegistrationNotYetOpenJakarta(agenda.registration_open_at)) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "registrationNotOpenYet") },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    if (isDeadlinePassedJakarta(agenda.deadline)) {
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "registrationClosed") },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    const selectionValidation = validateItemSelection({
      agendaType: agenda.type,
      allowMultipleItems: agenda.allow_multiple_items,
      availableItems: items,
      requestedItemIds,
      locale,
    });
    if (!selectionValidation.valid) {
      return NextResponse.json(
        { error: selectionValidation.error },
        { status: 400, headers: rateLimitResult.headers }
      );
    }

    const selectedItems = items.filter((it) =>
      selectionValidation.selectedItemIds.includes(it.id)
    );

    // 5. Validasi Responses Terhadap Form Utama + Pertanyaan Khusus Item Terpilih
    let extractedPortofolioUrl: string | null = null;
    let responsesByItem: Record<string, Record<string, string>> | null = null;
    let formattedFieldsForTelegram: Array<{ label: string; value: string }> = [];

    if (selectedItems.length > 0) {
      const multiCheck = validateMultiItemRegistrationResponses({
        commonSchema: formSchema,
        selectedItems,
        responses,
        locale,
        agendaId,
        userId: authUser?.id ?? null,
      });
      if (!multiCheck.valid) {
        return NextResponse.json(
          { error: multiCheck.error },
          { status: 400, headers: rateLimitResult.headers }
        );
      }
      responsesByItem = multiCheck.responsesByItem;
      extractedPortofolioUrl = multiCheck.extractedPortofolioUrl;
      formattedFieldsForTelegram = multiCheck.mergedFieldsForSummary;
    } else {
      const singleCheck = validateRegistrationResponses(formSchema, responses, locale, {
        agendaId,
        userId: authUser?.id ?? null,
      });
      if (!singleCheck.valid) {
        return NextResponse.json(
          { error: singleCheck.error },
          { status: 400, headers: rateLimitResult.headers }
        );
      }
      extractedPortofolioUrl = singleCheck.extractedPortofolioUrl;
      formattedFieldsForTelegram = formSchema
        .filter((f) => f.type !== "info_image")
        .map((field) => {
          const raw = typeof responses[field.id] === "string" ? responses[field.id].trim() : "";
          return {
            label: field.label,
            value:
              field.type === "repeater"
                ? formatRepeaterValueText(raw, getRepeaterSubFields(field))
                : raw,
          };
        });
    }

    // 6. Simpan Pendaftaran Secara Atomik (Lock Kuota via RPC lewat service_role setelah sesi & form terverifikasi)
    const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc(
      "submit_agenda_registration",
      {
        p_agenda_id: agendaId,
        p_item_ids:
          selectionValidation.selectedItemIds.length > 0
            ? selectionValidation.selectedItemIds
            : null,
        p_responses: responses,
        p_portofolio_url: extractedPortofolioUrl,
        p_batch_id: null,
        p_responses_by_item: responsesByItem,
        p_user_id: authUser.id,
        p_applicant_email: authUser.email || null,
        p_status: "pending",
      }
    );

    if (rpcError) {
      const msg = rpcError.message || "";
      if (msg.includes("LOGIN_REQUIRED")) {
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "loginRequired") },
          { status: 401, headers: rateLimitResult.headers }
        );
      }
      if (msg.includes("ALREADY_APPLIED:")) {
        const appliedTarget = msg.split("ALREADY_APPLIED:")[1]?.trim() || agenda.title;
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "alreadyApplied", { target: appliedTarget }) },
          { status: 409, headers: rateLimitResult.headers }
        );
      }
      if (msg.includes("QUOTA_FULL:")) {
        const fullTarget = msg.split("QUOTA_FULL:")[1]?.trim() || agenda.title;
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "quotaFull", { target: fullTarget }) },
          { status: 409, headers: rateLimitResult.headers }
        );
      }
      if (msg.includes("REGISTRATION_NOT_OPEN")) {
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "registrationNotOpenYet") },
          { status: 400, headers: rateLimitResult.headers }
        );
      }
      if (msg.includes("DEADLINE_PASSED")) {
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "registrationClosed") },
          { status: 400, headers: rateLimitResult.headers }
        );
      }
      if (
        msg.includes("ITEM_REQUIRED") ||
        msg.includes("INVALID_ITEM") ||
        msg.includes("MULTIPLE_ITEMS_NOT_ALLOWED")
      ) {
        return NextResponse.json(
          { error: getPublicApiMessage(locale, "invalidItemChoice") },
          { status: 400, headers: rateLimitResult.headers }
        );
      }

      console.error("[volunteer/apply] RPC submit_agenda_registration error:", msg);
      return NextResponse.json(
        { error: getPublicApiMessage(locale, "saveApplyFailed") },
        { status: 500, headers: rateLimitResult.headers }
      );
    }

    const itemNames: string[] = Array.isArray(rpcResult?.item_names)
      ? rpcResult.item_names
      : [];
    const totalAccepted: number | undefined =
      typeof rpcResult?.total_accepted === "number" ? rpcResult.total_accepted : undefined;

    // Segarkan cache halaman publik & kuota
    revalidateTag("agenda", "max");
    revalidatePath("/agenda");
    revalidatePath("/[locale]/agenda", "page");
    revalidatePath(`/[locale]/agenda/${agendaId}`, "page");
    if (agenda.slug) {
      revalidatePath(`/[locale]/agenda/${agenda.slug}`, "page");
    }
    revalidatePath("/admin/kegiatan");
    revalidatePath(`/admin/kegiatan/${agendaId}/pendaftar`);

    // 7. Kirim notifikasi teknis ke Telegram internal pengurus secara non-blocking setelah respons dikirim
    after(async () => {
      try {
        await sendVolunteerAppliedNotification({
          agendaId: agenda.id,
          agendaTitle: agenda.title || "Kegiatan BEM",
          agendaType: agenda.type,
          selectedItems: itemNames,
          fields: formattedFieldsForTelegram,
          totalParticipants: totalAccepted,
        });
      } catch (teleErr) {
        console.warn("[volunteer/apply] Gagal mengirim notif Telegram:", teleErr);
      }
    });

    return NextResponse.json(
      {
        success: true,
        message: getPublicApiMessage(locale, "applySuccess"),
        selectedItems: itemNames,
      },
      { status: 201, headers: rateLimitResult.headers }
    );
  } catch (err: any) {
    console.error("[volunteer/apply] Unexpected error:", err);
    return NextResponse.json(
      { error: getPublicApiMessage(headerLocale, "internalServerError") },
      { status: 500 }
    );
  }
}
