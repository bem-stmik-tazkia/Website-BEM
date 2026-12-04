import type { AgendaItem, AgendaKegiatan, DynamicFormField, RepeaterSubField } from "../types/agenda";
import {
  DEFAULT_REPEATER_SUB_FIELDS,
  getRepeaterSubFields,
  getSafeAgendaImageUrl,
  getSafeHttpsUrl,
  isOwnRegistrationStorageUrl,
  isRegistrationPrivatePath,
  isRepeaterRowEmpty,
  parseDeadlineInstant,
  parseRegistrationOpenInstant,
  parseRepeaterValue,
} from "./registration-utils";
import { getPublicApiMessage, type PublicLocale } from "./public-api-i18n";
import { isSlotRuleFieldId } from "./slot-quota";

export const ALLOWED_ROOT_DOMAINS = [
  "drive.google.com",
  "docs.google.com",
  "notion.so",
  "notion.site",
  "github.com",
  "linkedin.com",
  "figma.com",
  "canva.com",
  "onedrive.live.com",
  "1drv.ms",
];

/**
 * Normalizes a date/timestamp string into YYYY-MM-DD in Asia/Jakarta (WIB).
 */
export function normalizeYmdWib(value?: string | null): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (!raw.includes("T") && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) {
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return y && m && d ? `${y}-${m}-${d}` : null;
}

export type WibEventPhase = "upcoming" | "live" | "past";

/**
 * Classifies an event/lomba/agenda against current WIB (Asia/Jakarta) time,
 * respecting multi-day spans (`end_date || date`) and `time_range`.
 */
export function classifyWibEventStatus(
  item: {
    date?: string | null;
    end_date?: string | null;
    time_range?: string | null;
  },
  now: Date = new Date()
): WibEventPhase {
  const startYmd = normalizeYmdWib(item.date);
  if (!startYmd) return "upcoming";

  const endYmdRaw = normalizeYmdWib(item.end_date);
  const effectiveEndYmd = endYmdRaw && endYmdRaw >= startYmd ? endYmdRaw : startYmd;

  const wibParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const getPart = (t: string) => wibParts.find((p) => p.type === t)?.value || "00";
  const todayYmd = `${getPart("year")}-${getPart("month")}-${getPart("day")}`;

  if (todayYmd < startYmd) return "upcoming";
  if (todayYmd > effectiveEndYmd) return "past";

  const nowMinutes = (Number.parseInt(getPart("hour"), 10) % 24) * 60 + Number.parseInt(getPart("minute"), 10);
  if (item.time_range) {
    const timeMatch = item.time_range.match(/(\d{1,2})[:.](\d{2})\s*(?:-|s\/d|to)\s*(\d{1,2})[:.](\d{2})/i);
    if (timeMatch) {
      const startMinutes = Number.parseInt(timeMatch[1], 10) * 60 + Number.parseInt(timeMatch[2], 10);
      const endMinutes = Number.parseInt(timeMatch[3], 10) * 60 + Number.parseInt(timeMatch[4], 10);
      if (todayYmd === startYmd && nowMinutes < startMinutes) return "upcoming";
      if (todayYmd === effectiveEndYmd && nowMinutes > endMinutes) return "past";
    }
  }

  return "live";
}

/**
 * Shared admin display label helper for Kegiatan & Dokumentasi tables.
 */
export function getAdminEventStatusLabel(
  item: {
    type?: string | null;
    date?: string | null;
    end_date?: string | null;
    time_range?: string | null;
    deadline?: string | null;
  },
  now: Date = new Date()
): string {
  if (item.type === "volunteer") {
    if (!item.deadline) return "Buka";
    return isDeadlinePassedJakarta(item.deadline, now) ? "Ditutup" : "Pendaftaran Buka";
  }

  const phase = classifyWibEventStatus(item, now);
  if (phase === "past") return "Selesai";
  if (phase === "live") return "Live";
  return "Akan Datang";
}

/**
 * Checks whether a registration deadline (YYYY-MM-DD or ISO timestamp) has passed
 * in Asia/Jakarta (WIB), honoring exact closing hours and minutes.
 * Date-only deadlines remain open through 23:59:59 WIB of that calendar day.
 */
