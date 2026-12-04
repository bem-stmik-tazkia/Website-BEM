"use server";

import { requireAdmin, getServiceRoleClient } from "@/lib/auth";
import { revalidateArtikelCaches } from "@/lib/cache-revalidation";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";
import {
  ModerationArticle,
  ModerationRevision,
} from "@/components/admin/artikel/ArticleModerationModal";

export interface AdminArticlesResponse {
  articles: ModerationArticle[];
  revisions: ModerationRevision[];
  currentUserId?: string;
  error?: string | null;
}

export async function fetchAdminArticlesData(): Promise<AdminArticlesResponse> {
  try {
    const { user } = await requireAdmin();
    const serviceClient = getServiceRoleClient();

    // 1. Ambil artikel lengkap beserta author profile
    const { data: artData, error: artError } = await serviceClient
      .from("articles")
      .select(`
        *,
        author:profiles!articles_author_id_fkey(id, full_name, email, avatar_url)
      `)
      .order("created_at", { ascending: false });

    let loadedArticles: ModerationArticle[] = (artData as any) || [];

    if (artError) {
      console.warn("[actions:fetchAdminArticlesData] Join error, falling back to manual join:", artError);
      const { data: rawArticles } = await serviceClient
        .from("articles")
        .select("*")
        .order("created_at", { ascending: false });

      if (rawArticles && rawArticles.length > 0) {
        const authorIds = Array.from(new Set(rawArticles.map((a: any) => a.author_id).filter(Boolean)));
        const { data: profiles } = await serviceClient
          .from("profiles")
          .select("id, full_name, email, avatar_url")
          .in("id", authorIds);

        const profileMap = new Map((profiles || []).map((p: any) => [p.id, p]));
        loadedArticles = rawArticles.map((a: any) => ({
          ...a,
          author: profileMap.get(a.author_id) || null,
        }));
      }
    }

    // Filter privasi penting: Draf milik mahasiswa TIDAK BOLEH tampil di meja moderasi admin.
    // Draf mahasiswa adalah privat di dashboard mereka sampai diajukan resmi (pending).
    // Tab draf di admin hanya boleh menampilkan draf yang ditulis oleh admin itu sendiri.
    const sanitizedArticles = loadedArticles.filter((a) => {
      if (a.status === "draft") {
        return a.author_id === user.id;
      }
      return true;
    });

    // 2. Ambil revisi pending beserta artikel dan author
    const { data: revData, error: revError } = await serviceClient
      .from("article_revisions")
      .select(`
        *,
        article:articles!article_revisions_article_id_fkey(*),
        author:profiles!article_revisions_author_id_fkey(id, full_name, email, avatar_url)
      `)
      .order("created_at", { ascending: false });

    let loadedRevisions: ModerationRevision[] = (revData as any) || [];

    if (revError) {
      console.warn("[actions:fetchAdminArticlesData] Revisions join error, falling back:", revError);
      const { data: rawRevs } = await serviceClient
        .from("article_revisions")
        .select("*")
        .order("created_at", { ascending: false });

      if (rawRevs && rawRevs.length > 0) {
        const artIds = Array.from(new Set(rawRevs.map((r: any) => r.article_id).filter(Boolean)));
        const authorIds = Array.from(new Set(rawRevs.map((r: any) => r.author_id).filter(Boolean)));

        const [artsRes, profsRes] = await Promise.all([
          serviceClient.from("articles").select("*").in("id", artIds),
          serviceClient.from("profiles").select("id, full_name, email, avatar_url").in("id", authorIds),
        ]);

        const artMap = new Map((artsRes.data || []).map((a: any) => [a.id, a]));
        const profMap = new Map((profsRes.data || []).map((p: any) => [p.id, p]));

        loadedRevisions = rawRevs.map((r: any) => ({
          ...r,
          article: artMap.get(r.article_id) || null,
          author: profMap.get(r.author_id) || null,
        }));
      }
    }

    return {
      articles: sanitizedArticles,
      revisions: loadedRevisions,
      currentUserId: user.id,
    };
  } catch (err: any) {
    console.error("[actions:fetchAdminArticlesData] Error:", err);
    return {
      articles: [],
      revisions: [],
      error: err.message || "Gagal memuat data artikel admin",
    };
  }
}

