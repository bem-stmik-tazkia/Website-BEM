import "server-only";
import { after } from "next/server";
import { getServiceRoleClient } from "@/lib/auth";
import { isRegistrationPrivatePath } from "@/lib/registration-utils";
import { collectPublicImagePathsFromUnknown } from "@/lib/storage-paths";

const MISSING_TABLE_CODES = new Set(["42P01", "PGRST205"]);
const REMOVE_BATCH_SIZE = 100;

export interface OrphanStorageFile {
  path: string;
  size: number;
  createdAt: string | null;
}

export interface OrphanStorageScanResult {
  totalBucketFiles: number;
  referencedFilesCount: number;
  orphanCount: number;
  totalOrphanBytes: number;
  skippedRecentCount: number;
  orphans: OrphanStorageFile[];
}

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code && MISSING_TABLE_CODES.has(error.code)) return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("schema cache");
}

async function fetchReferencedPublicImageSet(
  service: ReturnType<typeof getServiceRoleClient>
): Promise<{ referenced: Set<string>; safeToDelete: boolean; error?: string }> {
  const referenced = new Set<string>();

  const queries = [
    {
      name: "berita",
      optional: false,
      run: () => service.from("berita").select("image_url, content"),
    },
    {
      name: "agendas",
      optional: false,
      run: () => service.from("agendas").select("image_url, gallery, description, speakers, form_schema"),
    },
    {
      name: "agenda_items",
      optional: true,
      run: () => service.from("agenda_items").select("description, rulebook_url, extra_fields"),
    },
    {
      name: "articles",
      optional: true,
      run: () => service.from("articles").select("cover_url, content"),
    },
    {
      name: "article_revisions",
      optional: true,
      run: () => service.from("article_revisions").select("cover_url, content"),
    },
    {
      name: "kabinet_profiles",
      optional: false,
      run: () => service.from("kabinet_profiles").select("pengurus_inti, proker_utama, departemen"),
    },
    {
      name: "profiles",
      optional: true,
      run: () => service.from("profiles").select("avatar_url"),
    },
    {
      name: "certificate_templates",
      optional: true,
      run: () => service.from("certificate_templates").select("background_image_url, signers"),
    },
    {
      name: "certificates",
      optional: true,
      run: () => service.from("certificates").select("custom_file_url, render_snapshot"),
    },
    {
      name: "volunteer_applications",
      optional: true,
      run: () => service.from("volunteer_applications").select("responses"),
    },
  ];

  const results = await Promise.all(
    queries.map(async (q) => ({
      name: q.name,
      optional: q.optional,
      res: await q.run(),
    }))
  );

  for (const item of results) {
    if (item.res.error) {
      if (item.optional && isMissingTableError(item.res.error)) {
        continue;
      }
      // Fail safe: jika salah satu tabel inti gagal dibaca, batalkan penghapusan
      // agar file yang masih direferensikan tidak pernah ikut terhapus.
      return {
        referenced,
        safeToDelete: false,
        error: `Gagal memeriksa referensi tabel ${item.name}: ${item.res.error.message}`,
      };
    }

    collectPublicImagePathsFromUnknown(item.res.data || [], undefined, new Set(), referenced);
  }

  return { referenced, safeToDelete: true };
}

/**
 * Deletes `public_images` files matching `candidateInputs` ONLY when they are no longer
 * referenced anywhere in the database.
 */
export async function cleanupUnreferencedPublicImages(
  candidateInputs: unknown[],
  contextLabel = "cleanupUnreferencedPublicImages"
): Promise<{ deletedCount: number; paths: string[] }> {
  const candidates = collectPublicImagePathsFromUnknown(candidateInputs);
  if (candidates.length === 0) {
    return { deletedCount: 0, paths: [] };
  }

  try {
    const service = getServiceRoleClient();
    const { referenced, safeToDelete, error } = await fetchReferencedPublicImageSet(service);
    if (!safeToDelete) {
      console.warn(`[${contextLabel}] Cleanup aborted safely:`, error);
      return { deletedCount: 0, paths: [] };
    }

    const unreferenced = candidates.filter((path) => !referenced.has(path));
    if (unreferenced.length === 0) {
      return { deletedCount: 0, paths: [] };
    }

    const removedPaths: string[] = [];
    for (let i = 0; i < unreferenced.length; i += REMOVE_BATCH_SIZE) {
      const batch = unreferenced.slice(i, i + REMOVE_BATCH_SIZE);
      const { error: remErr } = await service.storage.from("public_images").remove(batch);
      if (remErr) {
        console.warn(`[${contextLabel}] Storage remove error:`, remErr.message);
      } else {
        removedPaths.push(...batch);
      }
    }

    return { deletedCount: removedPaths.length, paths: removedPaths };
  } catch (err) {
    console.warn(`[${contextLabel}] Cleanup exception:`, err);
    return { deletedCount: 0, paths: [] };
  }
}

/**
 * Schedules background `public_images` cleanup via Next.js `after()` when available.
 */
export function scheduleUnreferencedPublicImageCleanup(
  candidateInputs: unknown[],
  contextLabel = "storage-cleanup"
): void {
  const candidates = collectPublicImagePathsFromUnknown(candidateInputs);
  if (candidates.length === 0) return;

  const task = async () => {
    await cleanupUnreferencedPublicImages(candidates, contextLabel);
  };

  try {
    after(task);
  } catch {
    void task();
  }
}

