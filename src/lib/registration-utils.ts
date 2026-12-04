import type { DynamicFormField, RepeaterSubField } from "../types/agenda";

/**
 * Shared helpers for safe URL validation and image thumbnail resolution
 * in agenda/volunteer registration forms and admin reports.
 */

export function getSafeHttpsUrl(urlString: unknown): { href: string; hostname: string } | null {
  if (typeof urlString !== "string") return null;
  const trimmed = urlString.trim();
  if (!trimmed.startsWith("https://")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" && parsed.hostname) {
      return {
        href: parsed.toString(),
        hostname: parsed.hostname,
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Validates same-origin storage proxy URLs (`/storage/public_images/...`),
 * blocking traversal, whitespace, control characters, and inline SVGs.
 */
export function isSafeOwnProxyStorageUrl(urlString: unknown): string | null {
  if (typeof urlString !== "string") return null;
  const trimmed = urlString.trim();
  if (
    !trimmed ||
    trimmed.length > 500 ||
    !trimmed.startsWith("/storage/public_images/") ||
    trimmed.includes("..") ||
    /[\s\x00-\x1F\x7F]/.test(trimmed) ||
    trimmed.split(/[?#]/)[0].toLowerCase().endsWith(".svg")
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Accepts safe public HTTPS image URLs or same-origin `/storage/public_images/...` proxy URLs.
 */
export function getSafeAgendaImageUrl(urlString: unknown): { href: string } | null {
  const safeHttps = getSafeHttpsUrl(urlString);
  if (safeHttps) return { href: safeHttps.href };
  const safeProxy = isSafeOwnProxyStorageUrl(urlString);
  if (safeProxy) return { href: safeProxy };
  return null;
}

/**
 * Extracts Google Drive file ID from common Drive URLs (/file/d/<ID>/ or ?id=<ID>).
 */
export function extractGoogleDriveFileId(urlString: string): string | null {
  const fileMatch = urlString.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (fileMatch?.[1]) return fileMatch[1];

  try {
    const parsed = new URL(urlString);
    if (parsed.hostname.includes("drive.google.com")) {
      const idParam = parsed.searchParams.get("id");
      if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) {
        return idParam;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves a safe direct preview image URL for thumbnails & PDF photo reports.
 * Supports Supabase public storage URLs, direct raster image links, and Google Drive file links.
 */
export function getRegistrationImagePreviewUrl(rawValue: unknown): string | null {
  const safeProxy = isSafeOwnProxyStorageUrl(rawValue);
  if (safeProxy) {
    return safeProxy;
  }

  const safe = getSafeHttpsUrl(rawValue);
  if (!safe) return null;

  const { href, hostname } = safe;
  const lowerHost = hostname.toLowerCase();

  // Google Drive file link -> thumbnail endpoint
  if (lowerHost === "drive.google.com" || lowerHost.endsWith(".drive.google.com")) {
    const driveId = extractGoogleDriveFileId(href);
    if (driveId) {
      return `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`;
    }
    return null;
  }

  // Supabase storage image uploaded via /api/volunteer/upload or admin
  if (lowerHost.endsWith(".supabase.co") && href.includes("/storage/v1/object/public/")) {
    return href;
  }

  // Direct raster image URL (.jpg, .jpeg, .png, .webp, .gif, .avif)
  if (/\.(jpe?g|png|webp|gif|avif)(\?.*)?$/i.test(href)) {
    return href;
  }

  return null;
}

/**
 * Checks if a given value is a valid private registration storage path:
 * `pendaftaran/<agendaId>/<userId>/<filename>`
 * Optionally verifies ownership against expected agendaId and userId.
 */
export function isRegistrationPrivatePath(
  value: unknown,
  expectedScope?: { agendaId?: string; userId?: string | null }
): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = trimmed.match(
    /^pendaftaran\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([a-zA-Z0-9_.-]+)$/i
  );
  if (!match) return false;
  if (match[3].includes("..")) return false;
  if (
    expectedScope?.agendaId &&
    match[1].toLowerCase() !== expectedScope.agendaId.toLowerCase()
  ) {
    return false;
  }
  if (expectedScope?.userId !== undefined) {
    if (!expectedScope.userId) return false;
    if (match[2].toLowerCase() !== expectedScope.userId.toLowerCase()) {
      return false;
    }
  }
  return true;
}

/**
 * Checks if a given URL string points to our own Supabase public_images registration folder.
 */
export function isOwnRegistrationStorageUrl(urlString: string): boolean {
  if (typeof urlString === "string" && urlString.trim().startsWith("/storage/public_images/pendaftaran/") && !urlString.includes("..")) {
    return true;
  }
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return false;
  try {
    const baseHost = new URL(supabaseUrl).hostname.toLowerCase();
    const parsed = new URL(urlString);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === baseHost &&
      parsed.pathname.startsWith("/storage/v1/object/public/public_images/pendaftaran/")
    );
  } catch {
    return false;
  }
}

/**
 * Generates a normalized base slug for agendas from an explicit slug or title.
 */
export function buildBaseAgendaSlug(
  title?: string | null,
  explicitSlug?: string | null
): string {
  const source = (explicitSlug || "").trim() || (title || "").trim();
  const normalized = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "");
  return normalized || `kegiatan-${Date.now()}`;
}

/**
 * Parses a positive integer quota from number or numeric string inputs.
 * Returns null for empty, zero, negative, or non-numeric values.
 */
export function parsePositiveQuota(rawQuota: unknown): number | null {
  if (rawQuota === null || rawQuota === undefined || rawQuota === "") return null;
  const parsed = typeof rawQuota === "number" ? rawQuota : Number(String(rawQuota).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

export function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined,
  colName: string
): boolean {
  if (!error) return false;
  const msg = (error.message || "").toLowerCase();
  return (
    msg.includes(colName.toLowerCase()) &&
    (error.code === "PGRST204" ||
      error.code === "42703" ||
      msg.includes("schema cache") ||
      msg.includes("does not exist") ||
      msg.includes("column"))
  );
}

/**
 * Formats server/database save errors into clear Indonesian messages safe to return
 * to admin clients (avoiding redacted Next.js production Server Component errors).
 */
export function formatAgendaSaveErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: unknown }).message || "")
      : String(err || "");
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";
  const lower = raw.toLowerCase();

  if (lower.includes("unauthorized") || lower.includes("forbidden")) {
    return "Sesi admin tidak valid atau sudah berakhir. Silakan muat ulang halaman lalu login ulang.";
  }

  if (
    (lower.includes("extra_fields") && (lower.includes("schema cache") || lower.includes("column"))) ||
    lower.includes("agenda_items") && lower.includes("does not exist")
  ) {
    return "Struktur database belum diperbarui (kolom/tabel item pendaftaran belum ada). Jalankan file migrasi SQL 20261125131500_multi_item_agenda_and_status.sql dan 20261125150000_add_item_extra_fields.sql di Supabase SQL Editor.";
  }

  if (lower.includes("allow_multiple_items")) {
    return "Kolom allow_multiple_items belum tersedia di database. Jalankan migrasi SQL 20261125131500_multi_item_agenda_and_status.sql di Supabase SQL Editor.";
  }

  if (lower.includes("registration_open_at")) {
    return "Kolom registration_open_at belum tersedia di database. Jalankan migrasi SQL 20261130090000_add_registration_open_at.sql di Supabase SQL Editor.";
  }

  if (code === "23505" || lower.includes("duplicate key")) {
    return "Slug atau judul kegiatan bentrok dengan data yang sudah ada. Silakan coba simpan kembali.";
  }

  return raw.trim() || "Terjadi kesalahan saat menyimpan data ke database.";
}

function parseWibInstant(
  value?: string | null,
  defaultBoundary: "start" | "end" = "end"
): Date | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const defaultTime = defaultBoundary === "start" ? "00:00:00" : "23:59:59";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T${defaultTime}+07:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const localMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/);
  if (localMatch) {
    const sec = localMatch[3] || (localMatch[2] === "23:59" ? "59" : "00");
    const parsed = new Date(`${localMatch[1]}T${localMatch[2]}:${sec}+07:00`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function splitWibDateTime(
  value?: string | null,
  defaultBoundary: "start" | "end" = "end"
): { date: string; time: string } {
  const defaultTime = defaultBoundary === "start" ? "00:00" : "23:59";
  if (!value || typeof value !== "string" || !value.trim()) {
    return { date: "", time: defaultTime };
  }
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { date: trimmed, time: defaultTime };
  }

  const instant = parseWibInstant(trimmed, defaultBoundary);
  if (!instant) {
    return { date: trimmed.split("T")[0] || "", time: defaultTime };
  }

  const datePart = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);

  const rawTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instant);

  const normalizedTime = rawTime.startsWith("24:") ? `00:${rawTime.slice(3)}` : rawTime;
  return { date: datePart, time: normalizedTime };
}

function combineWibDateTime(
  dateStr?: string | null,
  timeStr?: string | null,
  defaultTime: "00:00" | "23:59" = "23:59"
): string | null {
  const cleanDate = (dateStr || "").trim().split("T")[0];
  if (!cleanDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return null;
  }
  const cleanTime = (timeStr || "").trim();
  const validTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(cleanTime) ? cleanTime : defaultTime;
  const sec = validTime === "23:59" ? "59" : "00";
  return `${cleanDate}T${validTime}:${sec}+07:00`;
}

/**
 * Parses a registration deadline string into an exact closing Date instant.
 * Legacy date-only values ("YYYY-MM-DD") default to 23:59:59 WIB (+07:00).
 * Local datetime strings without offset ("YYYY-MM-DDTHH:mm") are treated as WIB (+07:00).
 */
export function parseDeadlineInstant(deadline?: string | null): Date | null {
  return parseWibInstant(deadline, "end");
}

/**
 * Parses a registration opening string into an exact opening Date instant.
 * Date-only values ("YYYY-MM-DD") default to 00:00:00 WIB (+07:00).
 */
export function parseRegistrationOpenInstant(openAt?: string | null): Date | null {
  return parseWibInstant(openAt, "start");
}

/**
 * Splits a deadline (YYYY-MM-DD or ISO timestamp) into Asia/Jakarta date (YYYY-MM-DD)
 * and time (HH:mm) parts for form inputs.
 */
export function splitDeadlineWib(deadline?: string | null): { date: string; time: string } {
  return splitWibDateTime(deadline, "end");
}

/**
 * Splits a registration opening timestamp into Asia/Jakarta date (YYYY-MM-DD) and time (HH:mm).
 */
export function splitRegistrationOpenWib(openAt?: string | null): { date: string; time: string } {
  return splitWibDateTime(openAt, "start");
}

/**
 * Combines a calendar date (YYYY-MM-DD) and closing time (HH:mm) in Asia/Jakarta (+07:00)
 * into an ISO-8601 timestamp string for storage.
 */
export function combineDeadlineWib(
  dateStr?: string | null,
  timeStr?: string | null
): string | null {
  return combineWibDateTime(dateStr, timeStr, "23:59");
}

/**
 * Combines a calendar date (YYYY-MM-DD) and opening time (HH:mm) in Asia/Jakarta (+07:00)
 * into an ISO-8601 timestamp string for storage.
 */
export function combineRegistrationOpenWib(
  dateStr?: string | null,
  timeStr?: string | null
): string | null {
  return combineWibDateTime(dateStr, timeStr, "00:00");
}

export const DEFAULT_REPEATER_SUB_FIELDS: RepeaterSubField[] = [
  { key: "nama", label: "Nama Lengkap", type: "text", placeholder: "Contoh: Ahmad Fauzi", required: true },
  {
    key: "jurusan",
    label: "Jurusan / Prodi",
    type: "select",
    placeholder: "Pilih Jurusan / Prodi",
    options: ["Teknik Informatika (TI)", "Sistem Informasi (SI)"],
    required: true,
  },
  { key: "kelas", label: "Kelas / Angkatan", type: "text", placeholder: "Contoh: 24A", required: true },
];

export function getRepeaterSubFields(
  field?: Pick<DynamicFormField, "sub_fields"> | null
): RepeaterSubField[] {
  if (Array.isArray(field?.sub_fields) && field.sub_fields.length > 0) {
    return field.sub_fields.filter(
      (sf) => sf && typeof sf.key === "string" && sf.key.trim() && typeof sf.label === "string"
    );
  }
  return DEFAULT_REPEATER_SUB_FIELDS;
}

export function createEmptyRepeaterRow(subFields: RepeaterSubField[]): Record<string, string> {
  const row: Record<string, string> = {};
  for (const sf of subFields) {
    row[sf.key] = "";
  }
  return row;
}

export function isRepeaterRowEmpty(row: Record<string, string>): boolean {
  return Object.values(row).every((val) => !String(val ?? "").trim());
}

/**
 * Parses a repeater field value stored as a JSON array of string-valued row objects.
 * Returns null if the raw value is not a valid JSON array of objects.
 */
export function parseRepeaterValue(rawValue: unknown): Record<string, string>[] | null {
  if (Array.isArray(rawValue)) {
    return rawValue
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      .map((item) => {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(item)) {
          clean[k] = typeof v === "string" ? v : v == null ? "" : String(v);
        }
        return clean;
      });
  }
  if (typeof rawValue !== "string") return null;
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      .map((item) => {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(item)) {
          clean[k] = typeof v === "string" ? v : v == null ? "" : String(v);
        }
        return clean;
      });
  } catch {
    return null;
  }
}

