import "server-only";
import { revalidatePath } from "next/cache";
import { getServiceRoleClient } from "@/lib/auth";
import {
  collectLegacySupabasePublicImagePathsFromUnknown,
  collectPublicImagePathsFromUnknown,
  replacePublicImagePathsInUnknown,
} from "@/lib/storage-paths";
import { isMissingTableError, listAllBucketFiles } from "@/lib/storage-cleanup";
import {
  revalidateAgendaCaches,
  revalidateArtikelCaches,
  revalidateBeritaCaches,
  revalidateKabinetCaches,
} from "@/lib/cache-revalidation";

const REMOVE_BATCH_SIZE = 100;

export interface MisplacedStorageItem {
  oldPath: string;
  newPath: string;
  targetFolder: string;
  sources: string[];
  size: number;
  action: "move" | "normalize_url";
}

export interface MisplacedStorageScanResult {
  totalMisplacedCount: number;
  moveCount: number;
  normalizeUrlCount: number;
  skippedSharedCount: number;
  missingInBucketCount: number;
  items: MisplacedStorageItem[];
}

export interface ReorganizeStorageResult {
  movedCount: number;
  updatedRowsCount: number;
  failedCount: number;
  skippedSharedCount: number;
}

interface FolderColumnRule {
  column: string;
  expectedTopFolder: string;
  targetPrefix: string;
  sourceLabel: string;
}

interface TableFolderRule {
  table: string;
  optional: boolean;
  columns: FolderColumnRule[];
  onUpdated?: () => void;
}