/**
 * Deletes unreferenced paths from the private `registration_private` bucket.
 */
export async function cleanupUnreferencedRegistrationPrivatePaths(
  candidatePaths: string[],
  contextLabel = "cleanupRegistrationPrivate"
): Promise<number> {
  const uniquePaths = Array.from(
    new Set(candidatePaths.filter((p): p is string => isRegistrationPrivatePath(p)))
  );
  if (uniquePaths.length === 0) return 0;

  try {
    const service = getServiceRoleClient();
    const { data: rows, error: queryErr } = await service
      .from("volunteer_applications")
      .select("responses");

    if (queryErr || !rows) {
      console.warn(`[${contextLabel}] Private storage cleanup aborted safely:`, queryErr?.message);
      return 0;
    }

    const serializedResponses = rows.map((row) =>
      typeof row.responses === "string" ? row.responses : JSON.stringify(row.responses ?? "")
    );

    const toRemove = uniquePaths.filter(
      (privatePath) => !serializedResponses.some((blob) => blob.includes(privatePath))
    );

    let removed = 0;
    for (let i = 0; i < toRemove.length; i += REMOVE_BATCH_SIZE) {
      const batch = toRemove.slice(i, i + REMOVE_BATCH_SIZE);
      const { error } = await service.storage.from("registration_private").remove(batch);
      if (!error) removed += batch.length;
    }
    return removed;
  } catch (err) {
    console.warn(`[${contextLabel}] Private storage cleanup skipped:`, err);
    return 0;
  }
}

export async function listAllBucketFiles(
  service: ReturnType<typeof getServiceRoleClient>,
  bucket: string
): Promise<OrphanStorageFile[]> {
  const collected: OrphanStorageFile[] = [];
  const queue: string[] = [""];
  const visitedDirs = new Set<string>();

  while (queue.length > 0) {
    const prefix = queue.shift()!;
    if (visitedDirs.has(prefix)) continue;
    visitedDirs.add(prefix);

    let offset = 0;
    const pageSize = 1000;
    while (true) {
      const { data, error } = await service.storage
        .from(bucket)
        .list(prefix, { limit: pageSize, offset });

      if (error || !data || data.length === 0) {
        break;
      }

      for (const entry of data) {
        if (!entry.name || entry.name === ".emptyFolderPlaceholder") continue;
        const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;

        // Folder entries in Supabase Storage have id === null
        if (entry.id === null) {
          queue.push(fullPath);
        } else {
          const size = Number((entry.metadata as Record<string, unknown> | null)?.size || 0);
          collected.push({
            path: fullPath,
            size: Number.isFinite(size) ? size : 0,
            createdAt: entry.created_at || entry.updated_at || null,
          });
        }
      }

      if (data.length < pageSize) break;
      offset += pageSize;
    }
  }

  return collected;
}

/**
 * Scans all files in `public_images` and reports files not referenced in any database table
 * (skipping files uploaded within `gracePeriodMinutes` so active form editors are unaffected).
 */
export async function scanOrphanPublicImages(
  gracePeriodMinutes = 15
): Promise<OrphanStorageScanResult> {
  const service = getServiceRoleClient();
  const [allFiles, refResult] = await Promise.all([
    listAllBucketFiles(service, "public_images"),
    fetchReferencedPublicImageSet(service),
  ]);

  if (!refResult.safeToDelete) {
    throw new Error(refResult.error || "Gagal memverifikasi referensi database.");
  }

  const cutoffMs = Date.now() - Math.max(0, gracePeriodMinutes) * 60 * 1000;
  const orphans: OrphanStorageFile[] = [];
  let totalOrphanBytes = 0;
  let skippedRecentCount = 0;

  for (const file of allFiles) {
    if (refResult.referenced.has(file.path)) continue;

    if (file.createdAt && gracePeriodMinutes > 0) {
      const createdMs = new Date(file.createdAt).getTime();
      if (Number.isFinite(createdMs) && createdMs > cutoffMs) {
        skippedRecentCount++;
        continue;
      }
    }

    orphans.push(file);
    totalOrphanBytes += file.size;
  }

  orphans.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

  return {
    totalBucketFiles: allFiles.length,
    referencedFilesCount: refResult.referenced.size,
    orphanCount: orphans.length,
    totalOrphanBytes,
    skippedRecentCount,
    orphans,
  };
}

/**
 * Deletes confirmed orphan files in `public_images` after checking database references.
 */
export async function purgeOrphanPublicImages(
  gracePeriodMinutes = 15
): Promise<{ deletedCount: number; freedBytes: number }> {
  const scan = await scanOrphanPublicImages(gracePeriodMinutes);
  if (scan.orphans.length === 0) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  const service = getServiceRoleClient();
  let deletedCount = 0;
  let freedBytes = 0;

  for (let i = 0; i < scan.orphans.length; i += REMOVE_BATCH_SIZE) {
    const batch = scan.orphans.slice(i, i + REMOVE_BATCH_SIZE);
    const paths = batch.map((f) => f.path);
    const { error } = await service.storage.from("public_images").remove(paths);
    if (!error) {
      deletedCount += batch.length;
      freedBytes += batch.reduce((sum, f) => sum + f.size, 0);
    } else {
      console.warn("[purgeOrphanPublicImages] Batch remove error:", error.message);
    }
  }

  return { deletedCount, freedBytes };
}