export function formatRepeaterRow(
  row: Record<string, string>,
  subFields?: RepeaterSubField[]
): string {
  const cols =
    Array.isArray(subFields) && subFields.length > 0
      ? subFields.map((sf) => sf.key)
      : Object.keys(row);
  return cols
    .map((k) => String(row[k] ?? "").trim())
    .filter(Boolean)
    .join(" - ");
}

/**
 * Formats a repeater field JSON value into a readable multi-line numbered list
 * (e.g. "1. Ahmad Fauzi - TI - 24A\n2. Budi Santoso - SI - 24B") for exports & reports.
 */
export function formatRepeaterValueText(
  rawValue: unknown,
  subFields?: RepeaterSubField[]
): string {
  const rows = parseRepeaterValue(rawValue);
  if (!rows) {
    return typeof rawValue === "string" ? rawValue : "";
  }
  const nonEmpty = rows.filter((r) => !isRepeaterRowEmpty(r));
  if (nonEmpty.length === 0) return "";
  return nonEmpty
    .map((row, idx) => `${idx + 1}. ${formatRepeaterRow(row, subFields)}`)
    .join("\n");
}

export function splitItemVariantName(name: string): {
  baseName: string;
  variantLabel: string | null;
} {
  const trimmed = (name || "").trim();
  const dashMatch = trimmed.match(/^(.*?)\s+[—–-]\s+(.+)$/);
  if (dashMatch && dashMatch[1].trim() && dashMatch[2].trim()) {
    return {
      baseName: dashMatch[1].trim(),
      variantLabel: dashMatch[2].trim(),
    };
  }
  const parenMatch = trimmed.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (parenMatch && parenMatch[1].trim() && parenMatch[2].trim()) {
    return {
      baseName: parenMatch[1].trim(),
      variantLabel: parenMatch[2].trim(),
    };
  }
  return { baseName: trimmed, variantLabel: null };
}