const TABLE_FOLDER_RULES: TableFolderRule[] = [
  {
    table: "profiles",
    optional: true,
    columns: [
      {
        column: "avatar_url",
        expectedTopFolder: "avatars",
        targetPrefix: "avatars",
        sourceLabel: "Foto Profil Pengguna",
      },
    ],
    onUpdated: () => {
      try {
        revalidatePath("/admin", "layout");
        revalidatePath("/[locale]/dashboard", "layout");
        revalidatePath("/[locale]/artikel", "page");
      } catch {}
    },
  },
  {
    table: "berita",
    optional: false,
    columns: [
      { column: "image_url", expectedTopFolder: "berita", targetPrefix: "berita", sourceLabel: "Cover Berita" },
      { column: "content", expectedTopFolder: "berita", targetPrefix: "berita", sourceLabel: "Konten Berita" },
    ],
    onUpdated: () => revalidateBeritaCaches({ fromServerAction: true }),
  },
  {
    table: "articles",
    optional: true,
    columns: [
      { column: "cover_url", expectedTopFolder: "artikel", targetPrefix: "artikel", sourceLabel: "Cover Artikel" },
      { column: "content", expectedTopFolder: "artikel", targetPrefix: "artikel", sourceLabel: "Konten Artikel" },
    ],
    onUpdated: () => revalidateArtikelCaches(),
  },
  {
    table: "article_revisions",
    optional: true,
    columns: [
      { column: "cover_url", expectedTopFolder: "artikel", targetPrefix: "artikel", sourceLabel: "Cover Revisi Artikel" },
      { column: "content", expectedTopFolder: "artikel", targetPrefix: "artikel", sourceLabel: "Konten Revisi Artikel" },
    ],
  },
  {
    table: "kabinet_profiles",
    optional: false,
    columns: [
      { column: "pengurus_inti", expectedTopFolder: "kabinet", targetPrefix: "kabinet", sourceLabel: "Pengurus Inti Kabinet" },
      { column: "proker_utama", expectedTopFolder: "kabinet", targetPrefix: "kabinet", sourceLabel: "Proker Utama Kabinet" },
      { column: "departemen", expectedTopFolder: "kabinet", targetPrefix: "kabinet", sourceLabel: "Departemen Kabinet" },
    ],
    onUpdated: () => revalidateKabinetCaches(),
  },
  {
    table: "agendas",
    optional: false,
    columns: [
      { column: "gallery", expectedTopFolder: "dokumentasi", targetPrefix: "dokumentasi", sourceLabel: "Galeri Dokumentasi" },
      { column: "image_url", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Poster Kegiatan" },
      { column: "description", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Deskripsi Kegiatan" },
      { column: "speakers", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Foto Pembicara" },
      { column: "form_schema", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Gambar Form Kegiatan" },
    ],
    onUpdated: () => revalidateAgendaCaches({ fromServerAction: true, includeDashboard: true }),
  },
  {
    table: "agenda_items",
    optional: true,
    columns: [
      { column: "description", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Deskripsi Item Kegiatan" },
      { column: "rulebook_url", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Dokumen Item Kegiatan" },
      { column: "extra_fields", expectedTopFolder: "kegiatan", targetPrefix: "kegiatan", sourceLabel: "Field Tambahan Item" },
    ],
  },
  {
    table: "certificate_templates",
    optional: true,
    columns: [
      {
        column: "background_image_url",
        expectedTopFolder: "certificates",
        targetPrefix: "certificates/migrated",
        sourceLabel: "Background Sertifikat",
      },
      {
        column: "signers",
        expectedTopFolder: "certificates",
        targetPrefix: "certificates/migrated",
        sourceLabel: "Tanda Tangan Sertifikat",
      },
    ],
    onUpdated: () => {
      try {
        revalidatePath("/admin/sertifikat", "layout");
      } catch {}
    },
  },
  {
    table: "certificates",
    optional: true,
    columns: [
      {
        column: "custom_file_url",
        expectedTopFolder: "certificates",
        targetPrefix: "certificates/migrated",
        sourceLabel: "File Sertifikat Custom",
      },
      {
        column: "render_snapshot",
        expectedTopFolder: "certificates",
        targetPrefix: "certificates/migrated",
        sourceLabel: "Snapshot Sertifikat",
      },
    ],
    onUpdated: () => {
      try {
        revalidatePath("/admin/sertifikat", "layout");
        revalidatePath("/[locale]/sertifikat", "page");
      } catch {}
    },
  },
  {
    table: "volunteer_applications",
    optional: true,
    columns: [
      {
        column: "responses",
        expectedTopFolder: "pendaftaran",
        targetPrefix: "pendaftaran/migrated",
        sourceLabel: "Berkas Pendaftaran",
      },
    ],
  },
];

function getTopFolder(relativePath: string): string {
  const parts = relativePath.split("/");
  return parts.length > 1 ? parts[0] : "";
}

function buildUniqueDestinationPath(
  oldPath: string,
  targetPrefix: string,
  occupiedPaths: Set<string>
): string {
  const baseName = oldPath.split("/").pop() || "file";
  let candidate = `${targetPrefix}/${baseName}`;
  if (!occupiedPaths.has(candidate)) {
    occupiedPaths.add(candidate);
    return candidate;
  }

  const dotIdx = baseName.lastIndexOf(".");
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const ext = dotIdx > 0 ? baseName.slice(dotIdx) : "";
  let counter = 1;
  while (occupiedPaths.has(candidate)) {
    candidate = `${targetPrefix}/${stem}_r${counter}${ext}`;
    counter++;
  }
  occupiedPaths.add(candidate);
  return candidate;
}

interface LoadedTableRows {
  rule: TableFolderRule;
  rows: Array<Record<string, unknown> & { id: string }>;
}

async function loadAllTablesAndMisplacedPlan(
  service: ReturnType<typeof getServiceRoleClient>
): Promise<{
  scan: MisplacedStorageScanResult;
  loadedTables: LoadedTableRows[];
}> {
  const [bucketFiles, tableResults] = await Promise.all([
    listAllBucketFiles(service, "public_images"),
    Promise.all(
      TABLE_FOLDER_RULES.map(async (rule) => {
        const selectCols = ["id", ...rule.columns.map((c) => c.column)].join(", ");
        const res = await service.from(rule.table).select(selectCols);
        return { rule, res };
      })
    ),
  ]);

  const bucketSizeMap = new Map<string, number>();
  const occupiedPaths = new Set<string>();
  for (const file of bucketFiles) {
    bucketSizeMap.set(file.path, file.size);
    occupiedPaths.add(file.path);
  }

  const loadedTables: LoadedTableRows[] = [];
  const pathUsage = new Map<
    string,
    { expectedFolders: Set<string>; targetPrefixes: Set<string>; sources: Set<string> }
  >();
  const legacyUrlPaths = new Set<string>();

  for (const { rule, res } of tableResults) {
    if (res.error) {
      if (rule.optional && isMissingTableError(res.error)) {
        continue;
      }
      throw new Error(`Gagal membaca tabel ${rule.table}: ${res.error.message}`);
    }

    const rows = ((res.data as unknown) as Array<Record<string, unknown> & { id: string }>) || [];
    loadedTables.push({ rule, rows });

    for (const row of rows) {
      for (const colRule of rule.columns) {
        const paths = collectPublicImagePathsFromUnknown(row[colRule.column]);
        for (const relPath of paths) {
          let usage = pathUsage.get(relPath);
          if (!usage) {
            usage = {
              expectedFolders: new Set<string>(),
              targetPrefixes: new Set<string>(),
              sources: new Set<string>(),
            };
            pathUsage.set(relPath, usage);
          }
          usage.expectedFolders.add(colRule.expectedTopFolder);
          usage.targetPrefixes.add(colRule.targetPrefix);
          usage.sources.add(colRule.sourceLabel);
        }

        const legacyPaths = collectLegacySupabasePublicImagePathsFromUnknown(row[colRule.column]);
        for (const legacyPath of legacyPaths) {
          legacyUrlPaths.add(legacyPath);
        }
      }
    }
  }

  const items: MisplacedStorageItem[] = [];
  let moveCount = 0;
  let normalizeUrlCount = 0;
  let skippedSharedCount = 0;
  let missingInBucketCount = 0;

  for (const [oldPath, usage] of pathUsage.entries()) {
    const currentTopFolder = getTopFolder(oldPath);

    // Jika file direferensikan oleh lebih dari 1 kategori folder berbeda,
    // biarkan tetap di tempatnya agar aman — tapi link domain panjangnya tetap bisa diringkas ke /storage/...
    if (usage.expectedFolders.size > 1) {
      if (!usage.expectedFolders.has(currentTopFolder)) {
        skippedSharedCount++;
      }
      if (legacyUrlPaths.has(oldPath)) {
        items.push({
          oldPath,
          newPath: oldPath,
          targetFolder: currentTopFolder || "general",
          sources: Array.from(usage.sources),
          size: bucketSizeMap.get(oldPath) || 0,
          action: "normalize_url",
        });
        normalizeUrlCount++;
      }
      continue;
    }

    const expectedFolder = Array.from(usage.expectedFolders)[0];
    const targetPrefix = Array.from(usage.targetPrefixes)[0];
    if (!expectedFolder || !targetPrefix) {
      continue;
    }

    if (currentTopFolder === expectedFolder) {
      if (legacyUrlPaths.has(oldPath)) {
        items.push({
          oldPath,
          newPath: oldPath,
          targetFolder: expectedFolder,
          sources: Array.from(usage.sources),
          size: bucketSizeMap.get(oldPath) || 0,
          action: "normalize_url",
        });
        normalizeUrlCount++;
      }
      continue;
    }

    if (!bucketSizeMap.has(oldPath)) {
      missingInBucketCount++;
      if (legacyUrlPaths.has(oldPath)) {
        items.push({
          oldPath,
          newPath: oldPath,
          targetFolder: expectedFolder,
          sources: Array.from(usage.sources),
          size: 0,
          action: "normalize_url",
        });
        normalizeUrlCount++;
      }
      continue;
    }

    const newPath = buildUniqueDestinationPath(oldPath, targetPrefix, occupiedPaths);
    items.push({
      oldPath,
      newPath,
      targetFolder: expectedFolder,
      sources: Array.from(usage.sources),
      size: bucketSizeMap.get(oldPath) || 0,
      action: "move",
    });
    moveCount++;
  }

  items.sort((a, b) => a.action.localeCompare(b.action) || a.targetFolder.localeCompare(b.targetFolder) || a.oldPath.localeCompare(b.oldPath));

  return {
    scan: {
      totalMisplacedCount: items.length,
      moveCount,
      normalizeUrlCount,
      skippedSharedCount,
      missingInBucketCount,
      items,
    },
    loadedTables,
  };
}

/**
 * Scans `public_images` references across all tables and reports files currently
 * stored in the wrong folder (e.g., profile avatars in `artikel/` or event galleries in `kabinet/`).
 */
export async function scanMisplacedPublicImages(): Promise<MisplacedStorageScanResult> {
  const service = getServiceRoleClient();
  const { scan } = await loadAllTablesAndMisplacedPlan(service);
  return scan;
}

/**
 * Safely copies misplaced `public_images` files into their proper feature folders,
 * rewrites DB URLs/JSONB/HTML cleanly, revalidates caches, and deletes the old objects
 * ONLY after every database reference update succeeds.
 */
export async function reorganizeMisplacedPublicImages(): Promise<ReorganizeStorageResult> {
  const service = getServiceRoleClient();
  const { scan, loadedTables } = await loadAllTablesAndMisplacedPlan(service);

  if (scan.items.length === 0) {
    return {
      movedCount: 0,
      updatedRowsCount: 0,
      failedCount: 0,
      skippedSharedCount: scan.skippedSharedCount,
    };
  }

  const copiedMap = new Map<string, string>();
  const rewriteMap = new Map<string, string>();
  let copyFailedCount = 0;

  for (const item of scan.items) {
    if (item.action === "normalize_url") {
      rewriteMap.set(item.oldPath, item.oldPath);
      continue;
    }

    const { error: copyErr } = await service.storage
      .from("public_images")
      .copy(item.oldPath, item.newPath);

    if (copyErr) {
      console.warn(`[reorganizeStorage] Copy failed (${item.oldPath} -> ${item.newPath}):`, copyErr.message);
      copyFailedCount++;
    } else {
      copiedMap.set(item.oldPath, item.newPath);
      rewriteMap.set(item.oldPath, item.newPath);
    }
  }

  if (rewriteMap.size === 0) {
    return {
      movedCount: 0,
      updatedRowsCount: 0,
      failedCount: copyFailedCount,
      skippedSharedCount: scan.skippedSharedCount,
    };
  }

  const blockedOldPaths = new Set<string>();
  const succeededOldPaths = new Set<string>();
  const rowFailedOldPaths = new Set<string>();
  let updatedRowsCount = 0;
  const updatedTableCallbacks = new Set<() => void>();

  for (const { rule, rows } of loadedTables) {
    for (const row of rows) {
      const updatePatch: Record<string, unknown> = {};
      const rowTouchedOldPaths = new Set<string>();

      for (const colRule of rule.columns) {
        const currentValue = row[colRule.column];
        const pathsInCell = collectPublicImagePathsFromUnknown(currentValue);
        const matchingOld = pathsInCell.filter((p) => rewriteMap.has(p));
        if (matchingOld.length === 0) continue;

        const rewritten = replacePublicImagePathsInUnknown(currentValue, rewriteMap, {
          preferProxy: true,
        });
        if (rewritten.changed) {
          updatePatch[colRule.column] = rewritten.value;
          for (const oldP of matchingOld) {
            rowTouchedOldPaths.add(oldP);
          }
        }
      }

      if (Object.keys(updatePatch).length === 0) continue;

      const { error: updateErr } = await service
        .from(rule.table)
        .update(updatePatch)
        .eq("id", row.id);

      if (updateErr) {
        console.warn(`[reorganizeStorage] DB update failed (${rule.table}#${row.id}):`, updateErr.message);
        for (const oldP of rowTouchedOldPaths) {
          blockedOldPaths.add(oldP);
          rowFailedOldPaths.add(oldP);
        }
      } else {
        updatedRowsCount++;
        for (const oldP of rowTouchedOldPaths) {
          succeededOldPaths.add(oldP);
        }
        if (rule.onUpdated) {
          updatedTableCallbacks.add(rule.onUpdated);
        }
      }
    }
  }

  // Jika ada copy baru yang semua update DB-nya gagal, bersihkan copy baru agar tidak menjadi yatim
  const rollbackNewPaths: string[] = [];
  for (const [oldPath, newPath] of copiedMap.entries()) {
    if (blockedOldPaths.has(oldPath) && !succeededOldPaths.has(oldPath)) {
      rollbackNewPaths.push(newPath);
    }
  }
  for (let i = 0; i < rollbackNewPaths.length; i += REMOVE_BATCH_SIZE) {
    await service.storage
      .from("public_images")
      .remove(rollbackNewPaths.slice(i, i + REMOVE_BATCH_SIZE));
  }

  const removableOldPaths: string[] = [];
  for (const oldPath of copiedMap.keys()) {
    if (!blockedOldPaths.has(oldPath)) {
      removableOldPaths.push(oldPath);
    }
  }

  let removedOldCount = 0;
  for (let i = 0; i < removableOldPaths.length; i += REMOVE_BATCH_SIZE) {
    const batch = removableOldPaths.slice(i, i + REMOVE_BATCH_SIZE);
    const { error: remErr } = await service.storage.from("public_images").remove(batch);
    if (!remErr) {
      removedOldCount += batch.length;
    } else {
      console.warn("[reorganizeStorage] Remove old files failed:", remErr.message);
    }
  }

  for (const revalidateFn of updatedTableCallbacks) {
    revalidateFn();
  }

  return {
    movedCount: removedOldCount,
    updatedRowsCount,
    failedCount: copyFailedCount + rowFailedOldPaths.size,
    skippedSharedCount: scan.skippedSharedCount,
  };
}
