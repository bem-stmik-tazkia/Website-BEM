"use client";

import React, { useState } from "react";
import {
  FiCheck,
  FiChevronDown,
  FiChevronUp,
  FiInfo,
  FiUsers,
  FiZap,
} from "react-icons/fi";
import type { SlotExtraOccupant, SlotQuotaRules } from "@/types/agenda";
import {
  MIXED_JURUSAN_VALUE,
  computeSlotCapacity,
  getExtraTeamMode,
  getWajibBucketKey,
  isSlotReleased,
  isSlotRulesActive,
} from "@/lib/slot-quota";

interface SlotBreakdownLabels {
  wajib: string;
  extra: string;
  released: string;
  details: string;
  hide: string;
  extraSlotTitle: string;
  extraInfoAria: string;
  extraInfoBtn: string;
  filledBy: string;
  mixedTag: string;
  noExtraYet: string;
  remainingSlot: (n: number) => string;
  ruleAfterOwnClass: string;
  ruleAfterAllClasses: string;
  ruleAlwaysOpen: string;
  ruleLimitPerBatch: (max: number) => string;
  ruleLimitFree: string;
  ruleTeamAny: string;
  ruleTeamPerJurusan: string;
  ruleTeamMixedOnly: string;
  releasedHint: string;
  open: string;
}

