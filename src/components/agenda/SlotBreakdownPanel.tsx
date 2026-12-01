"use client";

import React, { useState } from "react";
import { FiCheck, FiChevronDown, FiChevronUp, FiLayers } from "react-icons/fi";
import type { SlotQuotaRules } from "@/types/agenda";
import {
  computeSlotCapacity,
  getWajibBucketKey,
  isSlotReleased,
  isSlotRulesActive,
} from "@/lib/slot-quota";

const LABELS: Record<
  string,
  {
    wajib: string;
    extra: string;
    released: string;
    details: string;
    hide: string;
    extraSlotTitle: string;
    releasedHint: string;
    open: string;
  }
> = {
  id: {
    wajib: "Wajib",
    extra: "Tambahan",
    released: "Dilepas",
    details: "Rincian Slot",
    hide: "Tutup",
    extraSlotTitle: "Slot Tambahan (Rebutan)",
    releasedHint: "Jatah wajib kosong sudah dilepas ke slot umum.",
    open: "Terbuka",
  },
  en: {
    wajib: "Mandatory",
    extra: "Extra",
    released: "Open",
    details: "Slot Details",
    hide: "Hide",
    extraSlotTitle: "Extra Slots",
    releasedHint: "Unused mandatory slots are now open to everyone.",
    open: "Open",
  },
  ar: {
    wajib: "إلزامي",
    extra: "إضافي",
    released: "مفتوح",
    details: "تفاصيل المقاعد",
    hide: "إخفاء",
    extraSlotTitle: "المقاعد الإضافية",
    releasedHint: "المقاعد الإلزامية غير المستخدمة مفتوحة للجميع الآن.",
    open: "متاح",
  },
  fr: {
    wajib: "Obligatoire",
    extra: "Suppl.",
    released: "Ouvert",
    details: "Détails",
    hide: "Masquer",
    extraSlotTitle: "Places supplémentaires",
    releasedHint: "Les places obligatoires libres sont ouvertes à tous.",
    open: "Ouvert",
  },
  ja: {
    wajib: "必須",
    extra: "追加",
    released: "開放中",
    details: "枠の内訳",
    hide: "閉じる",
    extraSlotTitle: "追加枠",
    releasedHint: "空き必須枠は一般枠として開放されています。",
    open: "空き",
  },
};

export default function SlotBreakdownPanel({
  rules,
  quota,
  counts = {},
  locale = "id",
  compact = false,
  stopPropagation = false,
}: {
  rules?: SlotQuotaRules | null;
  quota?: number | null;
  counts?: Record<string, number>;
  locale?: string;
  compact?: boolean;
  stopPropagation?: boolean;
}) {
  const [open, setOpen] = useState(false);

  if (!isSlotRulesActive(rules)) return null;

  const baseLoc = (locale || "id").toLowerCase().split("-")[0];
  const l = LABELS[baseLoc] || LABELS.id;
  const { wajibTotal, extraSlots } = computeSlotCapacity(rules, quota);
  const released = isSlotReleased(rules);

  let wajibUsed = 0;
  for (const ang of rules.angkatan_options) {
    for (const jur of rules.jurusan_options) {
      wajibUsed += Math.min(
        rules.per_class_quota,
        counts[getWajibBucketKey(ang, jur)] || 0
      );
    }
  }
  const extraUsed = Object.entries(counts)
    .filter(([k]) => k.startsWith("tambahan:"))
    .reduce((sum, [, v]) => sum + (v || 0), 0);

  const handleToggle = (e: React.MouseEvent | React.KeyboardEvent) => {
    if (stopPropagation) e.stopPropagation();
    setOpen((prev) => !prev);
  };

  return (
    <div
      className={`rounded-xl border border-indigo-200/70 bg-indigo-50/40 ${
        compact ? "p-2" : "p-2.5"
      } space-y-2 text-left`}
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-indigo-200/80 text-indigo-900">
            <FiLayers size={10} className="text-indigo-600 shrink-0" />
            {l.wajib}: {wajibUsed}/{wajibTotal}
          </span>
          {(extraSlots === null || extraSlots > 0 || extraUsed > 0) && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100/80 border border-amber-200 text-amber-900">
              {l.extra}: {extraUsed}
              {extraSlots !== null ? `/${extraSlots}` : ""}
            </span>
          )}
          {released && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
              {l.released}
            </span>
          )}
        </div>

        <span
          role="button"
          tabIndex={0}
          onClick={handleToggle}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleToggle(e);
            }
          }}
          className="inline-flex items-center gap-1 text-[10px] font-extrabold text-primary hover:underline cursor-pointer select-none whitespace-nowrap"
        >
          <span>{open ? l.hide : l.details}</span>
          {open ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
        </span>
      </div>

      {open && (
        <div className="pt-2 border-t border-indigo-200/60 space-y-2">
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
            <div className="bg-amber-50/80 border border-amber-200/80 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1 text-[10px]">
              <span className="font-bold text-amber-950">{l.extraSlotTitle}</span>
              <span className="font-extrabold text-amber-900">
                {extraUsed}
                {extraSlots !== null ? ` / ${extraSlots}` : ` (${l.open})`}
              </span>
              {released && (
                <p className="w-full text-[10px] text-emerald-800 font-medium mt-0.5">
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
