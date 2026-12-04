import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { enrichAgendasWithItemsAndCounts } from "@/lib/agenda-items-server";
import { isMissingColumnError } from "@/lib/registration-utils";
import { getServiceRoleClient } from "@/lib/auth";
import { AgendaKegiatan } from "@/types/agenda";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createPublicClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
}

// ─── BERITA ──────────────────────────────────────────────────────────────────
// Cache 60s, tag "berita" — revalidated via revalidateTag("berita") on mutation
export const getCachedBerita = unstable_cache(
  async () => {
    const supabase = createPublicClient();

    const { data: beritaData, error } = await supabase
      .from("berita")
      .select("id, title, slug, excerpt, category, created_at, image_url, views, likes")
      .eq("is_published", true)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Error fetching cached berita:", error);
      return [];
    }

    return (beritaData || []).map((b: Record<string, unknown>) => ({
      ...b,
      category: b.category === "Artikel" ? "Berita" : (b.category || "Berita"),
      type: "berita" as const,
      detailUrl: `/berita/${b.slug}`,
    }));
  },
  ["berita-list"],
  { revalidate: 60, tags: ["berita"] }
);

// ─── AGENDA ──────────────────────────────────────────────────────────────────
// Cache 60s, tag "agenda" — revalidated on kegiatan mutation
export const getCachedAgenda = unstable_cache(
  async () => {
    const supabase = createPublicClient();
    let { data, error } = await supabase
      .from("agendas")
      .select(
        "id, title, slug, description, category, date, end_date, time_range, location, type, is_urgent, is_published, created_at, image_url, registration_open_at, deadline, gallery, video_url, max_participants, allow_multiple_items"
      )
      .eq("is_published", true)
      .order("created_at", { ascending: false });

    if (error && isMissingColumnError(error, "registration_open_at")) {
      const legacy = await supabase
        .from("agendas")
        .select(
          "id, title, slug, description, category, date, end_date, time_range, location, type, is_urgent, is_published, created_at, image_url, deadline, gallery, video_url, max_participants, allow_multiple_items"
        )
        .eq("is_published", true)
        .order("created_at", { ascending: false });
      data = legacy.data as typeof data;
      error = legacy.error;
    }

    if (error) {
      console.error("Error fetching cached agendas:", error);
      return [];
    }
    return enrichAgendasWithItemsAndCounts((data ?? []) as Partial<AgendaKegiatan>[]);
  },
  ["agenda-list"],
  { revalidate: 60, tags: ["agenda"] }
);

// ─── KABINET ─────────────────────────────────────────────────────────────────
// Cache 10 menit — data kabinet sangat jarang berubah
export const getCachedKabinet = unstable_cache(
  async () => {
    const supabase = createPublicClient();
    const { data, error } = await supabase
      .from("kabinet_profiles")
      .select("id, periode, nama_kabinet, visi, misi, pengurus_inti, proker_utama, departemen, is_active")
      .eq("is_active", true)
      .single();

    if (error) {
      console.error("Error fetching cached kabinet:", error);
      return null;
    }
    return data;
  },
  ["kabinet-active"],
  { revalidate: 600, tags: ["kabinet"] }
);

// ─── ARTIKEL MAHASISWA ────────────────────────────────────────────────────────
// Cache 60 detik, tag "artikel" — direvalidasi langsung oleh moderasi/penulis
export const getCachedArtikel = unstable_cache(
  async () => {
    try {
      const supabase = createPublicClient();
      const { data: articles, error } = await supabase
        .from("published_articles")
        .select("*")
        .order("published_at", { ascending: false });

      if (error || !articles) {
        console.error("[getCachedArtikel] Error fetching articles:", error);
        return [];
      }

      if (articles.length === 0) return [];

      const authorIds = Array.from(new Set(articles.map((a) => a.author_id)));
      const { data: authors } = await supabase
        .from("author_profiles")
        .select("id, full_name, avatar_url")
        .in("id", authorIds);

      const authorMap = new Map((authors || []).map((au) => [au.id, au]));

      return articles.map((art) => ({
        ...art,
        author: authorMap.get(art.author_id) || null,
      }));
    } catch (err) {
      console.error("[getCachedArtikel] Unexpected error:", err);
      return [];
    }
  },
  ["artikel-published-list"],
  { revalidate: 60, tags: ["artikel"] }
);

// ─── PUBLIC AGENDA DETAIL (Per-request deduplicated via React.cache, tanpa cookies) ───
export const getPublicAgendaBySlugOrId = cache(async (idOrSlug: string): Promise<AgendaKegiatan | null> => {
  try {
    const supabase = createPublicClient();
    const isUuid = UUID_REGEX.test(idOrSlug);

    let query = supabase
      .from("agendas")
      .select("*")
      .eq("is_published", true);

    query = isUuid ? query.eq("id", idOrSlug) : query.eq("slug", idOrSlug);

    const { data, error } = await query.maybeSingle();
    if (error || !data) {
      return null;
    }

    const [enriched] = await enrichAgendasWithItemsAndCounts([data as AgendaKegiatan]);
    return enriched || null;
  } catch (err) {
    console.error("[getPublicAgendaBySlugOrId] Error:", err);
    return null;
  }
});

export const getPublicParticipantCount = cache(async (agendaId: string): Promise<number> => {
  try {
    const supabase = getServiceRoleClient();
    const { count, error } = await supabase
      .from("volunteer_applications")
      .select("*", { count: "exact", head: true })
      .eq("agenda_id", agendaId)
      .or("status.is.null,status.eq.pending,status.eq.accepted");

    if (error) {
      console.error("[getPublicParticipantCount] Error:", error.message);
      return 0;
    }
    return count ?? 0;
  } catch (err) {
    console.error("[getPublicParticipantCount] Exception:", err);
    return 0;
  }
});