export interface AdminPendingArticleNotif {
  id: string;
  type: "artikel";
  title: string;
  author: string;
  created_at: string;
  href: string;
  isRevision?: boolean;
}

export async function fetchPendingArticlesForBell(): Promise<AdminPendingArticleNotif[]> {
  try {
    await requireAdmin();
    const serviceClient = getServiceRoleClient();
    const [articlesRes, revisionsRes] = await Promise.all([
      serviceClient
        .from("articles")
        .select(`
          id,
          title,
          created_at,
          submitted_at,
          author:profiles!articles_author_id_fkey(full_name)
        `)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(10),
      serviceClient
        .from("article_revisions")
        .select(`
          id,
          title,
          created_at,
          submitted_at,
          author:profiles!article_revisions_author_id_fkey(full_name)
        `)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    if (articlesRes.error) {
      console.warn("[actions:fetchPendingArticlesForBell] Articles error:", articlesRes.error.message);
    }
    if (revisionsRes.error) {
      console.warn("[actions:fetchPendingArticlesForBell] Revisions error:", revisionsRes.error.message);
    }

    const articleItems: AdminPendingArticleNotif[] = (articlesRes.data || []).map((a: any) => ({
      id: a.id,
      type: "artikel" as const,
      title: a.title,
      author: a.author?.full_name || "Mahasiswa",
      created_at: a.submitted_at || a.created_at,
      href: "/admin/artikel",
      isRevision: false,
    }));

    const revisionItems: AdminPendingArticleNotif[] = (revisionsRes.data || []).map((r: any) => ({
      id: `rev-${r.id}`,
      type: "artikel" as const,
      title: `Revisi: ${r.title}`,
      author: r.author?.full_name || "Mahasiswa",
      created_at: r.submitted_at || r.created_at,
      href: "/admin/artikel?tab=revisions",
      isRevision: true,
    }));

    return [...articleItems, ...revisionItems]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 15);
  } catch (err) {
    console.warn("[actions:fetchPendingArticlesForBell] Error:", err);
    return [];
  }
}

export async function deleteArticleAdmin(articleId: string): Promise<{ success?: boolean; error?: string }> {
  try {
    await requireAdmin();
    const serviceClient = getServiceRoleClient();

    const [{ data: oldArticle }, { data: oldRevisions }] = await Promise.all([
      serviceClient
        .from("articles")
        .select("cover_url, content")
        .eq("id", articleId)
        .maybeSingle(),
      serviceClient
        .from("article_revisions")
        .select("cover_url, content")
        .eq("article_id", articleId),
    ]);

    const { error } = await serviceClient.from("articles").delete().eq("id", articleId);
    if (error) throw error;

    scheduleUnreferencedPublicImageCleanup(
      [oldArticle, oldRevisions],
      "deleteArticleAdmin"
    );

    revalidateArtikelCaches();
    return { success: true };
  } catch (err: any) {
    console.error("[actions:deleteArticleAdmin] Error:", err);
    return { error: err.message || "Gagal menghapus artikel" };
  }
}

export async function unpublishArticleAdmin(articleId: string): Promise<{ success?: boolean; error?: string }> {
  try {
    const { user } = await requireAdmin();
    const serviceClient = getServiceRoleClient();

    // 1. Update status artikel ke draft & catat reviewer admin
    const { error: artErr } = await serviceClient
      .from("articles")
      .update({
        status: "draft",
        reviewed_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", articleId);

    if (artErr) throw artErr;

    // 2. Reject pending/draft revisions jika ada
    try {
      await serviceClient
        .from("article_revisions")
        .update({
          status: "rejected",
          reviewed_by: user.id,
          review_note: "Revisi ditutup otomatis karena artikel induk diturunkan dari publik oleh admin.",
          reviewed_at: new Date().toISOString(),
        })
        .eq("article_id", articleId)
        .in("status", ["draft", "pending"]);
    } catch (revErr) {
      console.warn("[actions:unpublishArticleAdmin] Warning updating revisions:", revErr);
    }

    revalidateArtikelCaches();
    return { success: true };
  } catch (err: any) {
    console.error("[actions:unpublishArticleAdmin] Error:", err);
    return { error: err.message || "Gagal menurunkan artikel" };
  }
}

export async function revalidateArtikelModerationAction(slug?: string | null): Promise<void> {
  await requireAdmin();
  revalidateArtikelCaches({ slug });
}
