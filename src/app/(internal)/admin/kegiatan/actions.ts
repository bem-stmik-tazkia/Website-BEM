"use server";

import { createClient } from "@/utils/supabase/server";
import { requireAdmin, getServiceRoleClient } from "@/lib/auth";
import { after } from "next/server";
import { revalidateAgendaCaches } from "@/lib/cache-revalidation";
import {
  cleanupUnreferencedRegistrationPrivatePaths,
  scheduleUnreferencedPublicImageCleanup,
} from "@/lib/storage-cleanup";
import { AgendaItemInput, AgendaKegiatan, ApplicationStatus, DynamicFormField, KegiatanFormInput } from "@/types/agenda";
import { sendDiscordKegiatanNotification } from "@/lib/discord";
import { sendVolunteerModeratedNotification } from "@/lib/telegram";
import { enrichAgendasWithItemsAndCounts } from "@/lib/agenda-items-server";
import {
  buildBaseAgendaSlug,
  formatAgendaSaveErrorMessage,
  getSafeHttpsUrl,
  isMissingColumnError,
  isRegistrationPrivatePath,
  parseDeadlineInstant,
  parsePositiveQuota,
  parseRegistrationOpenInstant,
} from "@/lib/registration-utils";
import {
  hasAnyFormQuestions,
  isRegistrationWindowValid,
  sanitizeFormFields,
  validateAdminEditedResponses,
} from "@/lib/registration-validation";
import type { SupabaseServerClient } from "@/lib/auth";
import { DEFAULT_POSTERS, isDefaultPosterPath } from "@/lib/default-posters";
import {
  normalizeSlotQuotaRules,
  syncSlotRuleFields,
  validateSlotReleaseWindow,
} from "@/lib/slot-quota";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAdminWriteClient(fallbackClient: SupabaseServerClient) {
  try {
    return getServiceRoleClient();
  } catch {
    return fallbackClient;
  }
}

async function resolveUniqueAgendaSlug(
  supabase: SupabaseServerClient,
  baseSlug: string,
  excludeId?: string
): Promise<string> {
  let candidate = baseSlug;
  for (let attempt = 0; attempt < 5; attempt++) {
    let q = supabase.from("agendas").select("id").eq("slug", candidate);
    if (excludeId) {
      q = q.neq("id", excludeId);
    }
    const { data, error } = await q.maybeSingle();
    if (error || !data) {
      return candidate;
    }
    candidate = `${baseSlug}-${attempt + 2}`;
  }
  return `${baseSlug}-${Date.now().toString(36)}`;
}

function revalidateAllAgendaPaths(agendaId?: string, slug?: string | null) {
  revalidateAgendaCaches({
    fromServerAction: true,
    agendaId,
    slug,
  });
}

function revalidateVolunteerApplicationPaths(agendaId: string) {
  revalidateAgendaCaches({
    fromServerAction: true,
    agendaId,
    includeDashboard: true,
  });
}

export async function getKegiatans() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agendas")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching kegiatans:", error.message || error, JSON.stringify(error));
    return [];
  }

  return enrichAgendasWithItemsAndCounts((data || []) as AgendaKegiatan[]);
}

export async function getKegiatanById(idOrSlug: string) {
  const supabase = await createClient();

  const isUuid = UUID_REGEX.test(idOrSlug);

  let query = supabase.from("agendas").select("*");
  if (isUuid) {
    query = query.eq("id", idOrSlug);
  } else {
    query = query.eq("slug", idOrSlug);
  }

  const { data, error } = await query.maybeSingle();

  if (error) {
    console.error("Error fetching kegiatan by id/slug:", error);
    return null;
  }

  if (!data) return null;
  const [enriched] = await enrichAgendasWithItemsAndCounts([data as AgendaKegiatan]);
  return enriched;
}