export interface GroupedAgendaItem<T> {
  key: string;
  baseName: string;
  isGrouped: boolean;
  totalFilled: number;
  totalQuota: number | null;
  variants: Array<{
    item: T;
    index: number;
    variantLabel: string;
  }>;
}

/**
 * Groups agenda sub-items that share the same base branch name (e.g. "Badminton — Putra"
 * and "Badminton — Putri") into one logical group while summing their quotas and filled counts.
 * Single items (even with a dash in their name) remain standalone unless 2+ items share a prefix.
 */
export function groupAgendaItems<
  T extends { id?: string; name: string; quota?: number | null; filled_count?: number }
>(items: T[]): GroupedAgendaItem<T>[] {
  const prefixCounts = new Map<string, number>();
  const parsed = items.map((item) => {
    const split = splitItemVariantName(item.name);
    if (split.variantLabel) {
      const norm = split.baseName.toLowerCase();
      prefixCounts.set(norm, (prefixCounts.get(norm) || 0) + 1);
    }
    return { item, split };
  });

  const groups: GroupedAgendaItem<T>[] = [];
  const groupIndexByNorm = new Map<string, number>();

  parsed.forEach(({ item, split }, index) => {
    const norm = split.baseName.toLowerCase();
    const canGroup = Boolean(split.variantLabel && (prefixCounts.get(norm) || 0) >= 2);
    const filled = item.filled_count || 0;
    const quota = typeof item.quota === "number" ? item.quota : null;

    if (canGroup && split.variantLabel) {
      const existingIdx = groupIndexByNorm.get(norm);
      if (existingIdx !== undefined) {
        const group = groups[existingIdx];
        group.variants.push({
          item,
          index,
          variantLabel: split.variantLabel,
        });
        group.totalFilled += filled;
        if (group.totalQuota !== null && quota !== null) {
          group.totalQuota += quota;
        } else {
          group.totalQuota = null;
        }
        return;
      }

      groupIndexByNorm.set(norm, groups.length);
      groups.push({
        key: `group_${norm}`,
        baseName: split.baseName,
        isGrouped: true,
        totalFilled: filled,
        totalQuota: quota,
        variants: [
          {
            item,
            index,
            variantLabel: split.variantLabel,
          },
        ],
      });
      return;
    }

    groups.push({
      key: item.id || `item_${index}`,
      baseName: item.name,
      isGrouped: false,
      totalFilled: filled,
      totalQuota: quota,
      variants: [
        {
          item,
          index,
          variantLabel: item.name,
        },
      ],
    });
  });

  return groups;
}

