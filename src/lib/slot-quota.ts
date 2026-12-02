/**
 * Sistem Jatah Slot per Cabang Lomba (Angkatan × Jurusan + Slot Tambahan).
 *
 * Aturan inti (dicerminkan 1:1 oleh trigger SQL `assign_agenda_slot_bucket`):
 * 1. Setiap kombinasi Angkatan × Jurusan punya jatah wajib (per_class_quota).
 * 2. Pendaftar TIDAK memilih jenis slot. Sistem otomatis memasukkan ke jatah wajib
 *    kelasnya selama masih ada sisa (tim campuran → jatah wajib jurusan mana pun di angkatannya).
 * 3. Setelah jatah wajib kelasnya penuh, pendaftar berikutnya masuk Slot Tambahan
 *    (sisa kuota = quota − total jatah wajib), dengan opsi:
 *    - after_all_classes: tambahan baru terbuka setelah semua jatah wajib penuh.
 *    - max_extra_per_angkatan: batas tim tambahan per angkatan agar merata.
 * 4. Lewat batas waktu fase wajib (release_at) atau dilepas manual (released),
 *    jatah wajib yang kosong otomatis ikut terbuka sebagai slot tambahan.
 */
import type { DynamicFormField, SlotExtraOccupant, SlotQuotaRules } from "../types/agenda";
import { parseDeadlineInstant, parseRegistrationOpenInstant } from "./registration-utils";

export const SLOT_ANGKATAN_FIELD_ID = "__slot_angkatan";
export const SLOT_JURUSAN_FIELD_ID = "__slot_jurusan";
export const MIXED_JURUSAN_VALUE = "Campuran";

export const DEFAULT_SLOT_QUOTA_RULES: SlotQuotaRules = {
  enabled: true,
  angkatan_options: ["2023", "2024", "2025"],
  jurusan_options: ["TI", "SI"],
  per_class_quota: 1,
  extra_mode: "after_own_class",
  extra_team_mode: "any",
  max_extra_per_angkatan: 1,
  allow_mixed: true,
  release_at: null,
  released: false,
};

function cleanOptionList(raw: unknown, max = 12): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    // ":" dipakai sebagai pemisah kunci bucket, jadi dibuang dari nilai opsi
    const s = v.replace(/:/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!s || s.toLowerCase() === MIXED_JURUSAN_VALUE.toLowerCase()) continue;
    if (seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Sanitasi aturan slot dari input admin / JSONB database. */
export function normalizeSlotQuotaRules(raw: unknown): SlotQuotaRules | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<SlotQuotaRules>;
  const angkatan = cleanOptionList(r.angkatan_options);
  const jurusan = cleanOptionList(r.jurusan_options);
  const per =
    typeof r.per_class_quota === "number" && Number.isFinite(r.per_class_quota)
      ? Math.max(1, Math.min(20, Math.floor(r.per_class_quota)))
      : 1;
  const maxExtra =
    typeof r.max_extra_per_angkatan === "number" &&
    Number.isFinite(r.max_extra_per_angkatan) &&
    Math.floor(r.max_extra_per_angkatan) > 0
      ? Math.min(50, Math.floor(r.max_extra_per_angkatan))
      : null;
  let releaseAt: string | null = null;
  if (typeof r.release_at === "string" && r.release_at.trim()) {
    const d = new Date(r.release_at);
    if (!Number.isNaN(d.getTime())) releaseAt = r.release_at.trim();
  }
  const mixedAllowed = cleanOptionList(r.mixed_allowed_angkatan).filter((a) =>
    angkatan.includes(a)
  );
  const extraTeamMode: "any" | "per_jurusan" | "mixed_only" =
    r.extra_team_mode === "per_jurusan"
      ? "per_jurusan"
      : r.extra_team_mode === "mixed_only"
        ? "mixed_only"
        : "any";
  return {
    enabled: Boolean(r.enabled) && angkatan.length > 0 && jurusan.length > 0,
    angkatan_options: angkatan,
    jurusan_options: jurusan,
    per_class_quota: per,
    extra_mode:
      r.extra_mode === "after_all_classes"
        ? "after_all_classes"
        : r.extra_mode === "always_open"
          ? "always_open"
          : "after_own_class",
    extra_team_mode: extraTeamMode,
    max_extra_per_angkatan: maxExtra,
    allow_mixed: r.allow_mixed !== false,
    mixed_allowed_angkatan: mixedAllowed,
    release_at: releaseAt,
    released: Boolean(r.released),
  };
}