const LABELS: Record<string, SlotBreakdownLabels> = {
  id: {
    wajib: "Wajib",
    extra: "Tambahan",
    released: "Dilepas",
    details: "Rincian",
    hide: "Tutup",
    extraSlotTitle: "Slot Tambahan (Rebutan)",
    extraInfoAria: "Info aturan slot tambahan",
    extraInfoBtn: "Info",
    filledBy: "Terisi oleh",
    mixedTag: "Campuran",
    noExtraYet: "Belum ada tim di slot tambahan",
    remainingSlot: (n) => `Sisa ${n} slot`,
    ruleAfterOwnClass:
      "Slot rebutan (siapa cepat dia dapat) — terbuka setelah jatah wajib kelas kamu terisi.",
    ruleAfterAllClasses:
      "Slot rebutan (siapa cepat dia dapat) — terbuka setelah seluruh jatah wajib semua kelas terisi.",
    ruleAlwaysOpen:
      "Slot rebutan (siapa cepat dia dapat) — terbuka sejak awal tanpa harus menunggu jatah wajib penuh.",
    ruleLimitPerBatch: (max) => `Maksimal ${max} tim tambahan per angkatan.`,
    ruleLimitFree: "Bebas rebutan antar angkatan (tanpa batas per angkatan).",
    ruleTeamAny: "Jenis tim: bebas per jurusan maupun campuran.",
    ruleTeamPerJurusan: "Jenis tim: hanya per jurusan (1 jurusan).",
    ruleTeamMixedOnly: "Jenis tim: khusus tim campuran antar jurusan.",
    releasedHint: "Jatah wajib kosong sudah dilepas ke slot umum.",
    open: "Terbuka",
  },
  en: {
    wajib: "Mandatory",
    extra: "Extra",
    released: "Open",
    details: "Details",
    hide: "Hide",
    extraSlotTitle: "Extra Slots (First-Come)",
    extraInfoAria: "Extra slot rules info",
    extraInfoBtn: "Info",
    filledBy: "Filled by",
    mixedTag: "Mixed",
    noExtraYet: "No teams in extra slots yet",
    remainingSlot: (n) => `${n} left`,
    ruleAfterOwnClass:
      "First-come, first-served — unlocks once your class's mandatory slot is filled.",
    ruleAfterAllClasses:
      "First-come, first-served — unlocks once all classes' mandatory slots are filled.",
    ruleAlwaysOpen:
      "First-come, first-served — open from the start without waiting for mandatory slots to fill.",
    ruleLimitPerBatch: (max) => `Maximum ${max} extra team(s) per batch.`,
    ruleLimitFree: "Open competition across all batches (no per-batch cap).",
    ruleTeamAny: "Team type: single-major or mixed teams allowed.",
    ruleTeamPerJurusan: "Team type: single-major teams only.",
    ruleTeamMixedOnly: "Team type: mixed-major teams only.",
    releasedHint: "Unused mandatory slots are now open to everyone.",
    open: "Open",
  },
  ar: {
    wajib: "إلزامي",
    extra: "إضافي",
    released: "مفتوح",
    details: "تفاصيل المقاعد",
    hide: "إخفاء",
    extraSlotTitle: "المقاعد الإضافية (بأسبقية التسجيل)",
    extraInfoAria: "معلومات قواعد المقاعد الإضافية",
    extraInfoBtn: "معلومات",
    filledBy: "مسجل من",
    mixedTag: "مختلط",
    noExtraYet: "لا توجد فرق في المقاعد الإضافية بعد",
    remainingSlot: (n) => `متبقي ${n}`,
    ruleAfterOwnClass:
      "بأسبقية التسجيل — يُفتح بعد امتلاء المقعد الإلزامي لقسمك.",
    ruleAfterAllClasses:
      "بأسبقية التسجيل — يُفتح بعد امتلاء جميع المقاعد الإلزامية لكل الأقسام.",
    ruleAlwaysOpen:
      "بأسبقية التسجيل — مفتوح منذ البداية دون انتظار امتلاء المقاعد الإلزامية.",
    ruleLimitPerBatch: (max) => `الحد الأقصى ${max} فريق إضافي لكل دفعة.`,
    ruleLimitFree: "مفتوح للتنافس بين جميع الدفعات دون حد لكل دفعة.",
    ruleTeamAny: "نوع الفريق: تخصص واحد أو مختلط.",
    ruleTeamPerJurusan: "نوع الفريق: تخصص واحد فقط.",
    ruleTeamMixedOnly: "نوع الفريق: فرق مختلطة فقط.",
    releasedHint: "المقاعد الإلزامية غير المستخدمة مفتوحة للجميع الآن.",
    open: "متاح",
  },
  fr: {
    wajib: "Obligatoire",
    extra: "Suppl.",
    released: "Ouvert",
    details: "Détails",
    hide: "Masquer",
    extraSlotTitle: "Places suppl. (1er arrivé)",
    extraInfoAria: "Infos sur les places supplémentaires",
    extraInfoBtn: "Infos",
    filledBy: "Occupé par",
    mixedTag: "Mixte",
    noExtraYet: "Aucune équipe en place supplémentaire",
    remainingSlot: (n) => `${n} restante${n > 1 ? "s" : ""}`,
    ruleAfterOwnClass:
      "Premier arrivé, premier servi — ouvert dès que le quota obligatoire de votre classe est rempli.",
    ruleAfterAllClasses:
      "Premier arrivé, premier servi — ouvert une fois tous les quotas obligatoires remplis.",
    ruleAlwaysOpen:
      "Premier arrivé, premier servi — ouvert dès le début sans attendre les places obligatoires.",
    ruleLimitPerBatch: (max) => `Maximum ${max} équipe(s) suppl. par promotion.`,
    ruleLimitFree: "Libre entre promotions (sans limite par promotion).",
    ruleTeamAny: "Type d'équipe : filière unique ou mixte autorisée.",
    ruleTeamPerJurusan: "Type d'équipe : filière unique uniquement.",
    ruleTeamMixedOnly: "Type d'équipe : équipes mixtes uniquement.",
    releasedHint: "Les places obligatoires libres sont ouvertes à tous.",
    open: "Ouvert",
  },
  ja: {
    wajib: "必須",
    extra: "追加",
    released: "開放中",
    details: "枠の内訳",
    hide: "閉じる",
    extraSlotTitle: "追加枠（先着順）",
    extraInfoAria: "追加枠のルール情報",
    extraInfoBtn: "詳細",
    filledBy: "登録済み",
    mixedTag: "混合",
    noExtraYet: "追加枠の登録はまだありません",
    remainingSlot: (n) => `残り ${n} 枠`,
    ruleAfterOwnClass:
      "先着順 — 自クラスの必須枠が埋まると申し込み可能になります。",
    ruleAfterAllClasses:
      "先着順 — 全クラスの必須枠が埋まると申し込み可能になります。",
    ruleAlwaysOpen:
      "先着順 — 必須枠が埋まるのを待たずに最初から申し込み可能です。",
    ruleLimitPerBatch: (max) => `学年あたり最大 ${max} チームまで。`,
    ruleLimitFree: "学年制限なし（全学年で先着順）。",
    ruleTeamAny: "チーム構成：単一学科・混合チームどちらも可。",
    ruleTeamPerJurusan: "チーム構成：単一学科チームのみ。",
    ruleTeamMixedOnly: "チーム構成：学科混合チームのみ。",
    releasedHint: "空き必須枠は一般枠として開放されています。",
    open: "空き",
  },
};