async function syncAgendaItems(
  agendaId: string,
  incomingItems: AgendaItemInput[],
  fallbackClient: SupabaseServerClient
) {
  const dbClient = getAdminWriteClient(fallbackClient);

  const normalized = incomingItems
    .map((item, idx) => {
      const quotaRules = normalizeSlotQuotaRules(item.quota_rules);
      const cleanExtra = syncSlotRuleFields(sanitizeFormFields(item.extra_fields), quotaRules);
      return {
        id: item.id && UUID_REGEX.test(item.id) ? item.id : undefined,
        name: (item.name || "").trim(),
        description: item.description?.trim() || null,
        quota: parsePositiveQuota(item.quota),
        participant_type: item.participant_type === "tim" ? "tim" : "individu",
        rulebook_url: getSafeHttpsUrl(item.rulebook_url)?.href || null,
        extra_fields: cleanExtra,
        quota_rules: quotaRules?.enabled ? quotaRules : null,
        sort_order: idx,
      };
    })
    .filter((item) => item.name.length > 0);

  const { data: existingRows, error: fetchErr } = await dbClient
    .from("agenda_items")
    .select("id")
    .eq("agenda_id", agendaId);

  if (fetchErr) {
    // Jika tabel belum dibuat di DB, lewati secara elegan hanya bila memang tidak ada items baru
    if (normalized.length === 0) return;
    throw new Error(
      `Gagal membaca sub-item kegiatan (pastikan migrasi SQL sudah dijalankan): ${fetchErr.message}`
    );
  }

  const existingIds = new Set((existingRows || []).map((r: { id: string }) => r.id));
  const keepIds = new Set(
    normalized.map((i) => i.id).filter((id): id is string => Boolean(id && existingIds.has(id)))
  );

  // Hapus item yang sudah dihapus oleh admin di form
  const toDelete = Array.from(existingIds).filter((id) => !keepIds.has(id));
  if (toDelete.length > 0) {
    const { error: delErr } = await dbClient
      .from("agenda_items")
      .delete()
      .eq("agenda_id", agendaId)
      .in("id", toDelete);
    if (delErr) throw new Error(delErr.message);
  }

  const hasAnyExtraFields = normalized.some((item) => item.extra_fields.length > 0);
  const hasAnyQuotaRules = normalized.some((item) => Boolean(item.quota_rules?.enabled));

  // Update item yang sudah ada
  for (const item of normalized) {
    if (item.id && existingIds.has(item.id)) {
      const baseUpdate = {
        name: item.name,
        description: item.description,
        quota: item.quota,
        participant_type: item.participant_type,
        rulebook_url: item.rulebook_url,
        sort_order: item.sort_order,
        updated_at: new Date().toISOString(),
      };
      let { error: updErr } = await dbClient
        .from("agenda_items")
        .update({
          ...baseUpdate,
          extra_fields: item.extra_fields,
          quota_rules: item.quota_rules,
        })
        .eq("id", item.id)
        .eq("agenda_id", agendaId);

      if (updErr && isMissingColumnError(updErr, "quota_rules") && !hasAnyQuotaRules) {
        const retry = await dbClient
          .from("agenda_items")
          .update({ ...baseUpdate, extra_fields: item.extra_fields })
          .eq("id", item.id)
          .eq("agenda_id", agendaId);
        updErr = retry.error;
      }

      if (updErr && isMissingColumnError(updErr, "extra_fields") && !hasAnyExtraFields) {
        const retry = await dbClient
          .from("agenda_items")
          .update(baseUpdate)
          .eq("id", item.id)
          .eq("agenda_id", agendaId);
        updErr = retry.error;
      }

      if (updErr) throw new Error(updErr.message);
    }
  }

  // Insert item baru
  const toInsert = normalized
    .filter((item) => !item.id || !existingIds.has(item.id))
    .map((item) => ({
      agenda_id: agendaId,
      name: item.name,
      description: item.description,
      quota: item.quota,
      participant_type: item.participant_type,
      rulebook_url: item.rulebook_url,
      extra_fields: item.extra_fields,
      quota_rules: item.quota_rules,
      sort_order: item.sort_order,
    }));

  if (toInsert.length > 0) {
    let { error: insErr } = await dbClient.from("agenda_items").insert(toInsert);
    if (insErr && isMissingColumnError(insErr, "quota_rules") && !hasAnyQuotaRules) {
      const withoutRules = toInsert.map((row) => ({
        agenda_id: row.agenda_id,
        name: row.name,
        description: row.description,
        quota: row.quota,
        participant_type: row.participant_type,
        rulebook_url: row.rulebook_url,
        extra_fields: row.extra_fields,
        sort_order: row.sort_order,
      }));
      const retry = await dbClient.from("agenda_items").insert(withoutRules);
      insErr = retry.error;
    }
    if (insErr && isMissingColumnError(insErr, "extra_fields") && !hasAnyExtraFields) {
      const legacyInsert = toInsert.map((row) => ({
        agenda_id: row.agenda_id,
        name: row.name,
        description: row.description,
        quota: row.quota,
        participant_type: row.participant_type,
        rulebook_url: row.rulebook_url,
        sort_order: row.sort_order,
      }));
      const retry = await dbClient.from("agenda_items").insert(legacyInsert);
      insErr = retry.error;
    }
    if (insErr) throw new Error(insErr.message);
  }
}