export function getExtraTeamMode(
  rules: SlotQuotaRules
): "any" | "per_jurusan" | "mixed_only" {
  if (rules.extra_team_mode === "per_jurusan") return "per_jurusan";
  if (rules.extra_team_mode === "mixed_only") return "mixed_only";
  return "any";
}

export function isMixedAllowedForAngkatan(
  rules: SlotQuotaRules,
  angkatan?: string | null
): boolean {
  if (!rules.allow_mixed) return false;
  const list = Array.isArray(rules.mixed_allowed_angkatan)
    ? rules.mixed_allowed_angkatan.filter(Boolean)
    : [];
  if (list.length === 0) return true;
  if (!angkatan) return false;
  return list.includes(angkatan);
}

/**
 * Mengembalikan true jika opsi "Campuran" boleh tampil/dipilih untuk `angkatan` ini:
 * - Diperbolehkan untuk jatah wajib (isMixedAllowedForAngkatan), ATAU
 * - extra_team_mode memperbolehkan Campuran ("any" / "mixed_only") dan angkatan ini
 *   sudah mengisi minimal 1 jatah wajib (atau fase wajib dilepas), sehingga bisa
 *   mendaftar tim campuran ke Slot Tambahan (Rebutan).
 */
export function isMixedOptionAvailable(
  rules: SlotQuotaRules,
  angkatan: string | null | undefined,
  counts: Record<string, number>,
  now: Date = new Date()
): boolean {
  if (!angkatan) return false;
  if (isMixedAllowedForAngkatan(rules, angkatan)) return true;
  const extraTeamMode = getExtraTeamMode(rules);
  if (extraTeamMode === "per_jurusan") return false;
  if (rules.extra_mode === "always_open") return true;
  if (isSlotReleased(rules, now)) return true;
  return rules.jurusan_options.some(
    (j) => (counts[getWajibBucketKey(angkatan, j)] || 0) >= rules.per_class_quota
  );
}

export function isSlotRulesActive(rules?: SlotQuotaRules | null): rules is SlotQuotaRules {
  return Boolean(
    rules && rules.enabled && rules.angkatan_options.length > 0 && rules.jurusan_options.length > 0
  );
}

export function getWajibBucketKey(angkatan: string, jurusan: string): string {
  return `wajib:${angkatan}:${jurusan}`;
}

export function getTambahanBucketKey(angkatan: string): string {
  return `tambahan:${angkatan}`;
}

export function isSlotReleased(rules: SlotQuotaRules, now: Date = new Date()): boolean {
  if (rules.released) return true;
  if (!rules.release_at) return false;
  const t = new Date(rules.release_at).getTime();
  return !Number.isNaN(t) && now.getTime() >= t;
}

export function computeSlotCapacity(rules: SlotQuotaRules, quota: number | null | undefined) {
  const classCount = rules.angkatan_options.length * rules.jurusan_options.length;
  const wajibTotal = classCount * rules.per_class_quota;
  const hasQuota = typeof quota === "number";
  const extraSlots = hasQuota ? Math.max(0, (quota as number) - wajibTotal) : null;
  return {
    classCount,
    wajibTotal,
    extraSlots,
    overQuota: hasQuota && wajibTotal > (quota as number),
  };
}

export type SlotAllocation =
  | { kind: "wajib"; bucket: string; angkatan: string; jurusan: string }
  | { kind: "tambahan"; bucket: string; angkatan: string; released: boolean }
  | {
      kind: "blocked";
      reason:
        | "invalid"
        | "total_full"
        | "extra_locked_all"
        | "extra_full"
        | "angkatan_extra_limit"
        | "extra_per_jurusan_only"
        | "extra_mixed_only";
      angkatan?: string;
    };

/**
 * Menentukan slot yang otomatis didapat pendaftar berdasarkan angkatan & jurusan timnya.
 * `counts` = jumlah pendaftaran aktif (non-ditolak) per bucket pada cabang ini.
 */