export function isDeadlinePassedJakarta(
  deadline?: string | null,
  now: Date = new Date()
): boolean {
  const instant = parseDeadlineInstant(deadline);
  if (!instant) return false;
  return now.getTime() > instant.getTime();
}

/**
 * Checks whether a registration opening timestamp (YYYY-MM-DD or ISO timestamp)
 * has NOT yet been reached in Asia/Jakarta (WIB).
 */
export function isRegistrationNotYetOpenJakarta(
  registrationOpenAt?: string | null,
  now: Date = new Date()
): boolean {
  const instant = parseRegistrationOpenInstant(registrationOpenAt);
  if (!instant) return false;
  return now.getTime() < instant.getTime();
}

export type RegistrationWindowStatus = "not_open" | "open" | "closed";

/**
 * Determines whether registration is not yet open, currently open, or already closed.
 */
export function getRegistrationWindowStatus(params: {
  registrationOpenAt?: string | null;
  deadline?: string | null;
  now?: Date;
}): RegistrationWindowStatus {
  const now = params.now ?? new Date();
  if (isDeadlinePassedJakarta(params.deadline, now)) {
    return "closed";
  }
  if (isRegistrationNotYetOpenJakarta(params.registrationOpenAt, now)) {
    return "not_open";
  }
  return "open";
}

/**
 * Validates that when both registration opening and closing timestamps are set,
 * opening is strictly earlier than closing.
 */
export function isRegistrationWindowValid(
  registrationOpenAt?: string | null,
  deadline?: string | null
): boolean {
  const openInstant = parseRegistrationOpenInstant(registrationOpenAt);
  const closeInstant = parseDeadlineInstant(deadline);
  if (!openInstant || !closeInstant) return true;
  return openInstant.getTime() < closeInstant.getTime();
}

export function isHostnameAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_ROOT_DOMAINS.some(
    (domain) => host === domain || host.endsWith("." + domain)
  );
}

