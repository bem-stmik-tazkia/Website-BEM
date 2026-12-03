import { revalidatePath, revalidateTag, updateTag } from "next/cache";

type RevalidateTarget = string | { path: string; type: "page" | "layout" };

/**
 * Segarkan tag cache Next.js secara langsung (bukan stale-while-revalidate "max")
 * agar perubahan yang baru disimpan langsung terbaca tanpa menunggu refresh kedua.
 */
export function expireCacheTag(tag: string, fromServerAction: boolean) {
  try {
    if (fromServerAction) {
      updateTag(tag);
    } else {
      revalidateTag(tag, { expire: 0 });
    }
  } catch (err) {
    console.warn(`[cache-revalidation] Gagal expire tag "${tag}":`, err);
  }
}

function revalidateTargets(targets: RevalidateTarget[], contextLabel: string) {
  for (const target of targets) {
    try {
      if (typeof target === "string") {
        revalidatePath(target);
      } else {
        revalidatePath(target.path, target.type);
      }
    } catch (err) {
      console.warn(`[${contextLabel}] Gagal revalidate path:`, target, err);
    }
  }
}

export function revalidateBeritaCaches(options?: {
  fromServerAction?: boolean;
  slug?: string | null;
}) {
  const fromServerAction = options?.fromServerAction ?? true;
  expireCacheTag("berita", fromServerAction);

  const targets: RevalidateTarget[] = [
    "/admin",
    "/admin/berita",
    "/berita",
    { path: "/", type: "page" },
    { path: "/[locale]", type: "page" },
    { path: "/[locale]/berita", type: "page" },
  ];

  if (options?.slug) {
    targets.push(`/berita/${options.slug}`);
    targets.push({ path: `/[locale]/berita/${options.slug}`, type: "page" });
  }

  revalidateTargets(targets, "revalidateBeritaCaches");
}

export function revalidateAgendaCaches(options?: {
  fromServerAction?: boolean;
  agendaId?: string;
  slug?: string | null;
  includeDashboard?: boolean;
}) {
  const fromServerAction = options?.fromServerAction ?? true;
  expireCacheTag("agenda", fromServerAction);

  const targets: RevalidateTarget[] = [
    "/admin",
    "/admin/kegiatan",
    "/admin/dokumentasi",
    "/agenda",
    "/dokumentasi",
    "/publikasi/dokumentasi",
    { path: "/[locale]/agenda", type: "page" },
    { path: "/[locale]/dokumentasi", type: "page" },
    { path: "/[locale]/publikasi/dokumentasi", type: "page" },
    { path: "/", type: "page" },
    { path: "/[locale]", type: "page" },
  ];

  if (options?.agendaId) {
    targets.push({ path: `/[locale]/agenda/${options.agendaId}`, type: "page" });
    targets.push({ path: `/[locale]/agenda/${options.agendaId}/apply`, type: "page" });
    targets.push(`/admin/kegiatan/${options.agendaId}/pendaftar`);
  }

  if (options?.slug) {
    targets.push({ path: `/[locale]/agenda/${options.slug}`, type: "page" });
    targets.push({ path: `/[locale]/agenda/${options.slug}/apply`, type: "page" });
  }

  if (options?.includeDashboard) {
    targets.push({ path: "/[locale]/dashboard", type: "page" });
    targets.push({ path: "/[locale]/dashboard/kegiatan", type: "page" });
  }

  revalidateTargets(targets, "revalidateAgendaCaches");
}

export function revalidateArtikelCaches(options?: { slug?: string | null }) {
  const targets: RevalidateTarget[] = [
    "/admin",
    "/admin/artikel",
    "/artikel",
    { path: "/[locale]/artikel", type: "page" },
    "/dashboard",
    { path: "/[locale]/dashboard", type: "page" },
    "/dashboard/artikel",
    { path: "/[locale]/dashboard/artikel", type: "page" },
  ];

  if (options?.slug) {
    targets.push(`/artikel/${options.slug}`);
    targets.push({ path: `/[locale]/artikel/${options.slug}`, type: "page" });
  }

  revalidateTargets(targets, "revalidateArtikelCaches");
}

export function revalidateKabinetCaches() {
  expireCacheTag("kabinet", true);
  revalidateTargets(
    [
      "/kabinet",
      { path: "/[locale]/kabinet", type: "page" },
      "/admin/kabinet",
    ],
    "revalidateKabinetCaches"
  );
}

export function revalidateSystemSettingsCaches() {
  expireCacheTag("system-settings", true);
  revalidateTargets(
    [
      { path: "/", type: "page" },
      { path: "/[locale]", type: "page" },
      "/admin/system-settings",
    ],
    "revalidateSystemSettingsCaches"
  );
}