export function resolveSlotAllocation(params: {
  rules: SlotQuotaRules;
  quota: number | null | undefined;
  counts: Record<string, number>;
  totalActive: number;
  angkatan: string;
  jurusan: string;
  now?: Date;
}): SlotAllocation {
  const { rules, quota, counts, totalActive, angkatan, jurusan } = params;
  const now = params.now ?? new Date();
  const isMixed = jurusan === MIXED_JURUSAN_VALUE;

  const mixedAllowedInWajib = isMixedAllowedForAngkatan(rules, angkatan);
  if (!rules.angkatan_options.includes(angkatan)) return { kind: "blocked", reason: "invalid" };
  if (
    isMixed
      ? !isMixedOptionAvailable(rules, angkatan, counts, now)
      : !rules.jurusan_options.includes(jurusan)
  ) {
    return { kind: "blocked", reason: "invalid" };
  }
  if (typeof quota === "number" && totalActive >= quota) {
    return { kind: "blocked", reason: "total_full", angkatan };
  }

  // 1) Jatah wajib kelas sendiri selalu didahulukan
  //    (Jika Campuran tidak diizinkan mengisi jatah wajib angkatan ini, langsung masuk jalur Slot Tambahan)
  if (!isMixed || mixedAllowedInWajib) {
    const candidates = isMixed ? rules.jurusan_options : [jurusan];
    for (const j of candidates) {
      const key = getWajibBucketKey(angkatan, j);
      if ((counts[key] || 0) < rules.per_class_quota) {
        return { kind: "wajib", bucket: key, angkatan, jurusan: j };
      }
    }
  }

  // 2) Jatah wajib kelasnya penuh → Slot Tambahan
  const extraTeamMode = getExtraTeamMode(rules);
  if (isMixed && extraTeamMode === "per_jurusan") {
    return { kind: "blocked", reason: "extra_per_jurusan_only", angkatan };
  }
  if (!isMixed && extraTeamMode === "mixed_only") {
    return { kind: "blocked", reason: "extra_mixed_only", angkatan };
  }

  const released = isSlotReleased(rules, now);
  if (rules.extra_mode === "after_all_classes" && !released) {
    const allFull = rules.angkatan_options.every((a) =>
      rules.jurusan_options.every(
        (j) => (counts[getWajibBucketKey(a, j)] || 0) >= rules.per_class_quota
      )
    );
    if (!allFull) return { kind: "blocked", reason: "extra_locked_all", angkatan };
  }

  const tambahanKey = getTambahanBucketKey(angkatan);
  const effectiveMaxExtra =
    typeof rules.max_extra_per_angkatan === "number" && rules.max_extra_per_angkatan > 0
      ? rules.max_extra_per_angkatan
      : null;
  if (
    !released &&
    effectiveMaxExtra !== null &&
    (counts[tambahanKey] || 0) >= effectiveMaxExtra
  ) {
    return { kind: "blocked", reason: "angkatan_extra_limit", angkatan };
  }

  if (!released) {
    const { extraSlots } = computeSlotCapacity(rules, quota);
    if (extraSlots !== null) {
      const extraUsed = Object.entries(counts)
        .filter(([k]) => k.startsWith("tambahan:"))
        .reduce((s, [, v]) => s + (v || 0), 0);
      if (extraUsed >= extraSlots) return { kind: "blocked", reason: "extra_full", angkatan };
    }
  }

  return { kind: "tambahan", bucket: tambahanKey, angkatan, released };
}

/** Label ramah untuk bucket slot (dipakai di admin, PDF, Excel). */
export function describeSlotBucket(bucket?: string | null): string {
  if (!bucket) return "-";
  const parts = bucket.split(":");
  if (parts[0] === "wajib" && parts.length >= 3) {
    return `Jatah Wajib ${parts[1]} · ${parts.slice(2).join(":")}`;
  }
  if (parts[0] === "tambahan") {
    return parts[1] ? `Slot Tambahan · ${parts[1]}` : "Slot Tambahan";
  }
  return bucket;
}

/** 2 pertanyaan otomatis (Angkatan & Jurusan Tim) yang wajib ada di cabang beraturan slot. */
export function buildSlotRuleFields(rules: SlotQuotaRules): DynamicFormField[] {
  return [
    {
      id: SLOT_ANGKATAN_FIELD_ID,
      type: "select",
      label: "Angkatan Tim",
      required: true,
      placeholder: "Pilih angkatan tim kamu",
      options: [...rules.angkatan_options],
    },
    {
      id: SLOT_JURUSAN_FIELD_ID,
      type: "select",
      label: "Jurusan Tim",
      required: true,
      placeholder: "Pilih jurusan tim kamu",
      options: [
        ...rules.jurusan_options,
        ...(rules.allow_mixed || getExtraTeamMode(rules) !== "per_jurusan"
          ? [MIXED_JURUSAN_VALUE]
          : []),
      ],
    },
  ];
}

export function isSlotRuleFieldId(id?: string | null): boolean {
  return id === SLOT_ANGKATAN_FIELD_ID || id === SLOT_JURUSAN_FIELD_ID;
}

/** Sinkronkan pertanyaan Angkatan/Jurusan Tim di extra_fields sesuai aturan slot. */
export function syncSlotRuleFields(
  extraFields: DynamicFormField[] | null | undefined,
  rules: SlotQuotaRules | null | undefined
): DynamicFormField[] {
  const rest = (extraFields || []).filter((f) => !isSlotRuleFieldId(f.id));
  if (!isSlotRulesActive(rules)) return rest;
  return [...buildSlotRuleFields(rules), ...rest];
}