export async function saveKegiatan(
  data: KegiatanFormInput,
  options?: { sendDiscord?: boolean }
): Promise<
  | {
      ok: true;
      data: AgendaKegiatan | null;
      discord: { ok: boolean; channel?: string; error?: string } | null;
    }
  | { ok: false; error: string }
> {
  try {
    const { supabase } = await requireAdmin();

    if (data.registration_open_at && !parseRegistrationOpenInstant(data.registration_open_at)) {
      return {
        ok: false,
        error: "Format waktu buka pendaftaran tidak valid.",
      };
    }

    if (data.deadline && !parseDeadlineInstant(data.deadline)) {
      return {
        ok: false,
        error: "Format waktu penutupan pendaftaran tidak valid.",
      };
    }

    if (
      data.registration_open_at &&
      data.deadline &&
      !isRegistrationWindowValid(data.registration_open_at, data.deadline)
    ) {
      return {
        ok: false,
        error: "Waktu buka pendaftaran harus lebih awal dari waktu penutupan pendaftaran.",
      };
    }

    const baseSlug = buildBaseAgendaSlug(data.title, data.id ? data.slug : undefined);
    const resolvedSlug = data.id
      ? baseSlug
      : await resolveUniqueAgendaSlug(supabase, baseSlug);

    const validItems = Array.isArray(data.items)
      ? data.items.filter((i) => (i.name || "").trim().length > 0)
      : [];

    for (const item of validItems) {
      if (item.quota_rules?.enabled && item.quota_rules.release_at) {
        const releaseCheck = validateSlotReleaseWindow(
          item.quota_rules.release_at,
          data.registration_open_at,
          data.deadline
        );
        if (!releaseCheck.valid) {
          return {
            ok: false,
            error: `${item.name}: ${releaseCheck.error}`,
          };
        }
      }
    }
    const hasSubItems = validItems.length > 0;

    const trimmedImageUrl =
      typeof data.image_url === "string" ? data.image_url.trim() : "";
    const resolvedImageUrl =
      trimmedImageUrl === DEFAULT_POSTERS.lomba && (data.type === "event" || data.type === "lomba")
        ? DEFAULT_POSTERS.lomba
        : trimmedImageUrl && !isDefaultPosterPath(trimmedImageUrl)
          ? trimmedImageUrl
          : null;

    const basePayload = {
      title: (data.title || "").trim(),
      slug: resolvedSlug,
      type: data.type,
      date: data.date || null,
      end_date: data.end_date || null,
      location: data.location || null,
      image_url: resolvedImageUrl,
      registration_link: data.registration_link || "",
      description: data.description || "",
      category: data.category || "",
      time_range: data.time_range || "",
      registration_open_at: data.registration_open_at || null,
      deadline: data.deadline || null,
      is_urgent: Boolean(data.is_urgent),
      is_published: Boolean(data.is_published),
      gallery: Array.isArray(data.gallery)
        ? data.gallery
            .filter((u): u is string => typeof u === "string")
            .map((u) => u.trim())
            .filter((u) => /^https?:\/\//i.test(u) || (u.startsWith("/") && !u.startsWith("//")))
        : [],
      video_url:
        typeof data.video_url === "string" && /^https?:\/\//i.test(data.video_url.trim())
          ? data.video_url.trim()
          : null,
      online_link:
        typeof data.online_link === "string" && /^https?:\/\//i.test(data.online_link.trim())
          ? data.online_link.trim()
          : null,
      form_schema: Array.isArray(data.form_schema) ? sanitizeFormFields(data.form_schema) : [],
      speakers: Array.isArray(data.speakers) ? data.speakers : [],
      max_participants: hasSubItems
        ? null
        : parsePositiveQuota(data.max_participants),
    };

    const fullPayload = {
      ...basePayload,
      allow_multiple_items:
        data.type === "volunteer"
          ? false
          : data.allow_multiple_items !== undefined
          ? Boolean(data.allow_multiple_items)
          : true,
      require_login: true,
    };

    // Ambil snapshot aset lama sebelum update agar file yatim dapat dibersihkan setelah commit
    let oldAgendaSnapshot: {
      agenda: {
        image_url: string | null;
        gallery: unknown;
        description: string | null;
        speakers: unknown;
        form_schema: unknown;
      } | null;
      items: Array<{
        description: string | null;
        rulebook_url: string | null;
        extra_fields: unknown;
      }> | null;
    } | null = null;
    if (data.id) {
      const [{ data: prevAgenda }, { data: prevItems }] = await Promise.all([
        supabase
          .from("agendas")
          .select("image_url, gallery, description, speakers, form_schema")
          .eq("id", data.id)
          .maybeSingle(),
        supabase
          .from("agenda_items")
          .select("description, rulebook_url, extra_fields")
          .eq("agenda_id", data.id),
      ]);
      oldAgendaSnapshot = {
        agenda: prevAgenda ?? null,
        items: prevItems ?? null,
      };
    }

    let savedKegiatan: AgendaKegiatan | null = null;

    if (data.id) {
      let { data: updated, error } = await supabase
        .from("agendas")
        .update(fullPayload)
        .eq("id", data.id)
        .select()
        .single();

      if (error && isMissingColumnError(error, "registration_open_at") && !data.registration_open_at) {
        const { registration_open_at: _omitOpenAt, ...legacyPayload } = fullPayload;
        const retry = await supabase
          .from("agendas")
          .update(legacyPayload)
          .eq("id", data.id)
          .select()
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error && isMissingColumnError(error, "allow_multiple_items")) {
        const retryPayload =
          data.registration_open_at
            ? { ...basePayload, require_login: true }
            : (() => {
                const { registration_open_at: _omitOpenAt, ...rest } = basePayload;
                return { ...rest, require_login: true };
              })();
        const retry = await supabase
          .from("agendas")
          .update(retryPayload)
          .eq("id", data.id)
          .select()
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error) throw new Error(error.message);
      savedKegiatan = updated as AgendaKegiatan;
    } else {
      let targetSlug = resolvedSlug;
      let { data: inserted, error } = await supabase
        .from("agendas")
        .insert([fullPayload])
        .select()
        .single();

      if (error && error.code === "23505") {
        targetSlug = `${baseSlug}-${Date.now().toString(36)}`;
        const retrySlug = await supabase
          .from("agendas")
          .insert([{ ...fullPayload, slug: targetSlug }])
          .select()
          .single();
        inserted = retrySlug.data;
        error = retrySlug.error;
      }

      if (error && isMissingColumnError(error, "registration_open_at") && !data.registration_open_at) {
        const { registration_open_at: _omitOpenAt, ...legacyPayload } = fullPayload;
        const retry = await supabase
          .from("agendas")
          .insert([{ ...legacyPayload, slug: targetSlug }])
          .select()
          .single();
        inserted = retry.data;
        error = retry.error;
      }

      if (error && isMissingColumnError(error, "allow_multiple_items")) {
        const retryPayload =
          data.registration_open_at
            ? { ...basePayload, require_login: true, slug: targetSlug }
            : (() => {
                const { registration_open_at: _omitOpenAt, ...rest } = basePayload;
                return { ...rest, require_login: true, slug: targetSlug };
              })();
        const retry = await supabase
          .from("agendas")
          .insert([retryPayload])
          .select()
          .single();
        inserted = retry.data;
        error = retry.error;
      }

      if (error) throw new Error(error.message);
      savedKegiatan = inserted as AgendaKegiatan;
    }

    if (savedKegiatan?.id && Array.isArray(data.items)) {
      const isRegistrationEnabled =
        savedKegiatan.type === "volunteer" ||
        ((savedKegiatan.type === "event" || savedKegiatan.type === "lomba") &&
          hasAnyFormQuestions(savedKegiatan.form_schema, validItems));
      await syncAgendaItems(
        savedKegiatan.id,
        isRegistrationEnabled ? validItems : [],
        supabase
      );
    }

    if (oldAgendaSnapshot) {
      scheduleUnreferencedPublicImageCleanup(
        [oldAgendaSnapshot.agenda, oldAgendaSnapshot.items],
        "saveKegiatan:update"
      );
    }

    const [enrichedSaved] = savedKegiatan
      ? await enrichAgendasWithItemsAndCounts([savedKegiatan])
      : [null];

    let discordResult: { ok: boolean; channel?: string; error?: string } | null = null;
    if (options?.sendDiscord && enrichedSaved?.is_published) {
      try {
        discordResult = await sendDiscordKegiatanNotification({
          ...enrichedSaved,
          hasRegistrationForm: hasAnyFormQuestions(
            enrichedSaved.form_schema,
            enrichedSaved.items
          ),
        });
      } catch (discordErr) {
        console.warn("[saveKegiatan] Gagal mengirim notif Discord:", discordErr);
        discordResult = { ok: false, error: "Gagal mengirim notifikasi Discord" };
      }
    }

    revalidateAllAgendaPaths(enrichedSaved?.id, enrichedSaved?.slug);

    return { ok: true, data: enrichedSaved, discord: discordResult };
  } catch (err) {
    console.error("[saveKegiatan] Error saving agenda:", err);
    return { ok: false, error: formatAgendaSaveErrorMessage(err) };
  }
}

export async function deleteKegiatan(id: string) {
  const { supabase } = await requireAdmin();

  const [{ data: oldAgenda }, { data: oldItems }, { data: oldApplications }] =
    await Promise.all([
      supabase
        .from("agendas")
        .select("image_url, gallery, description, speakers, form_schema")
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("agenda_items")
        .select("description, rulebook_url, extra_fields")
        .eq("agenda_id", id),
      supabase
        .from("volunteer_applications")
        .select("responses")
        .eq("agenda_id", id),
    ]);

  const { data, error } = await supabase.from("agendas").delete().eq("id", id);

  if (error) throw new Error(error.message);

  revalidateAllAgendaPaths(id);

  const responseValues: unknown[] = [];
  const privatePaths: string[] = [];
  for (const app of oldApplications || []) {
    if (app.responses && typeof app.responses === "object") {
      for (const val of Object.values(app.responses as Record<string, unknown>)) {
        responseValues.push(val);
        if (typeof val === "string" && isRegistrationPrivatePath(val)) {
          privatePaths.push(val);
        }
      }
    }
  }

  scheduleUnreferencedPublicImageCleanup(
    [oldAgenda, oldItems, responseValues],
    "deleteKegiatan"
  );

  if (privatePaths.length > 0) {
    after(async () => {
      await cleanupUnreferencedRegistrationPrivatePaths(privatePaths, "deleteKegiatan");
    });
  }

  return data;
}

export async function getVolunteerApplications(agendaId: string) {
  await requireAdmin();
  const service = getServiceRoleClient();
  const { data, error } = await service
    .from("volunteer_applications")
    .select("*")
    .eq("agenda_id", agendaId)
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return data || [];
}

export async function getVolunteerParticipantCount(agendaId: string): Promise<number> {
  try {
    if (!agendaId || typeof agendaId !== "string") return 0;
    const supabase = getServiceRoleClient();

    // Pastikan agenda berstatus published, kecuali pemanggil adalah admin
    const { data: agendaRow } = await supabase
      .from("agendas")
      .select("is_published")
      .eq("id", agendaId)
      .maybeSingle();

    if (!agendaRow) return 0;
    if (!agendaRow.is_published) {
      try {
        await requireAdmin();
      } catch {
        return 0;
      }
    }

    const { count, error } = await supabase
      .from("volunteer_applications")
      .select("*", { count: "exact", head: true })
      .eq("agenda_id", agendaId)
      .or("status.is.null,status.eq.pending,status.eq.accepted");

    if (error) {
      console.error("Error fetching volunteer participant count:", error.message);
      return 0;
    }
    return count ?? 0;
  } catch (err) {
    console.error("Error in getVolunteerParticipantCount:", err);
    return 0;
  }
}

export async function updateVolunteerApplicationStatus(
  applicationId: string,
  agendaId: string,
  status: ApplicationStatus,
  rejectionReason?: string
) {
  const { user } = await requireAdmin();
  const cleanReason = typeof rejectionReason === "string" ? rejectionReason.trim() : "";
  if (status === "rejected" && !cleanReason) {
    throw new Error("Alasan penolakan wajib diisi.");
  }

  const supabase = await createClient();
  const service = getServiceRoleClient();

  const { data: appRow, error: fetchErr } = await service
    .from("volunteer_applications")
    .select("id, agenda_id, item_name, applicant_email, responses")
    .eq("id", applicationId)
    .eq("agenda_id", agendaId)
    .maybeSingle();

  if (fetchErr || !appRow) {
    throw new Error("Data pendaftar tidak ditemukan.");
  }

  const { error: rpcErr } = await supabase.rpc("set_volunteer_application_status", {
    p_application_id: applicationId,
    p_status: status,
    p_rejection_reason: status === "rejected" ? cleanReason : null,
  });

  if (rpcErr) {
    const msg = rpcErr.message || "";
    if (msg.includes("REJECTION_REASON_REQUIRED")) {
      throw new Error("Alasan penolakan wajib diisi.");
    }
    if (msg.includes("QUOTA_FULL:")) {
      const target = msg.split("QUOTA_FULL:")[1]?.trim() || "posisi ini";
      throw new Error(
        `Kuota untuk "${target}" sudah penuh. Tambah kuota atau tolak pendaftar lain terlebih dahulu.`
      );
    }
    throw new Error(msg || "Gagal memperbarui status pendaftar.");
  }

  if (status === "accepted" || status === "rejected") {
    const userId = user.id;
    const fallbackAdminName =
      (user.user_metadata?.full_name as string | undefined) ||
      user.email ||
      "Administrator BEM";
    const firstText =
      appRow.responses && typeof appRow.responses === "object"
        ? Object.values(appRow.responses as Record<string, unknown>).find(
            (v) => typeof v === "string" && v.trim().length > 0 && !v.startsWith("http")
          )
        : null;
    const applicantLabel =
      (typeof firstText === "string" && firstText.trim()) ||
      appRow.applicant_email ||
      "Mahasiswa";
    const itemName = appRow.item_name || null;

    after(async () => {
      try {
        const bgService = getServiceRoleClient();
        const [{ data: agendaRow }, { data: adminProfile }] = await Promise.all([
          bgService.from("agendas").select("title").eq("id", agendaId).maybeSingle(),
          bgService.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
        ]);

        await sendVolunteerModeratedNotification({
          agendaId,
          agendaTitle: agendaRow?.title || "Kegiatan BEM",
          status,
          applicantLabel,
          itemName,
          adminName: adminProfile?.full_name || fallbackAdminName,
        });
      } catch (teleErr) {
        console.warn("[updateVolunteerApplicationStatus] Telegram audit skipped:", teleErr);
      }
    });
  }

  revalidateVolunteerApplicationPaths(agendaId);
  return { ok: true, status };
}

/**
 * Admin-only action to edit an applicant's form answers (`responses`) without
 * altering their slot_bucket, selected item, or approval status.
 */
export async function updateVolunteerApplicationResponses(
  applicationId: string,
  agendaId: string,
  editedResponses: Record<string, string>
): Promise<{
  ok: true;
  responses: Record<string, string>;
  portofolio_url: string | null;
}> {
  await requireAdmin();
  if (!editedResponses || typeof editedResponses !== "object") {
    throw new Error("Format data edit tidak valid.");
  }

  const service = getServiceRoleClient();
  const [{ data: appRow, error: appErr }, { data: agendaRow, error: agendaErr }] =
    await Promise.all([
      service
        .from("volunteer_applications")
        .select("id, agenda_id, item_id, responses")
        .eq("id", applicationId)
        .eq("agenda_id", agendaId)
        .maybeSingle(),
      service
        .from("agendas")
        .select("id, form_schema")
        .eq("id", agendaId)
        .maybeSingle(),
    ]);

  if (appErr || !appRow) {
    throw new Error("Data pendaftar tidak ditemukan.");
  }
  if (agendaErr || !agendaRow) {
    throw new Error("Agenda kegiatan tidak ditemukan.");
  }

  let itemExtraFields: DynamicFormField[] = [];
  if (appRow.item_id) {
    const { data: itemRow } = await service
      .from("agenda_items")
      .select("extra_fields")
      .eq("id", appRow.item_id)
      .eq("agenda_id", agendaId)
      .maybeSingle();
    if (itemRow && Array.isArray(itemRow.extra_fields)) {
      itemExtraFields = itemRow.extra_fields as DynamicFormField[];
    }
  }

  const commonSchema = Array.isArray(agendaRow.form_schema)
    ? (agendaRow.form_schema as DynamicFormField[])
    : [];
  const schemaFields = [...commonSchema, ...itemExtraFields];

  const existingResponses =
    appRow.responses && typeof appRow.responses === "object"
      ? (appRow.responses as Record<string, string>)
      : {};

  const validation = validateAdminEditedResponses({
    schemaFields,
    existingResponses,
    editedResponses,
    locale: "id",
  });

  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const { error: updateErr } = await service
    .from("volunteer_applications")
    .update({
      responses: validation.mergedResponses,
      portofolio_url: validation.extractedPortofolioUrl,
    })
    .eq("id", applicationId)
    .eq("agenda_id", agendaId);

  if (updateErr) {
    throw new Error(updateErr.message || "Gagal menyimpan perubahan data pendaftar.");
  }

  revalidateVolunteerApplicationPaths(agendaId);
  return {
    ok: true,
    responses: validation.mergedResponses,
    portofolio_url: validation.extractedPortofolioUrl,
  };
}

export async function deleteVolunteerApplication(
  applicationId: string,
  agendaId: string
) {
  await requireAdmin();
  const service = getServiceRoleClient();

  const { data: appRow, error: fetchErr } = await service
    .from("volunteer_applications")
    .select("id, agenda_id, responses")
    .eq("id", applicationId)
    .eq("agenda_id", agendaId)
    .maybeSingle();

  if (fetchErr || !appRow) {
    throw new Error("Data pendaftar tidak ditemukan.");
  }

  const { error: delErr } = await service
    .from("volunteer_applications")
    .delete()
    .eq("id", applicationId)
    .eq("agenda_id", agendaId);

  if (delErr) {
    throw new Error(delErr.message);
  }

  // Bersihkan foto pendaftaran di Supabase Storage di background setelah respons dikirim
  const responsesObj =
    appRow.responses && typeof appRow.responses === "object"
      ? (appRow.responses as Record<string, unknown>)
      : {};
  const responseValues = Object.values(responsesObj);
  const privatePaths = responseValues.filter(
    (val): val is string => isRegistrationPrivatePath(val)
  );

  scheduleUnreferencedPublicImageCleanup(
    responseValues,
    "deleteVolunteerApplication"
  );

  if (privatePaths.length > 0) {
    after(async () => {
      await cleanupUnreferencedRegistrationPrivatePaths(
        privatePaths,
        "deleteVolunteerApplication"
      );
    });
  }

  revalidateVolunteerApplicationPaths(agendaId);
  return { ok: true };
}

/**
 * Generates signed URLs for private registration proof files.
 * Default expiry is 5 minutes (300s) for UI previews; exports can pass up to 7 days (604800s).
 * Restricted strictly to verified admins.
 */
export async function getRegistrationSignedUrls(
  paths: string[],
  expiresInSeconds = 300
): Promise<Record<string, string>> {
  await requireAdmin();
  const uniquePaths = Array.from(
    new Set(paths.filter((p): p is string => isRegistrationPrivatePath(p)))
  );
  if (uniquePaths.length === 0) return {};

  const safeExpiresIn = Math.min(
    604800,
    Math.max(60, Number.isFinite(expiresInSeconds) ? Math.floor(expiresInSeconds) : 300)
  );
  const service = getServiceRoleClient();
  const result: Record<string, string> = {};

  for (let i = 0; i < uniquePaths.length; i += 100) {
    const batch = uniquePaths.slice(i, i + 100);
    const { data, error } = await service.storage
      .from("registration_private")
      .createSignedUrls(batch, safeExpiresIn);

    if (error || !data) {
      console.warn("[getRegistrationSignedUrls] Failed to sign URLs:", error?.message);
      continue;
    }

    for (const item of data) {
      if (item.path && item.signedUrl) {
        result[item.path] = item.signedUrl;
      }
    }
  }

  return result;
}

export interface AdminVolunteerBellNotif {
  id: string;
  type: "volunteer";
  title: string;
  author: string;
  created_at: string;
  href: string;
  agendaType?: string;
  agendaTitle?: string;
  itemName?: string | null;
}

export async function fetchRecentVolunteerApplicationsForBell(
  sinceIso?: string
): Promise<AdminVolunteerBellNotif[]> {
  try {
    await requireAdmin();
    const service = getServiceRoleClient();
    const cutoff =
      sinceIso || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: apps, error } = await service
      .from("volunteer_applications")
      .select("id, agenda_id, item_name, status, responses, created_at")
      .gt("created_at", cutoff)
      .or("status.is.null,status.eq.pending,status.eq.accepted")
      .order("created_at", { ascending: false })
      .limit(15);

    if (error || !apps || apps.length === 0) {
      return [];
    }

    const agendaIds = Array.from(new Set(apps.map((a: any) => a.agenda_id).filter(Boolean)));
    const { data: agendas } = await service
      .from("agendas")
      .select("id, title, type")
      .in("id", agendaIds);

    const agendaMap = new Map((agendas || []).map((ag: any) => [ag.id, ag]));

    return apps.map((app: any) => {
      const agenda = agendaMap.get(app.agenda_id);
      const prefix = agenda?.type === "volunteer" ? "Pendaftar Oprec" : "Pendaftar Event";
      const itemSuffix = app.item_name ? ` (${app.item_name})` : "";
      const firstTextVal =
        app.responses && typeof app.responses === "object"
          ? Object.values(app.responses).find(
              (v) => typeof v === "string" && v.trim().length > 0 && !v.startsWith("http")
            )
          : null;

      return {
        id: `vol-${app.id}`,
        type: "volunteer" as const,
        title: `${prefix}: ${agenda?.title || "Kegiatan BEM"}${itemSuffix}`,
        author: typeof firstTextVal === "string" ? firstTextVal : "Mahasiswa",
        created_at: app.created_at,
        href: `/admin/kegiatan/${app.agenda_id}/pendaftar`,
        agendaType: agenda?.type || "event",
        agendaTitle: agenda?.title || "Kegiatan BEM",
        itemName: app.item_name || null,
      };
    });
  } catch (err) {
    console.warn("[actions:fetchRecentVolunteerApplicationsForBell] Error:", err);
    return [];
  }
}