export function isAllowedDocumentUrl(
  urlString: string,
  options?: { allowOwnStorageImage?: boolean; locale?: PublicLocale | string | null }
): { valid: boolean; reason?: string; url?: URL } {
  const loc = options?.locale;
  if (urlString.length > 500) {
    return { valid: false, reason: getPublicApiMessage(loc, "urlMaxLength") };
  }

  if (/[\s\x00-\x1F\x7F]/.test(urlString)) {
    return {
      valid: false,
      reason: getPublicApiMessage(loc, "urlNoSpaces"),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return { valid: false, reason: getPublicApiMessage(loc, "urlInvalidFormat") };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      reason: getPublicApiMessage(loc, "urlHttpsRequired"),
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: getPublicApiMessage(loc, "urlNoCredentials"),
    };
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return {
      valid: false,
      reason: getPublicApiMessage(loc, "urlInvalidPort"),
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(host);
  const isIpv6 = host.startsWith("[") || host.includes(":");
  if (isIpv4 || isIpv6) {
    return { valid: false, reason: getPublicApiMessage(loc, "urlNoIp") };
  }

  if (options?.allowOwnStorageImage && isOwnRegistrationStorageUrl(urlString)) {
    return { valid: true, url: parsed };
  }

  if (!isHostnameAllowed(host)) {
    return {
      valid: false,
      reason: getPublicApiMessage(loc, "urlDomainNotAllowed", { host }),
    };
  }

  return { valid: true, url: parsed };
}

/**
 * Returns true if the form field requires/accepts an answer from registrants
 * (i.e. excludes display-only admin blocks such as `info_image`).
 */
export function isAnswerableFormField(field?: DynamicFormField | null): boolean {
  return Boolean(field && field.type !== "info_image");
}

const VALID_FIELD_TYPES = new Set([
  "text",
  "textarea",
  "number",
  "email",
  "tel",
  "select",
  "file",
  "image",
  "info_image",
  "repeater",
]);

/**
 * Sanitizes admin-configured form fields before storing in Postgres JSONB:
 * - Drops invalid/unknown field types and non-HTTPS embedded `image_url` values (blocks javascript:/data:/http:)
 * - Forces `required: false` on display-only `info_image` blocks
 * - Trims labels, placeholders, and select options
 */
export function sanitizeFormFields(fields?: DynamicFormField[] | null): DynamicFormField[] {
  if (!Array.isArray(fields)) return [];
  return fields
    .filter(
      (f) =>
        f &&
        typeof f.id === "string" &&
        f.id.trim().length > 0 &&
        typeof f.label === "string" &&
        VALID_FIELD_TYPES.has(f.type)
    )
    .map((f) => {
      const isInfoImage = f.type === "info_image";
      const safeImage = getSafeAgendaImageUrl(f.image_url);
      return {
        ...f,
        id: f.id.trim(),
        label: isInfoImage ? f.label.trim() : f.label.trim() || "Pertanyaan",
        required: isInfoImage ? false : Boolean(f.required),
        placeholder: typeof f.placeholder === "string" ? f.placeholder.trim() : "",
        ...(safeImage ? { image_url: safeImage.href } : { image_url: undefined }),
        ...(f.type === "select"
          ? {
              options: Array.isArray(f.options)
                ? f.options
                    .filter((o): o is string => typeof o === "string")
                    .map((o) => o.trim())
                    .filter(Boolean)
                : [],
            }
          : {}),
        ...(f.type === "repeater"
          ? (() => {
              const seenKeys = new Set<string>();
              const cleanSubFields: RepeaterSubField[] = Array.isArray(f.sub_fields)
                ? f.sub_fields
                    .filter(
                      (sf) =>
                        sf &&
                        typeof sf.label === "string" &&
                        sf.label.trim().length > 0
                    )
                    .slice(0, 8)
                    .map((sf, idx) => {
                      const rawKey =
                        typeof sf.key === "string" && sf.key.trim()
                          ? sf.key.trim().slice(0, 40)
                          : `col_${idx + 1}`;
                      let key = rawKey;
                      let suffix = 2;
                      while (seenKeys.has(key)) {
                        key = `${rawKey}_${suffix++}`;
                      }
                      seenKeys.add(key);
                      const subType: "text" | "select" = sf.type === "select" ? "select" : "text";
                      const subOptions =
                        subType === "select" && Array.isArray(sf.options)
                          ? sf.options
                              .filter((o): o is string => typeof o === "string")
                              .map((o) => o.trim().slice(0, 100))
                              .filter(Boolean)
                              .slice(0, 30)
                          : undefined;
                      return {
                        key,
                        label: sf.label.trim().slice(0, 80),
                        type: subType,
                        placeholder:
                          typeof sf.placeholder === "string"
                            ? sf.placeholder.trim().slice(0, 120)
                            : "",
                        ...(subType === "select" ? { options: subOptions || [] } : {}),
                        required: sf.required !== false,
                      };
                    })
                : [];
              const finalSubFields =
                cleanSubFields.length > 0
                  ? cleanSubFields
                  : DEFAULT_REPEATER_SUB_FIELDS.map((sf) => ({ ...sf }));
              const minItems =
                typeof f.min_items === "number" && Number.isFinite(f.min_items)
                  ? Math.max(0, Math.min(30, Math.floor(f.min_items)))
                  : f.required
                    ? 1
                    : 0;
              const maxItems =
                typeof f.max_items === "number" && Number.isFinite(f.max_items)
                  ? Math.max(Math.max(1, minItems), Math.min(30, Math.floor(f.max_items)))
                  : Math.max(10, minItems);
              const itemLabel =
                typeof f.item_label === "string" && f.item_label.trim()
                  ? f.item_label.trim().slice(0, 40)
                  : "Anggota";
              return {
                sub_fields: finalSubFields,
                min_items: minItems,
                max_items: maxItems,
                item_label: itemLabel,
              };
            })()
          : {}),
      };
    });
}

/**
 * Checks whether an agenda has at least one answerable question in either its common form_schema
 * or in any sub-item's extra_fields.
 */
export function hasAnyFormQuestions(
  formSchema?: DynamicFormField[] | null,
  items?: Array<{ extra_fields?: DynamicFormField[] | null }> | null
): boolean {
  if (Array.isArray(formSchema) && formSchema.some(isAnswerableFormField)) return true;
  if (
    Array.isArray(items) &&
    items.some(
      (it) =>
        Array.isArray(it.extra_fields) && it.extra_fields.some(isAnswerableFormField)
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Checks whether an agenda has at least one image upload field in either its common
 * form_schema or in any sub-item's extra_fields.
 */
export function hasAnyImageField(
  formSchema?: DynamicFormField[] | null,
  items?: Array<{ extra_fields?: DynamicFormField[] | null }> | null
): boolean {
  if (Array.isArray(formSchema) && formSchema.some((f) => f?.type === "image")) {
    return true;
  }
  if (
    Array.isArray(items) &&
    items.some(
      (it) =>
        Array.isArray(it.extra_fields) &&
        it.extra_fields.some((f) => f?.type === "image")
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Validates selected sub-items (positions for Oprec / competitions for Events).
 */
export function validateItemSelection(params: {
  agendaType: string;
  allowMultipleItems?: boolean | null;
  availableItems: Array<{ id: string; name: string; quota?: number | null }>;
  requestedItemIds: string[];
  locale?: PublicLocale | string | null;
}): { valid: true; selectedItemIds: string[] } | { valid: false; error: string } {
  const { agendaType, allowMultipleItems, availableItems, requestedItemIds, locale } = params;
  const deduped = Array.from(new Set(requestedItemIds.filter(Boolean)));

  if (availableItems.length === 0) {
    return { valid: true, selectedItemIds: [] };
  }

  if (deduped.length === 0) {
    return {
      valid: false,
      error:
        agendaType === "volunteer"
          ? getPublicApiMessage(locale, "selectPosition")
          : getPublicApiMessage(locale, "selectCompetition"),
    };
  }

  if ((agendaType === "volunteer" || allowMultipleItems === false) && deduped.length > 1) {
    return {
      valid: false,
      error: getPublicApiMessage(locale, "singleItemOnly"),
    };
  }

  const validItemIds = new Set(availableItems.map((i) => i.id));
  for (const reqId of deduped) {
    if (!validItemIds.has(reqId)) {
      return { valid: false, error: getPublicApiMessage(locale, "invalidItemChoice") };
    }
  }

  return { valid: true, selectedItemIds: deduped };
}

function validateSingleFieldValue(
  field: DynamicFormField,
  rawValue: unknown,
  itemNamePrefix?: string,
  locale?: PublicLocale | string | null,
  context?: { agendaId?: string; userId?: string | null }
): { valid: true; value: string; portofolioUrl?: string } | { valid: false; error: string } {
  const prefix = itemNamePrefix ? `${itemNamePrefix} — ` : "";
  const value = typeof rawValue === "string" ? rawValue.trim() : "";

  if (field.required && !value) {
    return {
      valid: false,
      error: getPublicApiMessage(locale, "fieldRequired", { prefix, label: field.label }),
    };
  }

  if (!value) {
    return { valid: true, value: "" };
  }

  if (field.type === "image") {
    if (!isRegistrationPrivatePath(value)) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldDocError", {
          prefix,
          label: field.label,
          reason:
            locale === "en"
              ? "Please upload screenshot (JPG/PNG) directly"
              : "Wajib upload screenshot (JPG/PNG) langsung melalui form",
        }),
      };
    }
    if (value.length > 500) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldDocError", {
          prefix,
          label: field.label,
          reason: getPublicApiMessage(locale, "urlMaxLength"),
        }),
      };
    }
    if (
      context &&
      !isRegistrationPrivatePath(value, {
        agendaId: context.agendaId,
        userId: context.userId,
      })
    ) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldDocError", {
          prefix,
          label: field.label,
          reason:
            locale === "en"
              ? "Uploaded file path does not belong to your account or this event"
              : "Path file tidak sesuai dengan akun atau kegiatan ini",
        }),
      };
    }
    return { valid: true, value, portofolioUrl: value.slice(0, 500) };
  }

  if (field.type === "file") {
    const urlCheck = isAllowedDocumentUrl(value, {
      allowOwnStorageImage: false,
      locale,
    });
    if (!urlCheck.valid) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldDocError", {
          prefix,
          label: field.label,
          reason: urlCheck.reason,
        }),
      };
    }
    return { valid: true, value, portofolioUrl: value.slice(0, 500) };
  }

  if (field.type === "select") {
    const opts = Array.isArray(field.options)
      ? field.options.map((o) => o.trim()).filter(Boolean)
      : [];
    if (opts.length > 0 && !opts.includes(value)) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldInvalidSelect", {
          prefix,
          label: field.label,
        }),
      };
    }
    return { valid: true, value };
  }

  if (field.type === "repeater") {
    if (value.length > 12000) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "repeaterTooLarge", { prefix, label: field.label }),
      };
    }
    const parsed = parseRepeaterValue(value);
    if (!parsed) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "repeaterInvalidFormat", { prefix, label: field.label }),
      };
    }
    const subFields = getRepeaterSubFields(field);
    const nonEmptyRows = parsed.filter((r) => !isRepeaterRowEmpty(r));
    const minItems = Math.max(field.required ? 1 : 0, field.min_items ?? (field.required ? 1 : 0));
    const maxItems = Math.min(30, Math.max(minItems || 1, field.max_items ?? 15));
    const itemLabel = field.item_label?.trim() || "Anggota";

    if (field.required && nonEmptyRows.length === 0) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldRequired", { prefix, label: field.label }),
      };
    }
    if (nonEmptyRows.length === 0) {
      return { valid: true, value: "" };
    }
    if (nonEmptyRows.length < minItems) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "repeaterMinItems", {
          prefix,
          label: field.label,
          min: minItems,
          itemLabel: itemLabel.toLowerCase(),
        }),
      };
    }
    if (nonEmptyRows.length > maxItems) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "repeaterMaxItems", {
          prefix,
          label: field.label,
          max: maxItems,
          itemLabel: itemLabel.toLowerCase(),
        }),
      };
    }

    for (let i = 0; i < nonEmptyRows.length; i++) {
      const row = nonEmptyRows[i];
      for (const sf of subFields) {
        const cell = (row[sf.key] || "").trim();
        if (sf.required !== false && !cell) {
          return {
            valid: false,
            error: getPublicApiMessage(locale, "repeaterSubRequired", {
              prefix,
              label: field.label,
              itemLabel,
              index: i + 1,
              colLabel: sf.label,
            }),
          };
        }
        if (cell.length > 200) {
          return {
            valid: false,
            error: getPublicApiMessage(locale, "repeaterSubMaxLength", {
              prefix,
              label: field.label,
              itemLabel,
              index: i + 1,
              colLabel: sf.label,
            }),
          };
        }
        if (sf.type === "select" && cell) {
          const sfOpts = Array.isArray(sf.options)
            ? sf.options.map((o) => o.trim()).filter(Boolean)
            : [];
          if (sfOpts.length > 0 && !sfOpts.includes(cell)) {
            return {
              valid: false,
              error: getPublicApiMessage(locale, "repeaterSubInvalidSelect", {
                prefix,
                label: field.label,
                itemLabel,
                index: i + 1,
                colLabel: sf.label,
              }),
            };
          }
        }
      }
    }

    return { valid: true, value: JSON.stringify(nonEmptyRows) };
  }

  if (value.length > 3000) {
    return {
      valid: false,
      error: getPublicApiMessage(locale, "fieldMaxLength", { prefix, label: field.label }),
    };
  }
  if (field.type === "number" && !/^-?\d+$/.test(value)) {
    return {
      valid: false,
      error: getPublicApiMessage(locale, "fieldInvalidNumber", {
        prefix,
        label: field.label,
      }),
    };
  }
  if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return {
      valid: false,
      error: getPublicApiMessage(locale, "fieldInvalidEmail", {
        prefix,
        label: field.label,
      }),
    };
  }

  return { valid: true, value };
}