export default function SlotBreakdownPanel({
  rules,
  quota,
  counts = {},
  extraDetails,
  locale = "id",
  compact = false,
  attached = false,
  stopPropagation = false,
}: {
  rules?: SlotQuotaRules | null;
  quota?: number | null;
  counts?: Record<string, number>;
  extraDetails?: SlotExtraOccupant[];
  locale?: string;
  compact?: boolean;
  attached?: boolean;
  stopPropagation?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [showExtraInfo, setShowExtraInfo] = useState(false);

  if (!isSlotRulesActive(rules)) return null;

  const baseLoc = (locale || "id").toLowerCase().split("-")[0];
  const l = LABELS[baseLoc] || LABELS.id;
  const { wajibTotal, extraSlots } = computeSlotCapacity(rules, quota);
  const released = isSlotReleased(rules);
  const extraTeamMode = getExtraTeamMode(rules);
  const effectiveMaxExtra =
    typeof rules.max_extra_per_angkatan === "number" &&
    rules.max_extra_per_angkatan > 0
      ? rules.max_extra_per_angkatan
      : null;

  let wajibUsed = 0;
  for (const ang of rules.angkatan_options) {
    for (const jur of rules.jurusan_options) {
      wajibUsed += Math.min(
        rules.per_class_quota,
        counts[getWajibBucketKey(ang, jur)] || 0
      );
    }
  }

  const extraEntries: SlotExtraOccupant[] =
    extraDetails && extraDetails.length > 0
      ? [...extraDetails].sort((a, b) => {
          const idxA = rules.angkatan_options.indexOf(a.angkatan);
          const idxB = rules.angkatan_options.indexOf(b.angkatan);
          if (idxA !== -1 && idxB !== -1 && idxA !== idxB) return idxA - idxB;
          if (idxA !== -1 && idxB === -1) return -1;
          if (idxA === -1 && idxB !== -1) return 1;
          const cmpA = a.angkatan.localeCompare(b.angkatan);
          return cmpA !== 0 ? cmpA : a.jurusan.localeCompare(b.jurusan);
        })
      : Object.entries(counts)
          .filter(([k, v]) => k.startsWith("tambahan:") && (v || 0) > 0)
          .map(([k, v]) => ({
            angkatan: k.slice("tambahan:".length).trim(),
            jurusan: "",
            count: v || 0,
          }))
          .sort((a, b) => {
            const idxA = rules.angkatan_options.indexOf(a.angkatan);
            const idxB = rules.angkatan_options.indexOf(b.angkatan);
            if (idxA !== -1 && idxB !== -1) return idxA - idxB;
            if (idxA !== -1) return -1;
            if (idxB !== -1) return 1;
            return a.angkatan.localeCompare(b.angkatan);
          });

  const extraUsed = extraEntries.reduce((sum, entry) => sum + entry.count, 0);
  const extraRemaining =
    extraSlots !== null ? Math.max(0, extraSlots - extraUsed) : null;

  const handleToggle = (e: React.MouseEvent | React.KeyboardEvent) => {
    if (stopPropagation) e.stopPropagation();
    setOpen((prev) => !prev);
  };

  return (
    <div
      className={
        attached
          ? "bg-slate-50/90 text-left"
          : "rounded-xl border border-outline-variant/40 bg-slate-50/80 text-left overflow-hidden"
      }
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className={`w-full flex items-center justify-between gap-2 transition-colors hover:bg-indigo-50/60 cursor-pointer select-none ${
          compact ? "px-2.5 py-1.5" : "px-3 py-2"
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 text-[11px] leading-none truncate">
          <span className="inline-flex items-center gap-1 text-slate-700 font-semibold shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
            <span>{l.wajib}</span>
            <strong className="font-extrabold text-slate-900">
              {wajibUsed}/{wajibTotal}
            </strong>
          </span>
          {(extraSlots === null || extraSlots > 0 || extraUsed > 0) && (
            <>
              <span className="text-slate-300 font-bold" aria-hidden="true">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-amber-800 font-semibold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                <span>{l.extra}</span>
                <strong className="font-extrabold text-amber-950">
                  {extraUsed}
                  {extraSlots !== null ? `/${extraSlots}` : ""}
                </strong>
              </span>
            </>
          )}
          {released && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold shrink-0">
              {l.released}
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-primary shrink-0 whitespace-nowrap">
          <span>{open ? l.hide : l.details}</span>
          {open ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
        </span>
      </button>

      {open && (
        <div
          className={`border-t border-outline-variant/30 space-y-2 ${
            compact ? "p-2" : "p-2.5"
          }`}
        >
          <div className="space-y-1.5">
            {rules.angkatan_options.map((ang) => (
              <div
                key={ang}
                className="bg-white/95 rounded-lg px-2.5 py-2 border border-indigo-100 space-y-1.5"
              >
                <span className="text-[11px] font-extrabold text-slate-800 block leading-none">
                  {ang}
                </span>
                <div
                  className={`grid gap-1.5 ${
                    rules.jurusan_options.length === 1 ? "grid-cols-1" : "grid-cols-2"
                  }`}
                >
                  {rules.jurusan_options.map((jur) => {
                    const used = counts[getWajibBucketKey(ang, jur)] || 0;
                    const isFull = used >= rules.per_class_quota;
                    return (
                      <span
                        key={jur}
                        title={`${jur}: ${used}/${rules.per_class_quota}`}
                        className={`inline-flex items-center justify-between gap-1 px-2 py-1 rounded-md text-[10px] font-bold border min-w-0 ${
                          isFull
                            ? "bg-slate-100 text-slate-500 border-slate-200"
                            : "bg-emerald-50 text-emerald-800 border-emerald-200"
                        }`}
                      >
                        <span className="truncate">{jur}</span>
                        <span className="inline-flex items-center gap-0.5 shrink-0">
                          {used}/{rules.per_class_quota}
                          {isFull && <FiCheck size={10} className="text-emerald-600 shrink-0" />}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {(extraSlots === null || extraSlots > 0 || extraUsed > 0 || released) && (
            <div className="bg-amber-50/90 border border-amber-200/90 rounded-lg p-2.5 space-y-2 text-[10px]">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  <FiZap size={12} className="text-amber-600 shrink-0" />
                  <span className="font-extrabold text-amber-950 leading-snug">
                    {l.extraSlotTitle}
                  </span>
                  <button
                    type="button"
                    aria-label={l.extraInfoAria}
                    aria-expanded={showExtraInfo}
                    onClick={(e) => {
                      if (stopPropagation) e.stopPropagation();
                      setShowExtraInfo((prev) => !prev);
                    }}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold border transition-colors cursor-pointer shrink-0 ${
                      showExtraInfo
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-white/90 text-amber-800 border-amber-300/90 hover:bg-amber-100"
                    }`}
                  >
                    <FiInfo size={10} className="shrink-0" />
                    <span>{l.extraInfoBtn}</span>
                  </button>
                </div>

                <span className="font-extrabold text-amber-950 bg-amber-100/90 border border-amber-200 px-1.5 py-0.5 rounded-md shrink-0">
                  {extraUsed}
                  {extraSlots !== null ? ` / ${extraSlots}` : ` (${l.open})`}
                </span>
              </div>

              {showExtraInfo && (
                <div className="rounded-md bg-white/95 border border-amber-200/80 px-2.5 py-2 space-y-1 text-[10px] text-amber-950/90 leading-relaxed">
                  <p>
                    {rules.extra_mode === "after_all_classes"
                      ? l.ruleAfterAllClasses
                      : rules.extra_mode === "always_open"
                        ? l.ruleAlwaysOpen
                        : l.ruleAfterOwnClass}
                  </p>
                  <p>
                    {effectiveMaxExtra !== null
                      ? l.ruleLimitPerBatch(effectiveMaxExtra)
                      : l.ruleLimitFree}
                  </p>
                  <p>
                    {extraTeamMode === "per_jurusan"
                      ? l.ruleTeamPerJurusan
                      : extraTeamMode === "mixed_only"
                        ? l.ruleTeamMixedOnly
                        : l.ruleTeamAny}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {extraEntries.length > 0 ? (
                  <>
                    <span className="text-[10px] font-semibold text-amber-900/75">
                      {l.filledBy}:
                    </span>
                    {extraEntries.map((entry) => {
                      const isMixedEntry =
                        entry.jurusan.toLowerCase() ===
                        MIXED_JURUSAN_VALUE.toLowerCase();
                      const jurusanLabel = isMixedEntry
                        ? l.mixedTag
                        : entry.jurusan;
                      return (
                        <span
                          key={`${entry.angkatan}||${entry.jurusan}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-bold max-w-full ${
                            isMixedEntry
                              ? "bg-indigo-50 border-indigo-200/90 text-indigo-950"
                              : "bg-white border-amber-200/90 text-amber-950"
                          }`}
                        >
                          <FiUsers
                            size={10}
                            className={`shrink-0 ${
                              isMixedEntry ? "text-indigo-600" : "text-amber-600"
                            }`}
                          />
                          <span className="truncate">
                            {entry.angkatan}
                            {jurusanLabel ? ` · ${jurusanLabel}` : ""}
                          </span>
                          {entry.count > 1 && (
                            <span
                              className={`px-1 rounded text-[9px] font-extrabold shrink-0 ${
                                isMixedEntry
                                  ? "bg-indigo-100 text-indigo-900"
                                  : "bg-amber-100 text-amber-900"
                              }`}
                            >
                              ×{entry.count}
                            </span>
                          )}
                        </span>
                      );
                    })}
                    {extraRemaining !== null && extraRemaining > 0 && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-dashed border-amber-300 text-amber-800 font-semibold">
                        {l.remainingSlot(extraRemaining)}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-[10px] text-amber-900/75 italic">
                    {l.noExtraYet}
                    {extraRemaining !== null && extraRemaining > 0
                      ? ` • ${l.remainingSlot(extraRemaining)}`
                      : ""}
                  </span>
                )}
              </div>

              {released && (
                <p className="text-[10px] text-emerald-800 font-semibold bg-emerald-50 border border-emerald-200/80 rounded-md px-2 py-1">
                  {l.releasedHint}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