export async function releaseItemSlotRules(
  agendaId: string,
  itemId: string,
  released: boolean
): Promise<{ ok: true; released: boolean } | { ok: false; error: string }> {
  try {
    await requireAdmin();
    if (!UUID_REGEX.test(agendaId) || !UUID_REGEX.test(itemId)) {
      return { ok: false, error: "ID kegiatan atau cabang tidak valid." };
    }
    const service = getServiceRoleClient();
    const { data: item, error: fetchErr } = await service
      .from("agenda_items")
      .select("id, quota_rules")
      .eq("id", itemId)
      .eq("agenda_id", agendaId)
      .maybeSingle();

    if (fetchErr) {
      return { ok: false, error: fetchErr.message };
    }
    if (!item || !item.quota_rules) {
      return { ok: false, error: "Cabang ini tidak memiliki aturan jatah slot aktif." };
    }

    const updatedRules = normalizeSlotQuotaRules({
      ...(item.quota_rules as Record<string, unknown>),
      released,
    });

    const { error: updErr } = await service
      .from("agenda_items")
      .update({
        quota_rules: updatedRules,
        updated_at: new Date().toISOString(),
      })
      .eq("id", itemId)
      .eq("agenda_id", agendaId);

    if (updErr) {
      return { ok: false, error: updErr.message };
    }

    revalidateVolunteerApplicationPaths(agendaId);
    return { ok: true, released };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Gagal memperbarui status slot." };
  }
}