/**
 * Validates user answers against a flat form_schema (legacy single-form mode).
 */
export function validateRegistrationResponses(
  formSchema: DynamicFormField[],
  responses: Record<string, string>,
  locale?: PublicLocale | string | null,
  context?: { agendaId?: string; userId?: string | null }
): { valid: true; extractedPortofolioUrl: string | null } | { valid: false; error: string } {
  const answerableFields = formSchema.filter(isAnswerableFormField);
  const formSchemaMap = new Map(answerableFields.map((field) => [field.id, field]));

  for (const submittedKey of Object.keys(responses)) {
    if (!formSchemaMap.has(submittedKey)) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldUnknown", { key: submittedKey }),
      };
    }
  }

  let extractedPortofolioUrl: string | null = null;

  for (const field of answerableFields) {
    const check = validateSingleFieldValue(
      field,
      responses[field.id],
      undefined,
      locale,
      context
    );
    if (!check.valid) return check;
    if (check.portofolioUrl && !extractedPortofolioUrl) {
      extractedPortofolioUrl = check.portofolioUrl;
    }
  }

  return { valid: true, extractedPortofolioUrl };
}

/**
 * Validates common form_schema PLUS per-selected-item extra_fields,
 * returning clean per-item response maps so each competition/position row
 * stores only common answers + its own extra answers.
 */
