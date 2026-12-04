"use server";

import {
  sendArticleSubmittedNotification,
  sendArticleWithdrawnNotification,
  sendArticleModeratedNotification,
  sendMaintenanceModeNotification,
  ArticleSubmittedPayload,
  ArticleWithdrawnPayload,
  ArticleModeratedPayload,
  MaintenanceModePayload,
} from "@/lib/telegram";
import { createClient } from "@/utils/supabase/server";
import { requireAdmin } from "@/lib/auth";
import { checkPostgresRateLimit } from "@/lib/rateLimit";

async function resolveProfileDisplayName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: { id: string; user_metadata?: Record<string, any> },
  fallback: string,
  preferPayloadName?: string
): Promise<string> {
  let name = preferPayloadName || user?.user_metadata?.full_name;
  if ((!name || name.includes("@")) && user?.id) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", user.id)
      .maybeSingle();
    if (profile?.full_name) name = profile.full_name;
  }
  return name || fallback;
}

/**
 * Notifikasi saat artikel baru atau revisi diajukan oleh mahasiswa.
 */
export async function notifyArticleSubmitted(payload: ArticleSubmittedPayload) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { ok: false, error: "Unauthorized" };
    }

    const rateLimit = await checkPostgresRateLimit(`tg_article_notif:${user.id}`, 10, 600);
    if (!rateLimit.allowed) {
      return { ok: false, error: "Too many notification requests" };
    }

    if (!payload.slug) {
      return { ok: false, error: "Invalid article reference" };
    }

    const { data: ownedArticle } = await supabase
      .from("articles")
      .select("id, title, category, slug")
      .eq("slug", payload.slug)
      .eq("author_id", user.id)
      .maybeSingle();

    if (!ownedArticle) {
      return { ok: false, error: "Forbidden" };
    }

    let verifiedTitle = ownedArticle.title;
    let verifiedCategory = ownedArticle.category;
    if (payload.isRevision) {
      const { data: pendingRev } = await supabase
        .from("article_revisions")
        .select("title, category")
        .eq("article_id", ownedArticle.id)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (pendingRev) {
        verifiedTitle = pendingRev.title || verifiedTitle;
        verifiedCategory = pendingRev.category || verifiedCategory;
      }
    }

    const authorName = await resolveProfileDisplayName(
      supabase,
      user,
      "Mahasiswa STMIK Tazkia",
      payload.authorName
    );
    return await sendArticleSubmittedNotification({
      title: verifiedTitle,
      category: verifiedCategory,
      slug: ownedArticle.slug,
      isRevision: Boolean(payload.isRevision),
      authorName,
      authorEmail: user.email,
    });
  } catch (err: any) {
    console.error("[notifyArticleSubmitted] Exception:", err);
    return { ok: false, error: err.message };
  }
}

/**
 * Notifikasi saat artikel ditarik kembali ke draf oleh mahasiswa (batal diajukan).
 */
export async function notifyArticleWithdrawn(payload: ArticleWithdrawnPayload) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { ok: false, error: "Unauthorized" };
    }

    const rateLimit = await checkPostgresRateLimit(`tg_article_notif:${user.id}`, 10, 600);
    if (!rateLimit.allowed) {
      return { ok: false, error: "Too many notification requests" };
    }

    const { data: ownedArticle } = await supabase
      .from("articles")
      .select("id, title, category")
      .eq("title", payload.title)
      .eq("author_id", user.id)
      .limit(1)
      .maybeSingle();

    if (!ownedArticle) {
      return { ok: false, error: "Forbidden" };
    }

    const authorName = await resolveProfileDisplayName(
      supabase,
      user,
      "Mahasiswa STMIK Tazkia",
      payload.authorName
    );
    return await sendArticleWithdrawnNotification({
      title: ownedArticle.title,
      category: ownedArticle.category || payload.category,
      authorName,
      authorEmail: user.email,
    });
  } catch (err: any) {
    console.error("[notifyArticleWithdrawn] Exception:", err);
    return { ok: false, error: err.message };
  }
}

/**
 * Notifikasi audit saat artikel disetujui, ditolak (minta revisi), atau di-unpublish.
 */
export async function notifyArticleModerated(payload: ArticleModeratedPayload) {
  try {
    const { user, supabase } = await requireAdmin();
    const adminName = await resolveProfileDisplayName(
      supabase,
      user,
      payload.adminName || user?.email || "Administrator BEM"
    );

    return await sendArticleModeratedNotification({
      ...payload,
      adminName,
    });
  } catch (err: any) {
    console.error("[notifyArticleModerated] Exception:", err);
    return { ok: false, error: err.message };
  }
}

/**
 * Notifikasi saat mode pemeliharaan (maintenance) dinyalakan atau dimatikan (beres).
 */
export async function notifyMaintenanceMode(payload: MaintenanceModePayload) {
  try {
    const { user, supabase } = await requireAdmin();
    const adminName = await resolveProfileDisplayName(
      supabase,
      user,
      payload.adminName || user?.email || "Administrator BEM"
    );

    return await sendMaintenanceModeNotification({
      ...payload,
      adminName,
    });
  } catch (err: any) {
    console.error("[notifyMaintenanceMode] Exception:", err);
    return { ok: false, error: err.message };
  }
}