const VARIANT_TRANSLATIONS: Record<string, Record<string, string>> = {
  putra: { en: "Men's", ar: "الرجال", fr: "Hommes", ja: "男子" },
  pria: { en: "Men's", ar: "الرجال", fr: "Hommes", ja: "男子" },
  "laki-laki": { en: "Men's", ar: "الرجال", fr: "Hommes", ja: "男子" },
  "laki laki": { en: "Men's", ar: "الرجال", fr: "Hommes", ja: "男子" },
  putri: { en: "Women's", ar: "السيدات", fr: "Femmes", ja: "女子" },
  wanita: { en: "Women's", ar: "السيدات", fr: "Femmes", ja: "女子" },
  perempuan: { en: "Women's", ar: "السيدات", fr: "Femmes", ja: "女子" },
  campuran: { en: "Mixed", ar: "مختلط", fr: "Mixte", ja: "混合" },
  "tunggal putra": { en: "Men's Singles", ar: "فردي رجال", fr: "Simple Hommes", ja: "男子シングルス" },
  "tunggal putri": { en: "Women's Singles", ar: "فردي سيدات", fr: "Simple Femmes", ja: "女子シングルス" },
  "ganda putra": { en: "Men's Doubles", ar: "زوجي رجال", fr: "Double Hommes", ja: "男子ダブルス" },
  "ganda putri": { en: "Women's Doubles", ar: "زوجي سيدات", fr: "Double Femmes", ja: "女子ダブルス" },
  "ganda campuran": { en: "Mixed Doubles", ar: "زوجي مختلط", fr: "Double Mixte", ja: "混合ダブルス" },
};

/**
 * Localizes common Indonesian competition variant labels ("Putra", "Putri", "Campuran", etc.)
 * accurately so machine translation never turns them into literal "Son" / "Princess".
 */
export function localizeVariantLabel(
  rawVariant: string,
  locale: string,
  fallbackTranslated?: string | null
): string {
  const baseLoc = (locale || "id").toLowerCase().split("-")[0];
  if (baseLoc === "id") return rawVariant;
  const key = rawVariant.trim().toLowerCase().replace(/\s+/g, " ");
  const mapped = VARIANT_TRANSLATIONS[key]?.[baseLoc];
  if (mapped) return mapped;
  return fallbackTranslated?.trim() || rawVariant;
}

/**
 * Detects embedded in-app browsers (WhatsApp, Instagram, Facebook, Line, TikTok WebViews)
 * where Google OAuth and Captcha widgets frequently fail.
 */
export function isInAppBrowser(userAgent: string): boolean {
  if (!userAgent) return false;
  return /(WhatsApp|FBAN|FBAV|Instagram|Line\/|BytedanceWebview|musical_ly|TikTok)/i.test(
    userAgent
  );
}