export function validateMultiItemRegistrationResponses(params: {
  commonSchema: DynamicFormField[];
  selectedItems: Array<{
    id: string;
    name: string;
    extra_fields?: DynamicFormField[] | null;
  }>;
  responses: Record<string, string>;
  locale?: PublicLocale | string | null;
  agendaId?: string;
  userId?: string | null;
}):
  | {
      valid: true;
      responsesByItem: Record<string, Record<string, string>>;
      extractedPortofolioUrl: string | null;
      mergedFieldsForSummary: Array<{ label: string; value: string }>;
    }
  | { valid: false; error: string } {
  const { commonSchema, selectedItems, responses, locale, agendaId, userId } = params;
  const context =
    agendaId !== undefined || userId !== undefined ? { agendaId, userId } : undefined;

  const answerableCommon = commonSchema.filter(isAnswerableFormField);
  const allowedKeys = new Set<string>(answerableCommon.map((f) => f.id));
  for (const item of selectedItems) {
    for (const ef of (item.extra_fields || []).filter(isAnswerableFormField)) {
      allowedKeys.add(ef.id);
    }
  }

  for (const submittedKey of Object.keys(responses)) {
    if (!allowedKeys.has(submittedKey)) {
      return {
        valid: false,
        error: getPublicApiMessage(locale, "fieldUnknown", { key: submittedKey }),
      };
    }
  }

  let extractedPortofolioUrl: string | null = null;
  const commonValues: Record<string, string> = {};
  const mergedFieldsForSummary: Array<{ label: string; value: string }> = [];

  for (const field of answerableCommon) {
    const check = validateSingleFieldValue(
      field,
      responses[field.id],
      undefined,
      locale,
      context
    );
    if (!check.valid) return check;
    if (check.value) {
      commonValues[field.id] = check.value;
      mergedFieldsForSummary.push({ label: field.label, value: check.value });
    }
    if (check.portofolioUrl && !extractedPortofolioUrl) {
      extractedPortofolioUrl = check.portofolioUrl;
    }
  }

  const responsesByItem: Record<string, Record<string, string>> = {};

  for (const item of selectedItems) {
    const itemResponses: Record<string, string> = { ...commonValues };
    const extras = Array.isArray(item.extra_fields)
      ? item.extra_fields.filter(isAnswerableFormField)
      : [];

    for (const ef of extras) {
      const check = validateSingleFieldValue(
        ef,
        responses[ef.id],
        item.name,
        locale,
        context
      );
      if (!check.valid) return check;
      if (check.value) {
        itemResponses[ef.id] = check.value;
        mergedFieldsForSummary.push({
          label: `[${item.name}] ${ef.label}`,
          value: check.value,
        });
      }
      if (check.portofolioUrl && !extractedPortofolioUrl) {
        extractedPortofolioUrl = check.portofolioUrl;
      }
    }

    responsesByItem[item.id] = itemResponses;
  }

  return {
    valid: true,
    responsesByItem,
    extractedPortofolioUrl,
    mergedFieldsForSummary,
  };
}

