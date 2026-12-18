import type { DynamicFormField, AgendaItem, VolunteerApplication } from "@/types/agenda";
import {
  getRepeaterSubFields,
  isRepeaterRowEmpty,
  parseRepeaterValue,
} from "@/lib/registration-utils";
import {
  CERTIFICATE_RECIPIENT_SLOT_IDS,
  type CertificateBlockPosition,
  type CertificateCsvRow,
  type CertificateDesignPreset,
  type CertificateDraggableBlockId,
  type CertificateFontFamily,
  type CertificateLanguage,
  type CertificateLayoutConfig,
  type CertificateQrPosition,
  type CertificateRecipientSlotId,
  type CertificateRecord,
  type CertificateRenderData,
  type CertificateSigner,
  type CertificateSignerMode,
  type CertificateTemplate,
} from "@/types/certificate";

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_FORMAT_REGEX = /^[A-Z0-9-]{6,40}$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

const ROMAN_MONTHS = [
  "I",
  "II",
  "III",
  "IV",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
  "XII",
] as const;

export const DEFAULT_CERTIFICATE_SIGNERS: CertificateSigner[] = [
  {
    name: "Ketua BEM STMIK Tazkia",
    role: "Ketua Badan Eksekutif Mahasiswa",
    signature_url: null,
    signature_mode: "qr-tte",
  },
  {
    name: "Ketua Pelaksana",
    role: "Ketua Panitia Kegiatan",
    signature_url: null,
    signature_mode: "qr-tte",
  },
];

export const CERTIFICATE_DESIGN_PRESETS: Array<{
  id: CertificateDesignPreset;
  label: string;
  description: string;
  primaryColor: string;
  accentColor: string;
}> = [
  {
    id: "classic-navy",
    label: "Klasik Resmi Navy & Emas",
    description: "Bingkai ganda navy khas BEM STMIK Tazkia dengan ornamen emas.",
    primaryColor: "#143470",
    accentColor: "#C89D3C",
  },
  {
    id: "emerald-gold",
    label: "Elegan Emerald & Gold",
    description: "Nuansa hijau zamrud akademik berpadu aksen garis geometris emas.",
    primaryColor: "#064E3B",
    accentColor: "#D4AF37",
  },
  {
    id: "modern-royal",
    label: "Modern Minimalis Royal",
    description: "Desain bersih bergaya modern dengan pita aksen biru-oranye.",
    primaryColor: "#1E3A8A",
    accentColor: "#EA580C",
  },
  {
    id: "custom-bg",
    label: "Background Kustom (Canva/Figma)",
    description: "Gunakan gambar desain sendiri sebagai latar sertifikat otomatis.",
    primaryColor: "#143470",
    accentColor: "#C89D3C",
  },
];

export function sanitizeCertificateText(raw: unknown, maxLength: number): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\uFFFD]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const codePoints = Array.from(cleaned);
  return codePoints.length > maxLength ? codePoints.slice(0, maxLength).join("") : cleaned;
}

/**
 * Removes decorative Unicode emojis/pictographs from formal titles before embedding
 * into WhatsApp protocol links, LinkedIn forms, or Satori Open Graph PNG cards.
 */
export function stripCertificateDecorativeEmojis(raw: unknown, maxLength = 160): string {
  const sanitized = sanitizeCertificateText(raw, maxLength * 2);
  if (!sanitized) return "";
  const stripped = sanitized
    .replace(/\p{Extended_Pictographic}[\uFE0E\uFE0F\u200D\p{Extended_Pictographic}]*/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return sanitizeCertificateText(stripped || sanitized, maxLength);
}

export function sanitizeCertificateMultilineText(
  raw: unknown,
  maxLength: number,
  maxLines = 16
): string {
  if (typeof raw !== "string") return "";
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .slice(0, Math.max(1, maxLines));
  return lines.join("\n").slice(0, maxLength).trim();
}

export const CERTIFICATE_TEAM_HEADER_PREFIX_RE =
  /^(?:tim|team|regu|klub|club|squad|kelompok|grup|group|divisi|kesebelasan)\b/i;

/**
 * Formats a team name so it reads cleanly with a "Tim " prefix when needed.
 */
export function formatCertificateTeamName(teamName: string): string {
  const clean = teamName.trim();
  if (!clean) return "";
  return CERTIFICATE_TEAM_HEADER_PREFIX_RE.test(clean) ? clean : `Tim ${clean}`;
}

/**
 * Splits a recipient_name value into an optional smaller team header line and member lines.
 * A single-line name is never demoted to a small team header so standalone team names stay prominent.
 */
export function splitRecipientTeamLines(
  raw: string | null | undefined,
  options?: { treatFirstLineAsTeam?: boolean; maxLines?: number }
): {
  allLines: string[];
  teamHeaderLine: string | null;
  memberLines: string[];
} {
  const maxLines = options?.maxLines ?? 16;
  const allLines =
    typeof raw === "string"
      ? raw
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, Math.max(1, maxLines))
      : [];

  if (allLines.length === 0) {
    return { allLines: [], teamHeaderLine: null, memberLines: [] };
  }

  if (allLines.length === 1) {
    return { allLines, teamHeaderLine: null, memberLines: allLines };
  }

  const isFirstTeamHeader =
    Boolean(options?.treatFirstLineAsTeam) ||
    CERTIFICATE_TEAM_HEADER_PREFIX_RE.test(allLines[0]);

  if (isFirstTeamHeader) {
    return {
      allLines,
      teamHeaderLine: allLines[0],
      memberLines: allLines.slice(1),
    };
  }

  return { allLines, teamHeaderLine: null, memberLines: allLines };
}

/**
 * Collapses a multi-line team/recipient name into a readable single-line label
 * for table cells, toast notifications, modal titles, filenames, and {PENERIMA}.
 */
export function formatRecipientInlineSummary(
  raw: string | null | undefined,
  options?: { maxNames?: number; separator?: string }
): string {
  if (typeof raw !== "string") return "";
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  if (lines.length === 1) return lines[0];

  const sep = options?.separator ?? ", ";
  const maxNames = options?.maxNames;
  if (typeof maxNames === "number" && maxNames > 0 && lines.length > maxNames) {
    return `${lines.slice(0, maxNames).join(sep)} (+${lines.length - maxNames} lainnya)`;
  }
  return lines.join(sep);
}

export function sanitizeHexColor(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed : undefined;
}

export function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function isValidCertificateCodeFormat(code: unknown): boolean {
  if (typeof code !== "string") return false;
  const clean = code.trim().toUpperCase();
  return CODE_FORMAT_REGEX.test(clean);
}

function isDisallowedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith("169.254.") ||
    host.startsWith("::ffff:") ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe[89ab][0-9a-f]:/i.test(host) ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    return true;
  }
  return false;
}

/**
 * Validates and sanitizes certificate asset/download URLs against XSS, SVG injection,
 * plaintext HTTP, credentials in URLs, and SSRF targets.
 */
