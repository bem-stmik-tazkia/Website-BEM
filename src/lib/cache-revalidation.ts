import { revalidatePath, revalidateTag, updateTag } from "next/cache";
import { SUPPORTED_LOCALES } from "@/i18n/locales";

type RevalidateTarget = string | { path: string; type: "page" | "layout" };

function pushLocalizedPaths(targets: RevalidateTarget[], subPath: string) {
  const clean = subPath.startsWith("/") ? subPath : `/${subPath}`;
  targets.push(clean);
  for (const loc of SUPPORTED_LOCALES) {
    targets.push(`/${loc}${clean}`);
  }
}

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
    pushLocalizedPaths(targets, `/berita/${options.slug}`);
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
    pushLocalizedPaths(targets, `/agenda/${options.agendaId}`);
    pushLocalizedPaths(targets, `/agenda/${options.agendaId}/apply`);
    targets.push(`/admin/kegiatan/${options.agendaId}/pendaftar`);
  }

  if (options?.slug) {
    pushLocalizedPaths(targets, `/agenda/${options.slug}`);
    pushLocalizedPaths(targets, `/agenda/${options.slug}/apply`);
  }

  if (options?.includeDashboard) {
    targets.push({ path: "/[locale]/dashboard", type: "page" });
    targets.push({ path: "/[locale]/dashboard/kegiatan", type: "page" });
  }

  revalidateTargets(targets, "revalidateAgendaCaches");
}

export function revalidateArtikelCaches(options?: { slug?: string | null }) {
  expireCacheTag("artikel", true);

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
    pushLocalizedPaths(targets, `/artikel/${options.slug}`);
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