/**
 * Validates admin edits to an existing registration's `responses`:
 * - Updates only editable answerable schema fields (never overwrites slot rule keys, private image paths, or legacy entries).
 * - Re-computes `portofolio_url` cleanly from private image or allowed file link answers.
 */
export function validateAdminEditedResponses(params: {
  schemaFields: DynamicFormField[];
  existingResponses: Record<string, string>;
  editedResponses: Record<string, string>;
  locale?: PublicLocale | string | null;
}):
  | { valid: true; mergedResponses: Record<string, string>; extractedPortofolioUrl: string | null }
  | { valid: false; error: string } {
  const { schemaFields, existingResponses, editedResponses, locale = "id" } = params;
  const mergedResponses: Record<string, string> = {};

  for (const [k, v] of Object.entries(existingResponses || {})) {
    if (typeof v === "string") {
      mergedResponses[k] = v;
    }
  }

  let extractedPortofolioUrl: string | null = null;

  for (const field of schemaFields.filter(isAnswerableFormField)) {
    if (isSlotRuleFieldId(field.id) || field.type === "image") {
      const existingVal = mergedResponses[field.id];
      if (!extractedPortofolioUrl && typeof existingVal === "string" && isRegistrationPrivatePath(existingVal)) {
        extractedPortofolioUrl = existingVal.slice(0, 500);
      }
      continue;
    }

    if (!(field.id in editedResponses)) {
      const existingVal = mergedResponses[field.id];
      if (field.type === "file" && typeof existingVal === "string" && existingVal.trim() && !extractedPortofolioUrl) {
        extractedPortofolioUrl = existingVal.trim().slice(0, 500);
      }
      continue;
    }

    const check = validateSingleFieldValue(
      field,
      editedResponses[field.id],
      undefined,
      locale
    );
    if (!check.valid) return check;

    if (check.value) {
      mergedResponses[field.id] = check.value;
    } else {
      delete mergedResponses[field.id];
    }

    if (check.portofolioUrl && !extractedPortofolioUrl) {
      extractedPortofolioUrl = check.portofolioUrl;
    }
  }

  return { valid: true, mergedResponses, extractedPortofolioUrl };
}

