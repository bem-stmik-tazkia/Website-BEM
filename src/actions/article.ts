"use server";

import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { notifyArticleWithdrawn } from "@/actions/telegram-notifications";
import { revalidateArtikelCaches } from "@/lib/cache-revalidation";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";
import { checkPostgresRateLimit } from "@/lib/rateLimit";
import { collectPublicImagePathsFromUnknown, toPublicStorageProxyUrl } from "@/lib/storage-paths";

/**
 * Menarik artikel (baik berstatus 'pending' antrean moderasi maupun 'published' yang sedang tayang)
 * kembali ke 'draft'.
 * Ini memastikan alur terstruktur: artikel harus ditarik/diturunkan terlebih dahulu ke draf
 * sebelum mahasiswa dapat mengedit isinya kembali atau menghapusnya.
 * Tindakan ini sekaligus mengirimkan notifikasi audit ke Telegram pengurus BEM dan
 * membersihkan cache halaman publik.
 */
export async function withdrawArticleSubmission(articleId: string) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Sesi telah berakhir. Silakan login kembali." };
    }

    // Ambil data artikel untuk verifikasi dan notifikasi Telegram
    const service = getServiceRoleClient();
    const { data: article, error: fetchErr } = await service
      .from("articles")
      .select("id, author_id, status, title, category, slug")
      .eq("id", articleId)
      .single();

    if (fetchErr || !article) {
      return { success: false, error: "Artikel tidak ditemukan." };
    }

    if (article.author_id !== user.id) {
      return { success: false, error: "Anda tidak memiliki izin untuk artikel ini." };
    }

    if (article.status !== "pending" && article.status !== "published") {
      return {
        success: false,
        error: "Hanya artikel berstatus antrean (pending) atau tayang (published) yang dapat ditarik kembali ke draf.",
      };
    }

    const wasPublished = article.status === "published";

    // 1. Coba eksekusi melalui RPC Postgres terlebih dahulu
    let updateSuccess = false;
    const { error: rpcError } = await supabase.rpc("withdraw_article_submission", {
      p_article_id: articleId,
    });

    if (!rpcError) {
      updateSuccess = true;
    } else {
      // 2. Fallback update via service role client
      const updatePayload: Record<string, any> = {
        status: "draft",
        updated_at: new Date().toISOString(),
      };
      if (article.status === "pending") {
        updatePayload.submitted_at = null;
      }

      const { error: updateErr } = await service
        .from("articles")
        .update(updatePayload)
        .eq("id", articleId)
        .eq("author_id", user.id)
        .in("status", ["pending", "published"]);

      if (updateErr) {
        return {
          success: false,
          error: updateErr.message || "Gagal mengubah status artikel ke draf.",
        };
      }
      updateSuccess = true;
    }

    if (updateSuccess) {
      // Revalidasi cache halaman artikel publik & detail jika sebelumnya berstatus tayang
      revalidateArtikelCaches({ slug: article.slug });

      // Jika sebelumnya berstatus tayang, tutup revisi pending di tabel article_revisions agar tidak menggantung di antrean admin
      if (wasPublished) {
        try {
          await service
            .from("article_revisions")
            .update({
              status: "rejected",
              review_note: "Revisi ditutup otomatis karena artikel induk ditarik kembali ke draf oleh penulis.",
            })
            .eq("article_id", articleId)
            .in("status", ["draft", "pending"]);
        } catch (revErr) {
          console.warn("[withdrawArticleSubmission] Warning updating revisions:", revErr);
        }
      }

      // Kirim notifikasi Telegram ke bot admin BEM di latar belakang (non-blocking)
      notifyArticleWithdrawn({
        title: article.title,
        category: article.category || "Artikel Mahasiswa",
        authorName: user.user_metadata?.full_name,
        authorEmail: user.email,
      }).catch((err) => {
        console.error("[withdrawArticleSubmission] Telegram notify error:", err);
      });

      return { success: true, wasPublished };
    }

    return { success: false, error: "Gagal memproses penarikan artikel." };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || "Terjadi kesalahan saat memproses penarikan artikel.",
    };
  }
}

/** Alias untuk keterbacaan kode arsitektur */
export const retractArticleToDraft = withdrawArticleSubmission;

/**
 * Menghapus artikel draf/ditolak milik mahasiswa secara aman dan membersihkan
 * gambar sampul/konten yang tidak lagi direferensikan di Supabase Storage.
 */
export async function deleteMyArticleAction(
  articleId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Sesi telah berakhir. Silakan login kembali." };
    }

    const service = getServiceRoleClient();
    const [{ data: article, error: fetchErr }, { data: revisions }] = await Promise.all([
      service
        .from("articles")
        .select("id, author_id, status, slug, cover_url, content")
        .eq("id", articleId)
        .maybeSingle(),
      service
        .from("article_revisions")
        .select("cover_url, content")
        .eq("article_id", articleId),
    ]);

    if (fetchErr || !article) {
      return { success: false, error: "Artikel tidak ditemukan." };
    }

    if (article.author_id !== user.id) {
      return { success: false, error: "Anda tidak memiliki izin untuk menghapus artikel ini." };
    }

    if (article.status !== "draft" && article.status !== "rejected") {
      return {
        success: false,
        error: "Hanya artikel berstatus draf atau perlu revisi yang dapat dihapus.",
      };
    }

    const { error: delErr } = await service
      .from("articles")
      .delete()
      .eq("id", articleId)
      .eq("author_id", user.id)
      .in("status", ["draft", "rejected"]);

    if (delErr) {
      return { success: false, error: delErr.message || "Gagal menghapus artikel." };
    }

    scheduleUnreferencedPublicImageCleanup(
      [article.cover_url, article.content, revisions],
      "deleteMyArticleAction"
    );

    revalidateArtikelCaches({ slug: article.slug });
    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Terjadi kesalahan saat menghapus artikel.",
    };
  }
}

/**
 * Dipanggil setelah penulis memperbarui/menyimpan artikel atau revisi agar
 * gambar sampul/konten lama yang terganti bersih otomatis jika sudah yatim.
 */
export async function cleanupReplacedArticleImagesAction(
  previousValues: Array<string | null | undefined>
): Promise<void> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
  if (!user) return;
  if (!Array.isArray(previousValues) || previousValues.length > 20) return;
  const rateLimit = await checkPostgresRateLimit(`cleanup_artikel:${user.id}`, 10, 60);
  if (!rateLimit.allowed) return;
  const cleanInputs = previousValues.filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 25000);

  if (cleanInputs.length === 0) return;

  const articlePaths = collectPublicImagePathsFromUnknown(cleanInputs).filter((p) => p.startsWith("artikel/"));
  if (articlePaths.length ===0) return;

  scheduleUnreferencedPublicImageCleanup(
    articlePaths.map((p) => toPublicStorageProxyUrl(p)),
    "cleanupReplacedArticleImagesAction"
  );
  } catch (err) {
    console.warn("[cleanupReplacedArticleImagesAction] Warning:", err);
  }
}