export function sanitizeCertificateAssetUrl(
  rawUrl: unknown,
  options?: { allowPdf?: boolean }
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return null;

  if (trimmed === "/images/logo2.webp") return trimmed;
  if (
    trimmed.startsWith("/storage/public_images/certificates/") &&
    !trimmed.includes("..") &&
    !trimmed.toLowerCase().endsWith(".svg")
  ) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" || !parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  if (isDisallowedHostname(parsed.hostname)) return null;

  const lowerPath = parsed.pathname.toLowerCase();
  if (
    lowerPath.endsWith(".svg") ||
    lowerPath.endsWith(".html") ||
    lowerPath.endsWith(".htm") ||
    lowerPath.endsWith(".js")
  ) {
    return null;
  }

  if (!options?.allowPdf && lowerPath.endsWith(".pdf")) {
    return null;
  }

  return parsed.toString();
}

export function extractOwnCertificateStoragePath(urlString: string): string | null {
  const trimmed = urlString.trim();
  const proxyPrefix = "/storage/public_images/";
  if (trimmed.startsWith(proxyPrefix)) {
    const storagePath = decodeURIComponent(trimmed.slice(proxyPrefix.length).split(/[?#]/)[0] || "");
    if (storagePath.startsWith("certificates/") && !storagePath.includes("..")) {
      return storagePath;
    }
    return null;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return null;
  try {
    const baseHost = new URL(supabaseUrl).hostname.toLowerCase();
    const parsed = new URL(urlString);
    const marker = "/storage/v1/object/public/public_images/";
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === baseHost &&
      parsed.pathname.includes(marker)
    ) {
      const storagePath = decodeURIComponent(parsed.pathname.split(marker)[1] || "");
      if (storagePath.startsWith("certificates/") && !storagePath.includes("..")) {
        return storagePath;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export const CERTIFICATE_FONT_OPTIONS: Array<{
  id: CertificateFontFamily;
  label: string;
  description: string;
}> = [
  {
    id: "classic-serif",
    label: "Klasik Resmi (Playfair & Sans)",
    description: "Judul dan nama bergaya klasik resmi dengan isi mudah dibaca.",
  },
  {
    id: "modern-sans",
    label: "Modern Bersih (Plus Jakarta Sans)",
    description: "Semua teks modern, rapi, dan kontemporer.",
  },
  {
    id: "editorial-serif",
    label: "Akademik Elegan (Merriweather)",
    description: "Nuansa sertifikat akademik formal dengan serif penuh.",
  },
  {
    id: "geometric-sans",
    label: "Minimalis Canva (Montserrat)",
    description: "Gaya desain Canva modern yang tegas dan bersih.",
  },
  {
    id: "calligraphy-name",
    label: "Kaligrafi Nama (Great Vibes)",
    description: "Nama penerima bergaya tanda tangan sambung elegan, isi tetap rapi.",
  },
];

const VALID_FONT_FAMILIES = new Set<CertificateFontFamily>([
  "classic-serif",
  "modern-sans",
  "editorial-serif",
  "geometric-sans",
  "calligraphy-name",
]);

const VALID_LANGUAGES = new Set<CertificateLanguage>(["id", "en"]);

const VALID_QR_POSITIONS = new Set<CertificateQrPosition>([
  "bottom-left",
  "bottom-right",
  "top-right",
]);

const VALID_SIGNER_MODES = new Set<CertificateSignerMode>([
  "qr-tte",
  "image",
  "none",
]);

export function sanitizeSignerMode(
  rawMode: unknown,
  signatureUrl?: string | null
): CertificateSignerMode {
  if (typeof rawMode === "string" && VALID_SIGNER_MODES.has(rawMode as CertificateSignerMode)) {
    return rawMode as CertificateSignerMode;
  }
  return signatureUrl ? "image" : "qr-tte";
}

const VALID_DRAGGABLE_BLOCKS: CertificateDraggableBlockId[] = [
  "header",
  "number",
  "intro",
  ...CERTIFICATE_RECIPIENT_SLOT_IDS,
  "role",
  "activity",
  "qr",
  "signers",
];

const RECIPIENT_SLOT_SET = new Set<string>(CERTIFICATE_RECIPIENT_SLOT_IDS);

export function getRecipientSlotBlockId(index: number): CertificateRecipientSlotId {
  const clamped = Math.max(
    0,
    Math.min(CERTIFICATE_RECIPIENT_SLOT_IDS.length - 1, Math.floor(index))
  );
  return CERTIFICATE_RECIPIENT_SLOT_IDS[clamped] || "recipient";
}

export function isRecipientSlotBlockId(
  id: string | null | undefined
): id is CertificateRecipientSlotId {
  return typeof id === "string" && RECIPIENT_SLOT_SET.has(id);
}

function sanitizeBlockPositions(
  raw: unknown
): Partial<Record<CertificateDraggableBlockId, CertificateBlockPosition>> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const out: Partial<Record<CertificateDraggableBlockId, CertificateBlockPosition>> = {};
  let hasAny = false;

  for (const key of VALID_DRAGGABLE_BLOCKS) {
    const item = source[key];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const cleanEntry: CertificateBlockPosition = {};

    if (entry.x !== undefined && entry.x !== null) {
      const nx = Number(entry.x);
      if (Number.isFinite(nx)) {
        cleanEntry.x = Math.max(80, Math.min(2400, Math.round(nx)));
      }
    }
    if (entry.y !== undefined && entry.y !== null) {
      const ny = Number(entry.y);
      if (Number.isFinite(ny)) {
        cleanEntry.y = Math.max(60, Math.min(1690, Math.round(ny)));
      }
    }
    if (entry.scale !== undefined && entry.scale !== null) {
      const ns = Number(entry.scale);
      if (Number.isFinite(ns)) {
        cleanEntry.scale = Math.max(0.4, Math.min(2.5, Number(ns.toFixed(2))));
      }
    }
    if (entry.width !== undefined && entry.width !== null) {
      const nw = Number(entry.width);
      if (Number.isFinite(nw)) {
        cleanEntry.width = Math.max(220, Math.min(1920, Math.round(nw)));
      }
    }

    if (
      cleanEntry.x !== undefined ||
      cleanEntry.y !== undefined ||
      cleanEntry.scale !== undefined ||
      cleanEntry.width !== undefined
    ) {
      out[key] = cleanEntry;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

export function clampCertificateLayoutConfig(
  raw?: CertificateLayoutConfig | null
): CertificateLayoutConfig {
  if (!raw || typeof raw !== "object") return {};
  const offsetX = Number(raw.contentOffsetX ?? 0);
  const offset = Number(raw.contentOffsetY ?? 0);
  const opacity = Number(raw.overlayOpacity ?? 0);
  const qrPos =
    typeof raw.qrPosition === "string" && VALID_QR_POSITIONS.has(raw.qrPosition as CertificateQrPosition)
      ? (raw.qrPosition as CertificateQrPosition)
      : "bottom-left";

  return {
    textColor: sanitizeHexColor(raw.textColor),
    accentColor: sanitizeHexColor(raw.accentColor),
    showLogo: typeof raw.showLogo === "boolean" ? raw.showLogo : true,
    showBorder: typeof raw.showBorder === "boolean" ? raw.showBorder : true,
    showQr: typeof raw.showQr === "boolean" ? raw.showQr : true,
    showHeader: typeof raw.showHeader === "boolean" ? raw.showHeader : true,
    showNumber: typeof raw.showNumber === "boolean" ? raw.showNumber : true,
    showIntro: typeof raw.showIntro === "boolean" ? raw.showIntro : true,
    showRole: typeof raw.showRole === "boolean" ? raw.showRole : true,
    showActivityInfo:
      typeof raw.showActivityInfo === "boolean" ? raw.showActivityInfo : true,
    showActivityTitle:
      typeof raw.showActivityTitle === "boolean" ? raw.showActivityTitle : true,
    showActivityMeta:
      typeof raw.showActivityMeta === "boolean" ? raw.showActivityMeta : true,
    showSigners: typeof raw.showSigners === "boolean" ? raw.showSigners : true,
    qrPosition: qrPos,
    fontFamily:
      typeof raw.fontFamily === "string" &&
      VALID_FONT_FAMILIES.has(raw.fontFamily as CertificateFontFamily)
        ? (raw.fontFamily as CertificateFontFamily)
        : undefined,
    recipientItalic:
      typeof raw.recipientItalic === "boolean" ? raw.recipientItalic : false,
    certificateLanguage:
      typeof raw.certificateLanguage === "string" &&
      VALID_LANGUAGES.has(raw.certificateLanguage as CertificateLanguage)
        ? (raw.certificateLanguage as CertificateLanguage)
        : undefined,
    treatFirstLineAsTeam:
      typeof raw.treatFirstLineAsTeam === "boolean"
        ? raw.treatFirstLineAsTeam
        : undefined,
    teamHeaderScale:
      raw.teamHeaderScale !== undefined &&
      raw.teamHeaderScale !== null &&
      Number.isFinite(Number(raw.teamHeaderScale))
        ? Math.max(0.5, Math.min(1.8, Number(Number(raw.teamHeaderScale).toFixed(2))))
        : undefined,
    badgeText: raw.badgeText ? sanitizeCertificateText(raw.badgeText, 80) : undefined,
    institutionLabel:
      typeof raw.institutionLabel === "string"
        ? sanitizeCertificateText(raw.institutionLabel, 120)
        : undefined,
    numberLabelPrefix:
      typeof raw.numberLabelPrefix === "string"
        ? sanitizeCertificateText(raw.numberLabelPrefix, 40)
        : undefined,
    recipientIntroText:
      typeof raw.recipientIntroText === "string"
        ? sanitizeCertificateText(raw.recipientIntroText, 120)
        : undefined,
    roleIntroText:
      typeof raw.roleIntroText === "string"
        ? sanitizeCertificateText(raw.roleIntroText, 120)
        : undefined,
    contentOffsetX: Number.isFinite(offsetX)
      ? Math.max(-550, Math.min(550, Math.round(offsetX)))
      : 0,
    contentOffsetY: Number.isFinite(offset)
      ? Math.max(-220, Math.min(220, Math.round(offset)))
      : 0,
    overlayOpacity: Number.isFinite(opacity)
      ? Math.max(0, Math.min(0.9, Number(opacity.toFixed(2))))
      : 0,
    positions: sanitizeBlockPositions(raw.positions),
  };
}

export function resolveCertificateDescription(
  rawDescription: string | null | undefined,
  vars: {
    activity_title?: string | null;
    activity_date_label?: string | null;
    location?: string | null;
    role_title?: string | null;
    recipient_name?: string | null;
  }
): string {
  if (!rawDescription || typeof rawDescription !== "string") return "";
  return rawDescription
    .replace(/\{(ACARA|KEGIATAN)\}/gi, (vars.activity_title || "").trim())
    .replace(/\{TANGGAL\}/gi, (vars.activity_date_label || "").trim())
    .replace(/\{LOKASI\}/gi, (vars.location || "").trim())
    .replace(/\{PERAN\}/gi, (vars.role_title || "").trim())
    .replace(/\{PENERIMA\}/gi, formatRecipientInlineSummary(vars.recipient_name))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

/**
 * Generates an unpredictable 10-character (~50-bit entropy) public verification code.
 */
export function generateCertificateCode(date: Date = new Date()): string {
  const year = date.getFullYear();
  let suffix = "";

  if (
    typeof globalThis.crypto === "undefined" ||
    typeof globalThis.crypto.getRandomValues !== "function"
  ) {
    throw new Error("Secure cryptographic random generator is unavailable.");
  }

  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  for (let i = 0; i < bytes.length; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }

  return `TZK-${year}-${suffix}`;
}

export function extractSequenceFromCertificateNumber(
  certificateNumber: string,
  prefix?: string | null
): number | null {
  const cleanNumber = certificateNumber.trim();
  if (!cleanNumber) return null;

  const cleanPrefix = (prefix || "").trim().replace(/^\/+|\/+$/g, "");
  if (cleanPrefix.includes("{SEQ}")) {
    const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patternStr =
      "^" +
      escaped
        .replace(/\\\{SEQ\\\}/g, "(\\d+)")
        .replace(/\\\{ROMAN_MONTH\\\}/g, "[IVX]+")
        .replace(/\\\{YEAR\\\}/g, "\\d{4}") +
      "$";
    const match = cleanNumber.match(new RegExp(patternStr, "i"));
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  const leadingMatch = cleanNumber.match(/^\s*(\d+)\//);
  if (leadingMatch?.[1]) {
    const parsed = Number.parseInt(leadingMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  return null;
}

export function toRomanMonth(date: Date): string {
  const idx = date.getMonth();
  return ROMAN_MONTHS[idx] || "I";
}

/**
 * Formats an official Indonesian organization certificate number.
 * Supports optional placeholders {SEQ}, {ROMAN_MONTH}, {YEAR} inside prefix.
 */
export function formatCertificateNumber({
  prefix = "SERT/BEM-TAZKIA",
  sequence,
  issuedDate = new Date(),
}: {
  prefix?: string | null;
  sequence: number;
  issuedDate?: Date;
}): string {
  const seqStr = String(Math.max(1, Math.floor(sequence))).padStart(3, "0");
  const roman = toRomanMonth(issuedDate);
  const year = String(issuedDate.getFullYear());
  const cleanPrefix = (prefix || "SERT/BEM-TAZKIA").trim().replace(/^\/+|\/+$/g, "");

  if (
    cleanPrefix.includes("{SEQ}") ||
    cleanPrefix.includes("{ROMAN_MONTH}") ||
    cleanPrefix.includes("{YEAR}")
  ) {
    return cleanPrefix
      .replace(/\{SEQ\}/g, seqStr)
      .replace(/\{ROMAN_MONTH\}/g, roman)
      .replace(/\{YEAR\}/g, year);
  }

  return `${seqStr}/${cleanPrefix}/${roman}/${year}`;
}

export function formatIndonesianLongDate(input?: string | Date | null): string {
  if (!input) return "";
  const parsed = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(parsed.getTime())) {
    return typeof input === "string" ? input : "";
  }
  return parsed.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * Rewrites same-project Supabase public storage URLs to same-origin /storage/... paths
 * (backed by Next.js rewrite in next.config.ts) after validating URL safety.
 */
export function toSameOriginStorageUrl(url: string | null | undefined): string | null {
  const safeUrl = sanitizeCertificateAssetUrl(url, { allowPdf: false });
  if (!safeUrl) return null;
  if (safeUrl.startsWith("/")) return safeUrl;

  try {
    const parsed = new URL(safeUrl);
    const marker = "/storage/v1/object/public/";
    if (parsed.hostname.endsWith(".supabase.co") && parsed.pathname.includes(marker)) {
      const rest = parsed.pathname.split(marker)[1];
      if (rest && !rest.includes("..")) return `/storage/${rest}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeCertificateFilename(name: string): string {
  const safe = name
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, "")
    .replace(/\s+/g, "_");
  return safe || "E-Sertifikat";
}

export function getCertificateVerifyUrl(
  code: string,
  origin?: string,
  options?: { seal?: string | null; signerIndex?: number | null; locale?: string | null }
): string {
  const cleanCode = encodeURIComponent(code.trim().toUpperCase());
  const baseOrigin =
    origin?.replace(/\/+$/g, "") ||
    (typeof window !== "undefined" ? window.location.origin : "");
  const cleanLocale =
    options?.locale && /^(?:id|en|ar|fr|ja)$/i.test(options.locale.trim())
      ? options.locale.trim().toLowerCase()
      : null;
  const routePath = cleanLocale ? `/${cleanLocale}/sertifikat/${cleanCode}` : `/sertifikat/${cleanCode}`;
  const basePath = baseOrigin ? `${baseOrigin}${routePath}` : routePath;
  const params = new URLSearchParams();
  if (options?.seal && options.seal.trim()) {
    params.set("sig", options.seal.trim().toUpperCase());
  }
  if (
    typeof options?.signerIndex === "number" &&
    Number.isInteger(options.signerIndex) &&
    options.signerIndex >= 1 &&
    options.signerIndex <= 3
  ) {
    params.set("signer", String(options.signerIndex));
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export interface ParsedScannedCertificatePayload {
  code: string;
  sig: string | null;
  signer: string | null;
  targetPath: string;
}

const SEAL_PARAM_REGEX = /^(?=(?:[^A-F0-9]*[A-F0-9]){8,64})[A-F0-9-]+$/i;
const SIGNER_PARAM_REGEX = /^\d{1,2}$/;
const VERIFY_PATH_REGEX = /(?:^|\/)(?:(?:id|en|ar|fr|ja)\/)?sertifikat\/([^/?#]+)/i;

/**
 * Strips hyphens from HMAC seal parameters in QR payloads to keep QR density minimal
 * while retaining full verification compatibility.
 */
export function compactCertificateQrUrl(
  baseVerifyUrl: string,
  signerIndex?: number | null
): string {
  const fallback = "https://bem.stmik.tazkia.ac.id/sertifikat";
  const target = (baseVerifyUrl || fallback).trim();
  try {
    const parsed = new URL(target, "https://local.invalid");
    const sig = parsed.searchParams.get("sig");
    if (sig) {
      parsed.searchParams.set("sig", sig.replace(/-/g, "").toUpperCase());
    }
    if (
      typeof signerIndex === "number" &&
      Number.isInteger(signerIndex) &&
      signerIndex >= 0 &&
      signerIndex <= 2
    ) {
      parsed.searchParams.set("signer", String(signerIndex + 1));
    }
    return /^https?:\/\//i.test(target)
      ? parsed.toString()
      : `${parsed.pathname}${parsed.search}`;
  } catch {
    if (
      typeof signerIndex === "number" &&
      Number.isInteger(signerIndex) &&
      signerIndex >= 0 &&
      signerIndex <= 2
    ) {
      const sep = target.includes("?") ? "&" : "?";
      return `${target}${sep}signer=${signerIndex + 1}`;
    }
    return target;
  }
}

/**
 * Safely parses scanned QR payloads (raw code strings, relative paths, or full verification URLs)
 * and always returns an internal `/sertifikat/...` route so untrusted QRs cannot trigger open redirects.
 */
export function parseScannedCertificateQrPayload(
  rawPayload: string
): ParsedScannedCertificatePayload | null {
  if (typeof rawPayload !== "string") return null;
  const trimmed = rawPayload.trim();
  if (!trimmed || trimmed.length > 512) return null;

  const directCandidate = trimmed.toUpperCase();
  if (
    isValidCertificateCodeFormat(directCandidate) &&
    !trimmed.includes("/") &&
    !trimmed.includes(":")
  ) {
    return {
      code: directCandidate,
      sig: null,
      signer: null,
      targetPath: `/sertifikat/${encodeURIComponent(directCandidate)}`,
    };
  }

  try {
    const parsedUrl = new URL(trimmed, "https://local.invalid");
    const match = VERIFY_PATH_REGEX.exec(parsedUrl.pathname);
    if (!match?.[1]) return null;

    const cleanCode = safeDecodeURIComponent(match[1]).trim().toUpperCase();
    if (!isValidCertificateCodeFormat(cleanCode)) return null;

    const rawSig = parsedUrl.searchParams.get("sig")?.trim().toUpperCase() || null;
    const rawSigner = parsedUrl.searchParams.get("signer")?.trim() || null;

    const sig =
      rawSig && SEAL_PARAM_REGEX.test(rawSig)
        ? rawSig.replace(/-/g, "")
        : null;
    const signer = rawSigner && SIGNER_PARAM_REGEX.test(rawSigner) ? rawSigner : null;

    const nextParams = new URLSearchParams();
    if (sig) nextParams.set("sig", sig);
    if (signer) nextParams.set("signer", signer);
    const qs = nextParams.toString();

    return {
      code: cleanCode,
      sig,
      signer,
      targetPath: qs
        ? `/sertifikat/${encodeURIComponent(cleanCode)}?${qs}`
        : `/sertifikat/${encodeURIComponent(cleanCode)}`,
    };
  } catch {
    return null;
  }
}

export function buildLinkedInAddCertificationUrl({
  activityTitle,
  roleTitle,
  certificateCode,
  issuedAt,
  verifyUrl,
  organizationName = "BEM STMIK Tazkia",
}: {
  activityTitle: string;
  roleTitle?: string | null;
  certificateCode: string;
  issuedAt?: string | null;
  verifyUrl: string;
  organizationName?: string;
}): string {
  const cleanRole = stripCertificateDecorativeEmojis(roleTitle || "", 80);
  const cleanActivity = stripCertificateDecorativeEmojis(activityTitle || "", 120);
  const certName =
    cleanRole && cleanActivity
      ? `${cleanRole} — ${cleanActivity}`
      : cleanActivity || cleanRole || "E-Sertifikat BEM STMIK Tazkia";

  const params = new URLSearchParams();
  params.set("startTask", "CERTIFICATION_NAME");
  params.set("name", certName);
  params.set("organizationName", organizationName);

  if (issuedAt) {
    const parsedDate = new Date(issuedAt);
    if (!Number.isNaN(parsedDate.getTime())) {
      const jakartaDate = parsedDate.toLocaleDateString("en-CA", {
        timeZone: "Asia/Jakarta",
      });
      const dateParts = jakartaDate.split("-");
      if (dateParts.length === 3) {
        params.set("issueYear", dateParts[0]);
        params.set("issueMonth", String(Number(dateParts[1])));
      }
    }
  }

  if (verifyUrl?.trim()) {
    params.set("certUrl", verifyUrl.trim());
  }
  if (certificateCode?.trim()) {
    params.set("certId", certificateCode.trim().toUpperCase());
  }

  return `https://www.linkedin.com/profile/add?${params.toString()}`;
}

export function buildCertificateShareMessage({
  locale = "id",
  mode = "owner",
  recipientName,
  roleTitle,
  activityTitle,
  certificateCode,
  certificateNumber,
  verifyUrl,
}: {
  locale?: string;
  mode?: "owner" | "verify";
  recipientName?: string | null;
  roleTitle?: string | null;
  activityTitle?: string | null;
  certificateCode: string;
  certificateNumber?: string | null;
  verifyUrl: string;
}): { title: string; text: string; fullMessage: string } {
  const recipient = stripCertificateDecorativeEmojis(recipientName || "", 120) || "-";
  const role = stripCertificateDecorativeEmojis(roleTitle || "", 80) || "-";
  const activity = stripCertificateDecorativeEmojis(activityTitle || "", 140) || "BEM STMIK Tazkia";
  const numberLine = stripCertificateDecorativeEmojis(certificateNumber || "", 80);
  const code = certificateCode.trim().toUpperCase();

  let title = "";
  let text = "";

  if (mode === "verify") {
    if (locale === "en") {
      title = `Verified E-Certificate — ${activity}`;
      text = `Official BEM STMIK Tazkia E-Certificate verification for ${recipient} (${role} — ${activity}).\nStatus: Verified Valid\nCode: ${code}\nVerify authenticity:`;
    } else if (locale === "ar") {
      title = `شهادة إلكترونية موثقة — ${activity}`;
      text = `تحقق رسمي من الشهادة الإلكترونية الصادرة عن BEM STMIK Tazkia لـ ${recipient} (${role} — ${activity}).\nالحالة: موثقة وصحيحة\nالرمز: ${code}\nرابط التحقق:`;
    } else if (locale === "fr") {
      title = `E-Certificat Vérifié — ${activity}`;
      text = `Vérification officielle d'e-certificat BEM STMIK Tazkia pour ${recipient} (${role} — ${activity}).\nStatut : Valide et Vérifié\nCode : ${code}\nVérifier l'authenticité :`;
    } else if (locale === "ja") {
      title = `公式認証電子証明書 — ${activity}`;
      text = `BEM STMIK Tazkia 公式電子証明書（${recipient} / ${role} — ${activity}）の認証情報です。\n状態：有効・認証済\n認証コード：${code}\n確認ページ：`;
    } else {
      title = `Sertifikat Terverifikasi Sah — ${activity}`;
      text = `Hasil verifikasi E-Sertifikat resmi BEM STMIK Tazkia atas nama ${recipient} (${role} — ${activity}).\nStatus: Terverifikasi Sah\nKode: ${code}\nCek keaslian selengkapnya di sini:`;
    }
  } else if (locale === "en") {
    title = `BEM STMIK Tazkia E-Certificate — ${activity}`;
    text = `Pleased to share my official BEM STMIK Tazkia E-Certificate as ${role} in ${activity}.${numberLine ? `\nCertificate No: ${numberLine}` : ""}\nCode: ${code}\nVerify authenticity here:`;
  } else if (locale === "ar") {
    title = `شهادة إلكترونية من BEM STMIK Tazkia — ${activity}`;
    text = `يسرّني مشاركة شهادتي الإلكترونية الرسمية من BEM STMIK Tazkia بصفتي ${role} في ${activity}.${numberLine ? `\nرقم الشهادة: ${numberLine}` : ""}\nالرمز: ${code}\nتحقق من صحتها هنا:`;
  } else if (locale === "fr") {
    title = `E-Certificat BEM STMIK Tazkia — ${activity}`;
    text = `Heureux de partager mon E-Certificat officiel du BEM STMIK Tazkia en tant que ${role} pour ${activity}.${numberLine ? `\nNuméro : ${numberLine}` : ""}\nCode : ${code}\nVérifier l'authenticité ici :`;
  } else if (locale === "ja") {
    title = `BEM STMIK Tazkia 公式電子証明書 — ${activity}`;
    text = `BEM STMIK Tazkia の公式電子証明書（${role}・${activity}）を取得しました。${numberLine ? `\n証明書番号：${numberLine}` : ""}\n認証コード：${code}\n公式認証ページはこちら：`;
  } else {
    title = `E-Sertifikat BEM STMIK Tazkia — ${activity}`;
    text = `Dengan bangga membagikan E-Sertifikat resmi BEM STMIK Tazkia sebagai ${role} pada kegiatan ${activity}.${numberLine ? `\nNomor: ${numberLine}` : ""}\nKode: ${code}\nCek keaslian & pratinjau resminya di sini:`;
  }

  return {
    title,
    text,
    fullMessage: `${text}\n${verifyUrl}`,
  };
}

export function buildWhatsAppShareUrl(messageText: string): string {
  return `https://wa.me/?text=${encodeURIComponent(messageText)}`;
}

export interface ExtractedTeamMember {
  name: string;
  email?: string | null;
}

export interface ExtractedApplicantCertificateInfo {
  recipient_name: string;
  role_title: string;
  applicant_email: string | null;
  team_name: string | null;
  team_members: ExtractedTeamMember[];
}

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLACEHOLDER_DASH_RE = /^[-–—_.]+$/;

function isMeaningfulApplicantText(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  if (PLACEHOLDER_DASH_RE.test(trimmed)) return false;
  if (trimmed.startsWith("http") || trimmed.startsWith("/") || trimmed.startsWith("[")) {
    return false;
  }
  return true;
}

export function extractApplicantDetailForCertificate(
  app: VolunteerApplication,
  commonFields: DynamicFormField[] = [],
  agendaItems: AgendaItem[] = [],
  activityType: "event" | "lomba" | "volunteer" | "dokumentasi" = "event"
): ExtractedApplicantCertificateInfo {
  const allFields: DynamicFormField[] = [...commonFields];
  const targetItem = app.item_id
    ? agendaItems.find((it) => it.id === app.item_id)
    : undefined;
  if (targetItem?.extra_fields) {
    for (const extra of targetItem.extra_fields) {
      if (!allFields.some((f) => f.id === extra.id)) {
        allFields.push(extra);
      }
    }
  }

  const responses = app.responses || {};

  const findFieldValue = (regex: RegExp): string | null => {
    for (const field of allFields) {
      if (field.type === "repeater" || field.type === "info_image" || field.type === "file" || field.type === "image") {
        continue;
      }
      if (field.id.startsWith("__slot_")) continue;
      const raw = responses[field.id];
      if (!isMeaningfulApplicantText(raw)) continue;
      if (regex.test(field.label || "")) return raw.trim();
    }
    return null;
  };

  let recipientName =
    findFieldValue(/nama\s*lengkap|^nama\s*peserta$|^nama\s*ketua|^nama$/i) ||
    findFieldValue(/nama\s*tim/i) ||
    null;

  if (!recipientName) {
    const firstTextEntry = Object.entries(responses).find(
      ([k, v]) =>
        !k.startsWith("__") &&
        isMeaningfulApplicantText(v) &&
        !v.includes("@") &&
        !/^\d{7,}$/.test(v.trim())
    );
    if (firstTextEntry && typeof firstTextEntry[1] === "string") {
      recipientName = firstTextEntry[1].trim();
    }
  }

  const rawTeamName = findFieldValue(/nama\s*tim|kelompok/i);
  const teamName =
    rawTeamName && !/^(individu|perorangan|tidak\s*ada)$/i.test(rawTeamName.trim())
      ? sanitizeCertificateText(rawTeamName, 120)
      : null;

  let applicantEmail: string | null =
    typeof app.applicant_email === "string" && EMAIL_SIMPLE_RE.test(app.applicant_email.trim())
      ? app.applicant_email.trim().toLowerCase()
      : null;
  if (!applicantEmail) {
    for (const field of allFields) {
      if (field.type === "email" || /email|surel/i.test(field.label || "")) {
        const raw = responses[field.id];
        if (typeof raw === "string" && EMAIL_SIMPLE_RE.test(raw.trim())) {
          applicantEmail = raw.trim().toLowerCase();
          break;
        }
      }
    }
  }

  const teamMembers: ExtractedTeamMember[] = [];
  const seenMemberKeys = new Set<string>();
  const addMember = (nameRaw: string, emailRaw?: string | null) => {
    const cleanName = sanitizeCertificateText(nameRaw, 120);
    if (!cleanName || PLACEHOLDER_DASH_RE.test(cleanName) || cleanName.length < 2) return;
    const key = cleanName.toLowerCase();
    if (seenMemberKeys.has(key)) return;
    seenMemberKeys.add(key);
    const cleanEmail =
      emailRaw && EMAIL_SIMPLE_RE.test(emailRaw.trim())
        ? emailRaw.trim().toLowerCase()
        : null;
    teamMembers.push({ name: cleanName, email: cleanEmail });
  };

  for (const field of allFields) {
    if (field.type !== "repeater") continue;
    const rows = parseRepeaterValue(responses[field.id]);
    if (!rows || rows.length === 0) continue;
    const subFields = getRepeaterSubFields(field);
    const nameSubField =
      subFields.find((sf) => /nama|name|anggota/i.test(sf.label || sf.key)) ||
      subFields.find((sf) => sf.type !== "select") ||
      subFields[0];
    const emailSubField = subFields.find((sf) => /email|surel/i.test(sf.label || sf.key));
    if (!nameSubField) continue;

    for (const row of rows) {
      if (isRepeaterRowEmpty(row)) continue;
      const val = row[nameSubField.key];
      if (!isMeaningfulApplicantText(val)) continue;
      addMember(val, emailSubField ? row[emailSubField.key] : null);
    }
  }

  if (!recipientName && teamMembers.length > 0) {
    recipientName = teamMembers[0].name;
  }
  if (!recipientName) {
    recipientName = "Peserta Kegiatan";
  }

  const cleanRecipientName = sanitizeCertificateText(recipientName, 120) || "Peserta Kegiatan";
  // Jika ada daftar anggota repeater dan nama pendaftar utama bukan sekadar nama tim / default, pastikan pendaftar utama ikut terdata di urutan pertama
  if (
    teamMembers.length > 0 &&
    cleanRecipientName !== "Peserta Kegiatan" &&
    (!teamName || cleanRecipientName.toLowerCase() !== teamName.toLowerCase()) &&
    !seenMemberKeys.has(cleanRecipientName.toLowerCase())
  ) {
    teamMembers.unshift({ name: cleanRecipientName, email: applicantEmail });
  }

  let roleTitle = "Peserta";
  if (activityType === "volunteer") {
    roleTitle = app.item_name?.trim() ? `Panitia — ${app.item_name.trim()}` : "Panitia / Volunteer";
  } else if (app.item_name?.trim()) {
    roleTitle = `Peserta — ${app.item_name.trim()}`;
  }

  return {
    recipient_name: cleanRecipientName,
    role_title: sanitizeCertificateText(roleTitle, 120) || "Peserta",
    applicant_email: applicantEmail,
    team_name: teamName,
    team_members: teamMembers,
  };
}

export function extractApplicantInfoForCertificate(
  app: VolunteerApplication,
  commonFields: DynamicFormField[] = [],
  agendaItems: AgendaItem[] = [],
  activityType: "event" | "lomba" | "volunteer" | "dokumentasi" = "event"
): {
  recipient_name: string;
  role_title: string;
} {
  const detail = extractApplicantDetailForCertificate(
    app,
    commonFields,
    agendaItems,
    activityType
  );
  return {
    recipient_name: detail.recipient_name,
    role_title: detail.role_title,
  };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (current.trim().length > 0) {
        records.push(current.trim());
      }
      current = "";
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    records.push(current.trim());
  }

  return records;
}

const CSV_NAME_HEADER_RE =
  /^(nama|name|full\s*name|nama\s*lengkap|nama\s*peserta|nama\s*penerima|recipient_name)$/;
const CSV_ROLE_HEADER_RE =
  /^(peran|role|jabatan|divisi|predikat|posisi|status|peran\s*\/\s*predikat)$/;
const CSV_NUMBER_HEADER_RE =
  /^(nomor|number|no[_\s]*sertifikat|nomor\s*sertifikat)$/;
const CSV_DESC_HEADER_RE =
  /^(keterangan|catatan|desc|description)$/;
const CSV_EMAIL_HEADER_RE =
  /^(email|e-mail|surel|email[_\s]*mahasiswa|user[_\s]*email|recipient[_\s]*email)$/;

/**
 * Parses CSV/TSV text (auto-detecting `;`, `,`, or tab delimiters) into certificate recipient rows.
 * Supports headers (nama, peran/role, nomor, keterangan, email) or simple positional columns.
 */
export function parseCertificateCsvImport(
  rawText: string,
  defaultRole = "Peserta"
): { rows: CertificateCsvRow[]; errors: string[] } {
  const cleanText = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleanText) {
    return { rows: [], errors: ["Teks CSV kosong."] };
  }

  const lines = splitCsvRecords(cleanText);

  if (lines.length === 0) {
    return { rows: [], errors: ["Tidak ada baris data yang terbaca."] };
  }

  if (lines.length > 501) {
    return { rows: [], errors: ["Maksimal 500 baris dalam sekali import CSV."] };
  }

  const firstLine = lines[0];
  const counts = {
    ";": (firstLine.match(/;/g) || []).length,
    "\t": (firstLine.match(/\t/g) || []).length,
    ",": (firstLine.match(/,/g) || []).length,
  };
  let delimiter = ",";
  if (counts[";"] >= counts[","] && counts[";"] > 0) delimiter = ";";
  else if (counts["\t"] > counts[","]) delimiter = "\t";

  const firstCells = splitDelimitedLine(firstLine, delimiter).map((c) => c.toLowerCase());
  const looksLikeHeader = firstCells.some(
    (c) =>
      CSV_NAME_HEADER_RE.test(c) ||
      CSV_ROLE_HEADER_RE.test(c) ||
      CSV_NUMBER_HEADER_RE.test(c) ||
      CSV_DESC_HEADER_RE.test(c) ||
      CSV_EMAIL_HEADER_RE.test(c)
  );

  let nameIdx = 0;
  let roleIdx = 1;
  let numberIdx = 2;
  let descIdx = 3;
  let emailIdx = 4;
  let startIndex = 0;

  if (looksLikeHeader) {
    startIndex = 1;
    nameIdx = firstCells.findIndex((c) => CSV_NAME_HEADER_RE.test(c));
    roleIdx = firstCells.findIndex((c) => CSV_ROLE_HEADER_RE.test(c));
    numberIdx = firstCells.findIndex((c) => CSV_NUMBER_HEADER_RE.test(c));
    descIdx = firstCells.findIndex((c) => CSV_DESC_HEADER_RE.test(c));
    emailIdx = firstCells.findIndex((c) => CSV_EMAIL_HEADER_RE.test(c));
    if (nameIdx < 0) nameIdx = 0;
  }

  const rows: CertificateCsvRow[] = [];
  const errors: string[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const cols = splitDelimitedLine(lines[i], delimiter);
    const name = sanitizeCertificateMultilineText(cols[nameIdx] || "", 800, 16);
    if (!name) {
      errors.push(`Baris ${i + 1}: Kolom nama kosong, dilewati.`);
      continue;
    }

    const rawRole = roleIdx >= 0 ? sanitizeCertificateText(cols[roleIdx] || "", 120) : "";
    const rawNum = numberIdx >= 0 ? sanitizeCertificateText(cols[numberIdx] || "", 100) : "";
    const rawDesc = descIdx >= 0 ? sanitizeCertificateText(cols[descIdx] || "", 400) : "";
    const rawEmailRaw = emailIdx >= 0 ? (cols[emailIdx] || "").trim().toLowerCase() : "";
    const rawEmail =
      rawEmailRaw && EMAIL_SIMPLE_RE.test(rawEmailRaw) ? rawEmailRaw : null;
    if (rawEmailRaw && !rawEmail && !PLACEHOLDER_DASH_RE.test(rawEmailRaw)) {
      errors.push(`Baris ${i + 1}: Format email "${rawEmailRaw}" tidak valid, akun tidak ditautkan.`);
    }

    rows.push({
      recipient_name: name,
      role_title: rawRole || sanitizeCertificateText(defaultRole, 120) || "Peserta",
      certificate_number: rawNum || null,
      description_override: rawDesc || null,
      recipient_email: rawEmail,
    });
  }

  return { rows, errors };
}

export function buildTemplateSnapshot(template: {
  subtitle?: string | null;
  description?: string | null;
  location?: string | null;
  design_preset?: CertificateDesignPreset | null;
  background_image_url?: string | null;
  layout_config?: CertificateLayoutConfig | null;
  signers?: CertificateSigner[] | null;
  issued_city?: string | null;
  require_feedback?: boolean | null;
}) {
  return {
    subtitle: sanitizeCertificateText(template.subtitle, 120) || "SERTIFIKAT PENGHARGAAN",
    description: template.description ? sanitizeCertificateText(template.description, 600) : null,
    location: template.location ? sanitizeCertificateText(template.location, 200) : null,
    design_preset: template.design_preset || "classic-navy",
    background_image_url: sanitizeCertificateAssetUrl(template.background_image_url, {
      allowPdf: false,
    }),
    layout_config: clampCertificateLayoutConfig(template.layout_config),
    signers: Array.isArray(template.signers)
      ? template.signers
          .map((s) => {
            const safeSig = sanitizeCertificateAssetUrl(s?.signature_url, {
              allowPdf: false,
            });
            const mode = sanitizeSignerMode(s?.signature_mode, safeSig);
            return {
              name: sanitizeCertificateText(s?.name, 100),
              role: sanitizeCertificateText(s?.role, 120),
              signature_url: mode === "image" ? safeSig : null,
              signature_mode: mode,
            };
          })
          .filter((s) => s.name || s.role)
          .slice(0, 3)
      : [],
    issued_city: sanitizeCertificateText(template.issued_city, 80) || "Bogor",
    require_feedback:
      typeof template.require_feedback === "boolean"
        ? template.require_feedback
        : true,
  };
}

export function certificateRecordToRenderData(
  cert: CertificateRecord,
  origin?: string,
  liveTemplate?: CertificateTemplate | null
): CertificateRenderData {
  const snap = cert.render_snapshot || {};
  const preset =
    liveTemplate?.design_preset || snap.design_preset || "classic-navy";
  const layoutConfig = clampCertificateLayoutConfig({
    ...(snap.layout_config || {}),
    ...(liveTemplate?.layout_config || {}),
  });
  const signers =
    liveTemplate?.signers && liveTemplate.signers.length > 0
      ? liveTemplate.signers
      : Array.isArray(snap.signers)
        ? snap.signers
        : DEFAULT_CERTIFICATE_SIGNERS;

  return {
    certificate_code: cert.certificate_code,
    certificate_number: cert.certificate_number,
    recipient_name: cert.recipient_name,
    role_title: cert.role_title,
    activity_title: liveTemplate?.title || cert.activity_title,
    activity_date_label:
      liveTemplate?.event_date_label || cert.activity_date_label,
    issued_date_label:
      cert.issued_date_label ||
      liveTemplate?.issued_date_label ||
      formatIndonesianLongDate(cert.issued_at),
    subtitle: liveTemplate?.subtitle || snap.subtitle || "SERTIFIKAT PENGHARGAAN",
    description:
      cert.description_override ?? liveTemplate?.description ?? snap.description ?? null,
    location: liveTemplate?.location ?? snap.location ?? null,
    design_preset: preset,
    background_image_url: sanitizeCertificateAssetUrl(
      liveTemplate?.background_image_url ?? snap.background_image_url ?? null,
      { allowPdf: false }
    ),
    layout_config: layoutConfig,
    signers,
    issued_city: liveTemplate?.issued_city || snap.issued_city || "Bogor",
    verifyUrl: getCertificateVerifyUrl(cert.certificate_code, origin, {
      seal: cert.digital_seal,
    }),
    status: cert.status,
    digital_seal: cert.digital_seal || null,
  };
}

/**
 * Strips light/white paper backgrounds from scanned/photographed signature RGBA buffers
 * so uploaded non-transparent signatures composite cleanly onto any certificate background.
 * Leaves images that already contain meaningful edge transparency or dark/colorful backgrounds untouched.
 */
export function stripWhitePaperFromRgbaPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width < 4 || height < 4 || data.length < width * height * 4) {
    return false;
  }

  let totalBorder = 0;
  let transparentBorder = 0;
  let opaqueBorder = 0;
  let lightNeutralBorder = 0;
  let paperLumSum = 0;

  const inspectBorderPixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    totalBorder += 1;

    if (a < 210) {
      transparentBorder += 1;
      return;
    }

    opaqueBorder += 1;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    if (lum >= 190 && chroma <= 48) {
      lightNeutralBorder += 1;
      paperLumSum += lum;
    }
  };

  for (let x = 0; x < width; x++) {
    inspectBorderPixel(x, 0);
    inspectBorderPixel(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    inspectBorderPixel(0, y);
    inspectBorderPixel(width - 1, y);
  }

  if (totalBorder === 0) return false;
  if (transparentBorder / totalBorder >= 0.15) return false;
  if (opaqueBorder === 0 || lightNeutralBorder / opaqueBorder < 0.65) {
    return false;
  }

  const avgPaperLum = Math.max(202, Math.min(255, paperLumSum / lightNeutralBorder));
  const clearLum = Math.max(196, Math.min(242, Math.round(avgPaperLum) - 10));
  const edgeLum = Math.max(145, clearLum - 52);
  const band = Math.max(1, clearLum - edgeLum);

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const effectiveLum = lum - Math.max(0, chroma - 20) * 0.9;

    if (effectiveLum >= clearLum) {
      data[i + 3] = 0;
    } else if (effectiveLum > edgeLum) {
      const t = Math.max(0, Math.min(1, (clearLum - effectiveLum) / band));
      data[i + 3] = Math.round(a * Math.pow(t, 0.85));
      if (chroma <= 28) {
        data[i] = Math.min(r, Math.round(r * t));
        data[i + 1] = Math.min(g, Math.round(g * t));
        data[i + 2] = Math.min(b, Math.round(b * t));
      }
    }
  }

  return true;
}

/**
 * Steps to the next or previous zoom preset in a sorted zoom array.
 */
export function stepCertificateZoom(
  current: number,
  steps: readonly number[],
  direction: -1 | 1
): number {
  if (steps.length === 0) return current;
  if (direction < 0) {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i] < current - 0.01) return steps[i];
    }
    return steps[0];
  }
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] > current + 0.01) return steps[i];
  }
  return steps[steps.length - 1];
}

const RECIPIENT_EMAIL_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

/**
 * Normalizes and validates an optional recipient account email for certificate linking.
 */
export function normalizeCertificateRecipientEmail(
  raw: unknown
): { ok: true; email: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, email: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Format email tujuan tidak valid." };
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\s]+/g, "")
    .trim()
    .toLowerCase();
  if (!cleaned) {
    return { ok: true, email: null };
  }
  if (cleaned.length > 320 || !RECIPIENT_EMAIL_REGEX.test(cleaned)) {
    return {
      ok: false,
      error: "Masukkan alamat email yang valid (contoh: nama@student.stmik.tazkia.ac.id).",
    };
  }
  return { ok: true, email: cleaned };
}

export type CertificateUserLinkState =
  | "active_user"
  | "revoked_user"
  | "draft_linked"
  | "pending_email"
  | "unlinked";

export function getCertificateUserLinkState(
  cert: Pick<CertificateRecord, "status" | "user_id" | "recipient_email">
): CertificateUserLinkState {
  if (cert.user_id) {
    if (cert.status === "draft") return "draft_linked";
    if (cert.status === "revoked") return "revoked_user";
    return "active_user";
  }
  if (cert.recipient_email && cert.recipient_email.trim() !== "") {
    return "pending_email";
  }
  return "unlinked";
}

export function computeCertificateAccountStats(
  certs: Array<Pick<CertificateRecord, "status" | "user_id" | "recipient_email">>
): {
  totalDraft: number;
  totalIssued: number;
  totalRevoked: number;
  linkedToAccountCount: number;
  linkedDraftCount: number;
  pendingEmailCount: number;
} {
  let totalDraft = 0;
  let totalIssued = 0;
  let totalRevoked = 0;
  let linkedToAccountCount = 0;
  let linkedDraftCount = 0;
  let pendingEmailCount = 0;

  for (const cert of certs) {
    if (cert.status === "draft") {
      totalDraft++;
      if (cert.user_id) linkedDraftCount++;
    } else if (cert.status === "revoked") {
      totalRevoked++;
      if (cert.user_id) linkedToAccountCount++;
    } else {
      totalIssued++;
      if (cert.user_id) linkedToAccountCount++;
    }

    if (!cert.user_id && cert.recipient_email && cert.recipient_email.trim() !== "") {
      pendingEmailCount++;
    }
  }

  return {
    totalDraft,
    totalIssued,
    totalRevoked,
    linkedToAccountCount,
    linkedDraftCount,
    pendingEmailCount,
  };
}

/**
 * Finds another certificate using the same certificate_number (prefers same template first).
 */
export function findCertificateNumberConflict<
  T extends Pick<CertificateRecord, "id" | "template_id" | "certificate_number">
>(
  certificates: T[],
  targetCertId: string,
  candidateNumber: string,
  preferredTemplateId?: string | null
): T | null {
  const normCandidate = candidateNumber.trim().toLowerCase();
  if (!normCandidate) return null;

  let fallbackMatch: T | null = null;
  for (const cert of certificates) {
    if (cert.id === targetCertId) continue;
    if (cert.certificate_number.trim().toLowerCase() !== normCandidate) continue;
    if (preferredTemplateId && cert.template_id === preferredTemplateId) {
      return cert;
    }
    if (!fallbackMatch) fallbackMatch = cert;
  }
  return fallbackMatch;
}

/**
 * Orders sibling certificates for swapping numbers: same template first, then natural numeric number order.
 */
export function sortCertificatesForNumberSwap<
  T extends Pick<CertificateRecord, "id" | "template_id" | "certificate_number">
>(
  certificates: T[],
  currentCert: Pick<CertificateRecord, "id" | "template_id">
): T[] {
  return certificates
    .filter((c) => c.id !== currentCert.id)
    .slice()
    .sort((a, b) => {
      const aSameTpl = a.template_id === currentCert.template_id ? 0 : 1;
      const bSameTpl = b.template_id === currentCert.template_id ? 0 : 1;
      if (aSameTpl !== bSameTpl) return aSameTpl - bSameTpl;
      return a.certificate_number.localeCompare(b.certificate_number, "id", {
        numeric: true,
        sensitivity: "base",
      });
    });
}