/**
 * Pure aggregation helper attaching items + accepted/rejected counts to agenda objects.
 * Rows with status === 'rejected' do not occupy quota slots.
 */
export function aggregateAgendaItemsAndCounts<T extends Partial<AgendaKegiatan>>(
  agendas: T[],
  items: AgendaItem[],
  applications: Array<{
    agenda_id: string;
    item_id?: string | null;
    status?: string | null;
    row_count?: number;
  }>
): T[] {
  const itemAcceptedMap = new Map<string, number>();
  const itemRejectedMap = new Map<string, number>();
  const agendaAcceptedMap = new Map<string, number>();
  const agendaPendingMap = new Map<string, number>();

  for (const row of applications) {
    const delta = typeof row.row_count === "number" ? Math.max(0, row.row_count) : 1;
    if (delta === 0) continue;
    const isRejected = row.status === "rejected";
    if (row.status === "pending") {
      agendaPendingMap.set(row.agenda_id, (agendaPendingMap.get(row.agenda_id) || 0) + delta);
    }
    if (!isRejected) {
      agendaAcceptedMap.set(
        row.agenda_id,
        (agendaAcceptedMap.get(row.agenda_id) || 0) + delta
      );
      if (row.item_id) {
        itemAcceptedMap.set(row.item_id, (itemAcceptedMap.get(row.item_id) || 0) + delta);
      }
    } else if (row.item_id) {
      itemRejectedMap.set(row.item_id, (itemRejectedMap.get(row.item_id) || 0) + delta);
    }
  }

  const itemsByAgenda = new Map<string, AgendaItem[]>();
  for (const raw of items) {
    const enrichedItem: AgendaItem = {
      ...raw,
      extra_fields: Array.isArray(raw.extra_fields) ? raw.extra_fields : [],
      filled_count: itemAcceptedMap.get(raw.id) || 0,
      rejected_count: itemRejectedMap.get(raw.id) || 0,
    };
    const existing = itemsByAgenda.get(raw.agenda_id) || [];
    existing.push(enrichedItem);
    itemsByAgenda.set(raw.agenda_id, existing);
  }

  return agendas.map((agenda) => {
    if (!agenda.id) return agenda;
    return {
      ...agenda,
      items: itemsByAgenda.get(agenda.id) || [],
      accepted_count: agendaAcceptedMap.get(agenda.id) || 0,
      pending_count: agendaPendingMap.get(agenda.id) || 0,
    };
  });
}