/** Hitung jumlah aktif per bucket dari daftar pendaftaran (non-ditolak). */
export function countSlotBuckets(
  rows: Array<{ item_id?: string | null; slot_bucket?: string | null; status?: string | null }>
): Map<string, Record<string, number>> {
  const map = new Map<string, Record<string, number>>();
  for (const row of rows) {
    if (!row.item_id || !row.slot_bucket || row.status === "rejected") continue;
    const rec = map.get(row.item_id) || {};
    rec[row.slot_bucket] = (rec[row.slot_bucket] || 0) + 1;
    map.set(row.item_id, rec);
  }
  return map;
}

/**
 * Rincian pengisi Slot Tambahan (non-PII: hanya angkatan + jurusan / Campuran)
 * agar publik & panitia bisa melihat siapa yang mengisi slot rebutan.
 */
export function countSlotExtraDetails(
  rows: Array<{
    item_id?: string | null;
    slot_bucket?: string | null;
    status?: string | null;
    responses?: Record<string, string> | null;
  }>
): Map<string, SlotExtraOccupant[]> {
  const nested = new Map<string, Map<string, SlotExtraOccupant>>();
  for (const row of rows) {
    if (
      !row.item_id ||
      !row.slot_bucket ||
      !row.slot_bucket.startsWith("tambahan:") ||
      row.status === "rejected"
    ) {
      continue;
    }
    const angkatan = row.slot_bucket.slice("tambahan:".length).trim();
    if (!angkatan) continue;
    const rawJurusan =
      typeof row.responses?.[SLOT_JURUSAN_FIELD_ID] === "string"
        ? row.responses[SLOT_JURUSAN_FIELD_ID].trim()
        : "";
    const jurusan = rawJurusan || "";
    const key = `${angkatan}||${jurusan}`;
    let itemMap = nested.get(row.item_id);
    if (!itemMap) {
      itemMap = new Map<string, SlotExtraOccupant>();
      nested.set(row.item_id, itemMap);
    }
    const existing = itemMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      itemMap.set(key, { angkatan, jurusan, count: 1 });
    }
  }
  const out = new Map<string, SlotExtraOccupant[]>();
  for (const [itemId, itemMap] of nested.entries()) {
    out.set(itemId, Array.from(itemMap.values()));
  }
  return out;
}

/**
 * Deteksi kemungkinan "nembak" slot: jurusan anggota di Daftar Anggota tidak cocok
 * dengan jurusan slot yang dipakai. Hanya peringatan untuk panitia (bukan penolakan otomatis).
 */
export function detectSlotMemberMismatch(
  bucket: string | null | undefined,
  memberJurusanValues: string[]
): boolean {
  if (!bucket || !bucket.startsWith("wajib:")) return false;
  const jurusan = bucket.split(":").slice(2).join(":").trim();
  if (!jurusan || memberJurusanValues.length === 0) return false;
  const escaped = jurusan.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i");
  const matching = memberJurusanValues.filter((v) => re.test(v)).length;
  // Wajib jurusan tertentu: mayoritas anggota harus dari jurusan tsb
  return matching * 2 < memberJurusanValues.length;
}

/**
 * Memastikan jadwal lepas slot wajib (`release_at`) berada di antara waktu buka
 * pendaftaran (`registrationOpenAt`) dan waktu tutup pendaftaran (`deadline`).
 */
export function validateSlotReleaseWindow(
  releaseAt?: string | null,
  registrationOpenAt?: string | null,
  deadline?: string | null
): { valid: true } | { valid: false; error: string } {
  if (!releaseAt || !releaseAt.trim()) return { valid: true };
  const releaseDate = parseDeadlineInstant(releaseAt);
  if (!releaseDate) {
    return { valid: false, error: "Format tanggal/jam batas fase wajib tidak valid." };
  }
  const openDate = parseRegistrationOpenInstant(registrationOpenAt);
  if (openDate && releaseDate.getTime() < openDate.getTime()) {
    return {
      valid: false,
      error: "Batas fase wajib tidak boleh lebih awal dari jadwal buka pendaftaran.",
    };
  }
  const closeDate = parseDeadlineInstant(deadline);
  if (closeDate && releaseDate.getTime() >= closeDate.getTime()) {
    return {
      valid: false,
      error: "Batas fase wajib harus lebih awal dari jadwal penutupan pendaftaran.",
    };
  }
  return { valid: true };
}
