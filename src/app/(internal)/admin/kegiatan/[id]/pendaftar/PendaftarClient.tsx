"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FiAlertTriangle,
  FiArrowDown,
  FiArrowLeft,
  FiArrowUp,
  FiAward,
  FiCheckCircle,
  FiClock,
  FiEdit2,
  FiExternalLink,
  FiEye,
  FiImage,
  FiLock,
  FiMail,
  FiMessageSquare,
  FiPlus,
  FiPrinter,
  FiSave,
  FiSearch,
  FiTrash2,
  FiUsers,
  FiX,
  FiXCircle,
  FiZoomIn,
} from "react-icons/fi";
import {
  AgendaItem,
  AgendaKegiatan,
  ApplicationStatus,
  DynamicFormField,
  VolunteerApplication,
} from "@/types/agenda";
import {
  deleteVolunteerApplication,
  getRegistrationSignedUrls,
  releaseItemSlotRules,
  updateVolunteerApplicationResponses,
  updateVolunteerApplicationStatus,
} from "../../actions";
import ExportPendaftarButton from "./ExportPendaftarButton";
import SlotBreakdownPanel from "@/components/agenda/SlotBreakdownPanel";
import { useToast } from "@/components/ui/Toast";
import {
  createEmptyRepeaterRow,
  formatRepeaterValueText,
  getRegistrationImagePreviewUrl,
  getRepeaterSubFields,
  getSafeHttpsUrl,
  isRegistrationPrivatePath,
  isRepeaterRowEmpty,
  parseRepeaterValue,
} from "@/lib/registration-utils";
import {
  describeSlotBucket,
  detectSlotMemberMismatch,
  isSlotReleased,
  isSlotRuleFieldId,
  isSlotRulesActive,
} from "@/lib/slot-quota";
import { hasAnyImageField } from "@/lib/registration-validation";

interface DisplayFormField extends DynamicFormField {
  itemId?: string;
  itemTag?: string;
}

function buildDisplayFields(
  commonFields: DynamicFormField[],
  items: AgendaItem[],
  filterItemId: string
): DisplayFormField[] {
  const answerableCommon = commonFields.filter((f) => f.type !== "info_image");
  const result: DisplayFormField[] = [...answerableCommon];
  const seenIds = new Set(answerableCommon.map((f) => f.id));
  const extraIndexById = new Map<string, number>();

  const targetItems =
    filterItemId === "all"
      ? items
      : items.filter((it) => it.id === filterItemId);

  for (const item of targetItems) {
    for (const extra of item.extra_fields || []) {
      if (extra.type === "info_image") continue;
      if (!seenIds.has(extra.id)) {
        seenIds.add(extra.id);
        const isSharedSlotField =
          filterItemId === "all" && isSlotRuleFieldId(extra.id);
        extraIndexById.set(extra.id, result.length);
        result.push({
          ...extra,
          itemId: isSharedSlotField ? undefined : item.id,
          itemTag:
            filterItemId === "all" && !isSharedSlotField
              ? item.name
              : undefined,
        });
      } else if (extraIndexById.has(extra.id)) {
        // Field dipakai di lebih dari 1 cabang -> jadikan kolom bersama (tanpa tag 1 cabang saja)
        const existingIdx = extraIndexById.get(extra.id)!;
        if (result[existingIdx]?.itemId !== item.id) {
          result[existingIdx] = {
            ...result[existingIdx],
            itemId: undefined,
            itemTag: undefined,
          };
        }
      }
    }
  }

  return result;
}

const HIDDEN_TABLE_FIELD_LABEL_REGEX =
  /alasan|pengalaman|telp|telepon|whatsapp|\bwa\b|no\.?\s*hp|nomor\s*hp|motivasi|deskripsi|portofolio|berkas|dokumen|\bcv\b|tautan|link/i;

function isCompactTableField(field: DisplayFormField): boolean {
  if (
    field.type === "textarea" ||
    field.type === "repeater" ||
    field.type === "tel" ||
    field.type === "file" ||
    field.type === "image" ||
    field.type === "email"
  ) {
    return false;
  }
  if (HIDDEN_TABLE_FIELD_LABEL_REGEX.test(field.label || "")) {
    return false;
  }
  return true;
}

const formatDateWithTime = (dateStr: string) => {
  const date = new Date(dateStr);
  const months = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];
  const day = date.getDate();
  const month = months[date.getMonth()];
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hours}:${minutes}`;
};

function ThumbnailCell({
  url,
  signedUrl,
  label,
  onZoom,
}: {
  url: unknown;
  signedUrl?: string;
  label: string;
  onZoom: (src: string, href: string, title: string) => void;
}) {
  const [imgErr, setImgErr] = useState(false);
  const isPrivatePath = isRegistrationPrivatePath(url);
  const safeLink = isPrivatePath ? null : getSafeHttpsUrl(url);
  const previewUrl = isPrivatePath ? signedUrl || null : getRegistrationImagePreviewUrl(url);

  if (isPrivatePath) {
    if (previewUrl && !imgErr) {
      return (
        <button
          type="button"
          onClick={() => onZoom(previewUrl, previewUrl, label)}
          className="group relative w-14 h-14 rounded-xl overflow-hidden border border-outline-variant/40 bg-surface-variant/30 shadow-2xs hover:ring-2 hover:ring-primary transition-all cursor-zoom-in block"
          title="Klik untuk perbesar foto"
        >
          <img
            src={previewUrl}
            alt={label}
            className="w-full h-full object-cover"
            onError={() => setImgErr(true)}
          />
          <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
            <FiZoomIn size={16} />
          </span>
        </button>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-on-surface-variant text-xs italic">
        <FiImage size={13} /> {imgErr ? "Gagal memuat" : "Memuat foto..."}
      </span>
    );
  }

  if (!safeLink) {
    return url ? (
      <span className="text-red-500/80 text-xs italic" title="Nilai bukan tautan https yang valid">
        Tautan tidak valid
      </span>
    ) : (
      <span className="text-on-surface-variant/50 italic text-xs">Kosong</span>
    );
  }

  if (previewUrl && !imgErr) {
    return (
      <button
        type="button"
        onClick={() => onZoom(previewUrl, safeLink.href, label)}
        className="group relative w-14 h-14 rounded-xl overflow-hidden border border-outline-variant/40 bg-surface-variant/30 shadow-2xs hover:ring-2 hover:ring-primary transition-all cursor-zoom-in block"
        title="Klik untuk perbesar foto"
      >
        <img
          src={previewUrl}
          alt={label}
          className="w-full h-full object-cover"
          onError={() => setImgErr(true)}
        />
        <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
          <FiZoomIn size={16} />
        </span>
      </button>
    );
  }

  return (
    <a
      href={safeLink.href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-primary bg-primary/10 px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-primary/20 transition-colors"
      title={safeLink.href}
    >
      <span className="truncate max-w-[130px]">{safeLink.hostname}</span>
      <FiExternalLink size={12} className="shrink-0" />
    </a>
  );
}

function PrintPhotoCell({
  url,
  signedUrl,
  label,
}: {
  url: unknown;
  signedUrl?: string;
  label: string;
}) {
  const isPrivatePath = isRegistrationPrivatePath(url);
  const safeLink = isPrivatePath ? null : getSafeHttpsUrl(url);
  const previewUrl = isPrivatePath ? signedUrl || null : getRegistrationImagePreviewUrl(url);

  if (isPrivatePath) {
    return previewUrl ? (
      <div className="flex flex-col items-start gap-1">
        <a
          href={previewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block"
          title="Buka foto (tautan sementara 5 menit)"
        >
          <img
            src={previewUrl}
            alt={label}
            className="w-20 h-20 object-cover rounded border border-slate-300 bg-slate-50"
          />
        </a>
      </div>
    ) : (
      <span className="text-slate-400 italic text-[10px]">Foto privat</span>
    );
  }

  if (!safeLink) {
    return <span className="text-slate-400 italic text-[10px]">-</span>;
  }

  if (previewUrl) {
    return (
      <div className="flex flex-col items-start gap-1">
        <img
          src={previewUrl}
          alt={label}
          className="w-20 h-20 object-cover rounded border border-slate-300 bg-slate-50"
        />
      </div>
    );
  }

  return (
    <span className="text-[10px] text-blue-700 break-all">{safeLink.href}</span>
  );
}

function resolveReportLayout(
  fields: DisplayFormField[],
  includePhotos: boolean,
  layoutMode: "auto" | "card" | "table"
): "card" | "table" {
  if (layoutMode !== "auto") return layoutMode;
  const hasLongOrImageFields = fields.some(
    (f) =>
      f.type === "textarea" ||
      f.type === "image" ||
      f.type === "file" ||
      HIDDEN_TABLE_FIELD_LABEL_REGEX.test(f.label || "")
  );
  return fields.length > 5 || hasLongOrImageFields || includePhotos ? "card" : "table";
}

function PrintableReportDocument({
  agendaTitle,
  itemLabel,
  hasItems,
  itemStats,
  fields,
  applications,
  onlyAccepted,
  includePhotos,
  layoutMode = "auto",
  signedUrls = {},
}: {
  agendaTitle: string;
  itemLabel: string;
  hasItems: boolean;
  itemStats: Array<AgendaItem & { filled_count: number; remaining: number | null }>;
  fields: DisplayFormField[];
  applications: VolunteerApplication[];
  onlyAccepted: boolean;
  includePhotos: boolean;
  layoutMode?: "auto" | "card" | "table";
  signedUrls?: Record<string, string>;
}) {
  const resolvedLayout = resolveReportLayout(fields, includePhotos, layoutMode);
  const acceptedCount = applications.filter(
    (a) => a.status !== "pending" && a.status !== "rejected"
  ).length;
  const pendingCount = applications.filter((a) => a.status === "pending").length;
  const rejectedCount = applications.filter((a) => a.status === "rejected").length;
  const knownFieldIds = new Set(fields.map((f) => f.id));
  const legacyKeys: string[] = [];
  const seenLegacy = new Set<string>();
  for (const app of applications) {
    for (const [k, v] of Object.entries(app.responses || {})) {
      if (!knownFieldIds.has(k) && !seenLegacy.has(k) && String(v ?? "").trim()) {
        seenLegacy.add(k);
        legacyKeys.push(k);
      }
    }
  }

  return (
    <div
      className="bg-white text-slate-900 space-y-5"
      style={{ WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" }}
    >
      {/* Official Colored Header Banner */}
      <div className="rounded-2xl overflow-hidden border border-slate-200 shadow-2xs break-inside-avoid">
        <div className="bg-[#1B4086] text-white px-5 py-4 border-b-4 border-amber-400 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-300">
              BEM STMIK TAZKIA — LAPORAN DATA PENDAFTAR
            </p>
            <h3 className="text-lg sm:text-xl font-extrabold text-white mt-1 leading-snug">
              {agendaTitle}
            </h3>
          </div>
          <div className="text-right shrink-0 bg-white/10 border border-white/20 rounded-xl px-3 py-1.5">
            <p className="text-[9px] uppercase tracking-wider text-blue-100 font-semibold">
              Tanggal Cetak
            </p>
            <p className="text-[11px] font-bold text-white">
              {new Date().toLocaleDateString("id-ID", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
        </div>
        <div className="bg-[#EFF6FF] px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#1B4086] text-white font-bold">
              Total: {applications.length}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">
              Diterima: {acceptedCount}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold">
              Menunggu: {pendingCount}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-bold">
              Ditolak: {rejectedCount}
            </span>
          </div>
          {onlyAccepted && (
            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
              Filter: Hanya Diterima
            </span>
          )}
        </div>
      </div>

      {itemStats.length > 0 && (
        <div className="break-inside-avoid">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1B4086] mb-2 flex items-center gap-1.5">
            <span className="w-1.5 h-4 rounded-full bg-amber-400 inline-block" />
            Ringkasan Kuota per {itemLabel}
          </h4>
          <div className="rounded-xl overflow-hidden border border-slate-300">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#1B4086] text-white">
                  <th className="border-b-2 border-amber-400 px-3 py-2 text-left font-bold">
                    {itemLabel}
                  </th>
                  <th className="border-b-2 border-amber-400 px-3 py-2 text-center font-bold">
                    Dibutuhkan
                  </th>
                  <th className="border-b-2 border-amber-400 px-3 py-2 text-center font-bold">
                    Terisi
                  </th>
                  <th className="border-b-2 border-amber-400 px-3 py-2 text-center font-bold">
                    Sisa
                  </th>
                </tr>
              </thead>
              <tbody>
                {itemStats.map((it, i) => (
                  <tr
                    key={it.id}
                    className={`break-inside-avoid ${i % 2 === 1 ? "bg-blue-50/50" : "bg-white"}`}
                  >
                    <td className="border-t border-slate-200 px-3 py-2 font-bold text-slate-900">
                      {it.name}
                    </td>
                    <td className="border-t border-slate-200 px-3 py-2 text-center text-slate-700">
                      {it.quota ?? "Tanpa batas"}
                    </td>
                    <td className="border-t border-slate-200 px-3 py-2 text-center font-extrabold text-[#1B4086]">
                      {it.filled_count}
                    </td>
                    <td className="border-t border-slate-200 px-3 py-2 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          it.remaining === 0
                            ? "bg-rose-100 text-rose-700"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {it.remaining ?? "∞"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {applications.length === 0 ? (
        <div className="border border-slate-300 rounded-xl p-6 text-center text-xs text-slate-500">
          Tidak ada data pendaftar pada filter laporan ini.
        </div>
      ) : resolvedLayout === "card" ? (
        <div className="space-y-3.5">
          {applications.map((app, idx) => {
            const title = getApplicantDisplayLabel(app, `Pendaftar #${idx + 1}`);
            const statusText =
              app.status === "rejected"
                ? "Ditolak"
                : app.status === "pending"
                  ? "Menunggu"
                  : "Diterima";
            const statusBadgeClass =
              app.status === "rejected"
                ? "bg-rose-100 text-rose-800 border-rose-300"
                : app.status === "pending"
                  ? "bg-amber-100 text-amber-900 border-amber-300"
                  : "bg-emerald-100 text-emerald-800 border-emerald-300";

            const applicableFields = fields.filter(
              (field) => !(field.itemId && app.item_id !== field.itemId && !app.responses?.[field.id])
            );
            const photoFields = includePhotos
              ? applicableFields.filter(
                  (f) =>
                    f.type === "image" ||
                    isRegistrationPrivatePath(app.responses?.[f.id]) ||
                    Boolean(getRegistrationImagePreviewUrl(app.responses?.[f.id]))
                )
              : [];
            const nonPhotoFields = applicableFields.filter((f) => !photoFields.includes(f));
            const shortFields = nonPhotoFields.filter((f) => {
              const ans = String(app.responses?.[f.id] || "");
              return (
                f.type !== "textarea" &&
                f.type !== "repeater" &&
                f.type !== "file" &&
                ans.length <= 80
              );
            });
            const longFields = nonPhotoFields.filter((f) => !shortFields.includes(f));
            const appLegacyEntries = legacyKeys
              .map((lk) => [lk, app.responses?.[lk]] as const)
              .filter(([, v]) => String(v ?? "").trim().length > 0);

            return (
              <div
                key={app.id}
                className="border border-slate-300 border-l-4 border-l-[#1B4086] rounded-xl overflow-hidden bg-white break-inside-avoid page-break-inside-avoid shadow-2xs"
              >
                <div className="bg-[#F8FAFC] px-3.5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-[#1B4086] text-white text-[10px] font-extrabold">
                      #{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-extrabold text-sm text-slate-900 leading-tight">{title}</p>
                      <p className="text-[10px] text-slate-500">
                        Submit: {formatDateWithTime(app.created_at)}
                        {app.applicant_email ? ` • ${app.applicant_email}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {hasItems && (
                      <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-[#1B4086] border border-blue-200 text-[10px] font-bold">
                        {app.item_name || "-"}
                      </span>
                    )}
                    <span className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${statusBadgeClass}`}>
                      {statusText}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 space-y-2.5">
                  {shortFields.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
                      {shortFields.map((field) => (
                        <div key={field.id} className="min-w-0 bg-slate-50/70 rounded-lg px-2.5 py-1.5 border border-slate-200/70">
                          <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                            {field.label}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-900 break-words mt-0.5">
                            {app.responses?.[field.id] || "-"}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {longFields.length > 0 && (
                    <div className="space-y-2">
                      {longFields.map((field) => {
                        const val = app.responses?.[field.id];
                        if (field.type === "repeater") {
                          const subFields = getRepeaterSubFields(field);
                          const parsed = parseRepeaterValue(val);
                          const nonEmpty = parsed ? parsed.filter((r) => !isRepeaterRowEmpty(r)) : [];
                          if (nonEmpty.length > 0) {
                            return (
                              <div key={field.id} className="rounded-lg overflow-hidden border border-emerald-300/80">
                                <div className="bg-emerald-700 text-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider">
                                  {field.label} ({nonEmpty.length})
                                </div>
                                <table className="w-full text-[10px] border-collapse">
                                  <thead>
                                    <tr className="bg-emerald-50 text-emerald-900">
                                      <th className="border-b border-emerald-200 px-2 py-1 text-left w-7 font-bold">#</th>
                                      {subFields.map((sf) => (
                                        <th key={sf.key} className="border-b border-emerald-200 px-2 py-1 text-left font-bold">
                                          {sf.label}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {nonEmpty.map((row, rIdx) => (
                                      <tr key={rIdx} className={rIdx % 2 === 1 ? "bg-emerald-50/40" : "bg-white"}>
                                        <td className="border-t border-slate-200 px-2 py-1 font-bold text-emerald-800">
                                          {rIdx + 1}
                                        </td>
                                        {subFields.map((sf) => (
                                          <td key={sf.key} className="border-t border-slate-200 px-2 py-1 text-slate-800 break-words">
                                            {row[sf.key]?.trim() || "-"}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          }
                        }

                        const safeUrl = getSafeHttpsUrl(val);
                        const displayVal =
                          field.type === "repeater"
                            ? formatRepeaterValueText(val, getRepeaterSubFields(field))
                            : safeUrl
                              ? safeUrl.href
                              : val;
                        return (
                          <div
                            key={field.id}
                            className="bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1.5"
                          >
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                              {field.label}
                            </p>
                            <p className="text-[11px] text-slate-800 whitespace-pre-wrap break-words leading-snug mt-0.5">
                              {displayVal || "-"}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {appLegacyEntries.length > 0 && (
                    <div className="space-y-1.5">
                      {appLegacyEntries.map(([lk, lv], lIdx) => (
                        <div
                          key={lk}
                          className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5"
                        >
                          <p className="text-[9px] font-bold uppercase tracking-wider text-amber-800">
                            Data Form Sebelumnya{appLegacyEntries.length > 1 ? ` #${lIdx + 1}` : ""}
                          </p>
                          <p className="text-[11px] text-slate-800 whitespace-pre-wrap break-words leading-snug mt-0.5">
                            {formatRepeaterValueText(lv) || String(lv)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {photoFields.length > 0 && (
                    <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-200/70">
                      {photoFields.map((field) => {
                        const val = app.responses?.[field.id];
                        return (
                          <div key={field.id} className="space-y-1">
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                              {field.label}
                            </p>
                            <PrintPhotoCell
                              url={val}
                              signedUrl={typeof val === "string" ? signedUrls[val] : undefined}
                              label={field.label}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto print:overflow-visible rounded-xl border border-slate-300">
          <table className="w-full text-[10px] leading-snug border-collapse">
            <thead>
              <tr className="bg-[#1B4086] text-white">
                <th className="border-b-2 border-amber-400 p-2 text-center w-8 font-bold">No</th>
                <th className="border-b-2 border-amber-400 p-2 text-left font-bold">Waktu</th>
                {hasItems && <th className="border-b-2 border-amber-400 p-2 text-left font-bold">{itemLabel}</th>}
                <th className="border-b-2 border-amber-400 p-2 text-center font-bold">Status</th>
                {fields.map((f) => (
                  <th key={f.id} className="border-b-2 border-amber-400 p-2 text-left font-bold">
                    <div>{f.label}</div>
                    {f.itemTag && (
                      <div className="text-[8px] font-semibold text-amber-300 mt-0.5">
                        [{f.itemTag}]
                      </div>
                    )}
                  </th>
                ))}
                {legacyKeys.map((lk, lIdx) => (
                  <th key={lk} className="border-b-2 border-amber-400 p-2 text-left font-bold bg-amber-800">
                    Data Form Lama{legacyKeys.length > 1 ? ` #${lIdx + 1}` : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {applications.map((app, idx) => {
                const statusBadge =
                  app.status === "rejected"
                    ? "bg-rose-100 text-rose-800"
                    : app.status === "pending"
                      ? "bg-amber-100 text-amber-900"
                      : "bg-emerald-100 text-emerald-800";
                return (
                  <tr
                    key={app.id}
                    className={`break-inside-avoid ${idx % 2 === 1 ? "bg-blue-50/40" : "bg-white"}`}
                  >
                    <td className="border-t border-slate-200 p-2 align-top text-center font-bold text-[#1B4086]">
                      {idx + 1}
                    </td>
                    <td className="border-t border-slate-200 p-2 align-top whitespace-nowrap text-slate-700">
                      {formatDateWithTime(app.created_at)}
                    </td>
                    {hasItems && (
                      <td className="border-t border-slate-200 p-2 align-top font-bold text-slate-900">
                        {app.item_name || "-"}
                      </td>
                    )}
                    <td className="border-t border-slate-200 p-2 align-top text-center whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[9px] font-bold ${statusBadge}`}>
                        {app.status === "rejected"
                          ? "Ditolak"
                          : app.status === "pending"
                            ? "Menunggu"
                            : "Diterima"}
                      </span>
                    </td>
                    {fields.map((field) => {
                      const answer = app.responses?.[field.id];
                      const notApplicable =
                        !answer && Boolean(field.itemId) && app.item_id !== field.itemId;
                      const isImg =
                        includePhotos &&
                        !notApplicable &&
                        (field.type === "image" ||
                          isRegistrationPrivatePath(answer) ||
                          Boolean(getRegistrationImagePreviewUrl(answer)));
                      return (
                        <td key={field.id} className="border-t border-slate-200 p-2 align-top">
                          {notApplicable ? (
                            <span className="text-slate-300">—</span>
                          ) : isImg ? (
                            <PrintPhotoCell
                              url={answer}
                              signedUrl={typeof answer === "string" ? signedUrls[answer] : undefined}
                              label={field.label}
                            />
                          ) : (
                            <span className="break-words whitespace-pre-wrap">
                              {field.type === "repeater"
                                ? formatRepeaterValueText(answer, getRepeaterSubFields(field)) || "-"
                                : answer || "-"}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    {legacyKeys.map((lk) => {
                      const raw = app.responses?.[lk];
                      return (
                        <td key={lk} className="border-t border-slate-200 p-2 align-top bg-amber-50/40">
                          <span className="break-words whitespace-pre-wrap">
                            {formatRepeaterValueText(raw) || (raw ? String(raw) : "-")}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function getApplicantDisplayLabel(
  app: VolunteerApplication,
  fallback = "Pendaftar"
): string {
  const firstText = Object.values(app.responses || {}).find(
    (v) =>
      typeof v === "string" &&
      v.trim().length > 0 &&
      !v.startsWith("http") &&
      !v.trim().startsWith("[") &&
      !isRegistrationPrivatePath(v)
  );
  if (typeof firstText === "string" && firstText.trim()) {
    return firstText.trim();
  }
  return app.applicant_email || fallback;
}

export default function PendaftarClient({
  agenda,
  initialApplications,
}: {
  agenda: AgendaKegiatan;
  initialApplications: VolunteerApplication[];
}) {
  const router = useRouter();
  const { success, error: showError } = useToast();

  const [applications, setApplications] =
    useState<VolunteerApplication[]>(initialApplications);

  useEffect(() => {
    setApplications(initialApplications);
  }, [initialApplications]);
  const [selectedItemId, setSelectedItemId] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "accepted" | "rejected"
  >("all");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteApp, setConfirmDeleteApp] =
    useState<VolunteerApplication | null>(null);
  const [confirmStatusAction, setConfirmStatusAction] = useState<{
    app: VolunteerApplication;
    nextStatus: ApplicationStatus;
    applicantLabel: string;
  } | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [detailApp, setDetailApp] = useState<VolunteerApplication | null>(null);
  const [editModalApp, setEditModalApp] = useState<VolunteerApplication | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<{
    src: string;
    href: string;
    title: string;
  } | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportOnlyAccepted, setReportOnlyAccepted] = useState(true);
  const [reportItemId, setReportItemId] = useState<string>("all");
  const [reportIncludePhotos, setReportIncludePhotos] = useState(true);
  const [reportLayout, setReportLayout] = useState<"auto" | "card" | "table">("auto");
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    const privatePaths = Array.from(
      new Set(
        applications.flatMap((app) =>
          Object.values(app.responses || {}).filter((val): val is string =>
            isRegistrationPrivatePath(val)
          )
        )
      )
    );
    if (privatePaths.length === 0) {
      setSignedUrls({});
      return;
    }

    let cancelled = false;
    const fetchSigned = async () => {
      try {
        const urls = await getRegistrationSignedUrls(privatePaths);
        if (!cancelled) {
          setSignedUrls(urls);
        }
      } catch (err) {
        console.warn("[PendaftarClient] Gagal mengambil signed URL:", err);
      }
    };

    void fetchSigned();
    const timer = setInterval(fetchSigned, 240_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [applications]);

  const fields: DynamicFormField[] = useMemo(
    () => agenda.form_schema || [],
    [agenda.form_schema]
  );
  const items: AgendaItem[] = useMemo(
    () => agenda.items || [],
    [agenda.items]
  );
  const hasItems = items.length > 0 || applications.some((a) => Boolean(a.item_name));
  const itemLabel = agenda.type === "volunteer" ? "Posisi" : "Cabang Lomba";
  const hasImageFields = hasAnyImageField(fields, items);

  const displayFields = useMemo(
    () => buildDisplayFields(fields, items, selectedItemId),
    [fields, items, selectedItemId]
  );

  // Kolom ringkas untuk tabel utama (kolom panjang seperti alasan, telp, pengalaman tampil di modal Detail)
  const tableFields = useMemo(() => {
    const compact = displayFields.filter(isCompactTableField);
    return compact.length > 0 ? compact.slice(0, 4) : displayFields.slice(0, 3);
  }, [displayFields]);

  const hiddenTableFieldCount = Math.max(0, displayFields.length - tableFields.length);

  const reportFields = useMemo(
    () => buildDisplayFields(fields, items, reportItemId),
    [fields, items, reportItemId]
  );

  // Compute live item statistics directly from applications state
  const itemStats = useMemo(() => {
    return items.map((item) => {
      const matching = applications.filter((a) => a.item_id === item.id);
      const filled = matching.filter((a) => a.status !== "rejected").length;
      const rejected = matching.filter((a) => a.status === "rejected").length;
      const remaining =
        typeof item.quota === "number" ? Math.max(0, item.quota - filled) : null;
      const isFull = typeof item.quota === "number" && filled >= item.quota;
      return {
        ...item,
        filled_count: filled,
        rejected_count: rejected,
        remaining,
        isFull,
      };
    });
  }, [items, applications]);

  const totalAccepted = useMemo(
    () =>
      applications.filter(
        (a) => a.status !== "rejected" && a.status !== "pending"
      ).length,
    [applications]
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("admin_volunteer_last_viewed", new Date().toISOString());
      window.dispatchEvent(new Event("volunteer_status_updated"));
    }
  }, [agenda.id]);
  const totalPending = useMemo(
    () => applications.filter((a) => a.status === "pending").length,
    [applications]
  );
  const totalActiveSlots = totalAccepted + totalPending;
  const totalRejected = useMemo(
    () => applications.filter((a) => a.status === "rejected").length,
    [applications]
  );

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications
      .filter((app) => {
        if (selectedItemId !== "all") {
          if (selectedItemId === "none") {
            if (app.item_id) return false;
          } else if (app.item_id !== selectedItemId) {
            return false;
          }
        }

        const appStatus =
          app.status === "rejected"
            ? "rejected"
            : app.status === "pending"
              ? "pending"
              : "accepted";
        if (statusFilter !== "all" && appStatus !== statusFilter) {
          return false;
        }

        if (q) {
          const matchItem = (app.item_name || "").toLowerCase().includes(q);
          const matchEmail = (app.applicant_email || "").toLowerCase().includes(q);
          const matchResponses = Object.values(app.responses || {}).some((val) =>
            String(val || "")
              .toLowerCase()
              .includes(q)
          );
          if (!matchItem && !matchEmail && !matchResponses) return false;
        }

        return true;
      })
      .sort((a, b) => {
        const timeA = new Date(a.created_at).getTime() || 0;
        const timeB = new Date(b.created_at).getTime() || 0;
        return sortOrder === "desc" ? timeB - timeA : timeA - timeB;
      });
  }, [applications, selectedItemId, statusFilter, searchQuery, sortOrder]);

  const reportApplications = useMemo(() => {
    return applications.filter((app) => {
      const appStatus =
        app.status === "rejected"
          ? "rejected"
          : app.status === "pending"
            ? "pending"
            : "accepted";
      if (reportOnlyAccepted && appStatus !== "accepted") return false;
      if (reportItemId !== "all" && app.item_id !== reportItemId) return false;
      return true;
    });
  }, [applications, reportOnlyAccepted, reportItemId]);

  const handleStatusChange = async (
    app: VolunteerApplication,
    nextStatus: ApplicationStatus,
    reason?: string
  ) => {
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (nextStatus === "rejected" && !cleanReason) {
      showError("Alasan penolakan wajib diisi.");
      return;
    }

    setBusyId(app.id);
    try {
      await updateVolunteerApplicationStatus(
        app.id,
        agenda.id,
        nextStatus,
        nextStatus === "rejected" ? cleanReason : undefined
      );
      const nextReason = nextStatus === "rejected" ? cleanReason : null;
      setApplications((prev) =>
        prev.map((row) =>
          row.id === app.id
            ? { ...row, status: nextStatus, rejection_reason: nextReason }
            : row
        )
      );
      setDetailApp((prev) =>
        prev && prev.id === app.id
          ? { ...prev, status: nextStatus, rejection_reason: nextReason }
          : prev
      );
      setConfirmStatusAction(null);
      setRejectionReason("");
      success(
        nextStatus === "rejected"
          ? "Pendaftar ditolak. Slot kuota otomatis terbuka kembali."
          : nextStatus === "pending"
            ? "Status dikembalikan ke Menunggu Review."
            : "Pendaftar diterima! Status tercatat sebagai Diterima."
      );
      router.refresh();
      if (typeof window !== "undefined") {
        localStorage.setItem("admin_volunteer_last_viewed", new Date().toISOString());
        window.dispatchEvent(new Event("volunteer_status_updated"));
      }
    } catch (err: any) {
      showError(err?.message || "Gagal memperbarui status pendaftar.");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteApp) return;
    const target = confirmDeleteApp;
    setBusyId(target.id);
    try {
      await deleteVolunteerApplication(target.id, agenda.id);
      setApplications((prev) => prev.filter((row) => row.id !== target.id));
      setConfirmDeleteApp(null);
      success("Data pendaftar dihapus. Slot kuota otomatis diperbarui.");
      router.refresh();
      if (typeof window !== "undefined") {
        localStorage.setItem("admin_volunteer_last_viewed", new Date().toISOString());
        window.dispatchEvent(new Event("volunteer_status_updated"));
      }
    } catch (err: any) {
      showError(err?.message || "Gagal menghapus data pendaftar.");
    } finally {
      setBusyId(null);
    }
  };

  const handlePrintReport = () => {
    window.print();
  };

  const openEditModal = (app: VolunteerApplication) => {
    const initial: Record<string, string> = {};
    for (const [k, v] of Object.entries(app.responses || {})) {
      initial[k] = typeof v === "string" ? v : String(v ?? "");
    }
    setEditDraft(initial);
    setEditModalApp(app);
  };

  const handleSaveAdminEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalApp) return;
    setIsSavingEdit(true);
    try {
      const result = await updateVolunteerApplicationResponses(
        editModalApp.id,
        agenda.id,
        editDraft
      );
      setApplications((prev) =>
        prev.map((row) =>
          row.id === editModalApp.id
            ? {
                ...row,
                responses: result.responses,
                portofolio_url: result.portofolio_url,
              }
            : row
        )
      );
      setDetailApp((prev) =>
        prev && prev.id === editModalApp.id
          ? {
              ...prev,
              responses: result.responses,
              portofolio_url: result.portofolio_url,
            }
          : prev
      );
      setEditModalApp(null);
      success("Data pendaftar berhasil diperbarui.");
      router.refresh();
    } catch (err: any) {
      showError(err?.message || "Gagal memperbarui data pendaftar.");
    } finally {
      setIsSavingEdit(false);
    }
  };

  return (
    <>
      {/* ============================================================ */}
      {/* INTERACTIVE SCREEN UI (Hidden during print)                  */}
      {/* ============================================================ */}
      <div className="space-y-6 print:hidden">
        {/* Header */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <Link
              href="/admin/kegiatan"
              className="w-10 h-10 flex items-center justify-center rounded-xl bg-surface border border-outline-variant/30 hover:bg-surface-variant/30 transition-colors shrink-0"
            >
              <FiArrowLeft />
            </Link>
            <div className="min-w-0">
              <h1 className="text-2xl md:text-3xl font-bold text-on-surface leading-tight">
                Data Pendaftar
              </h1>
              <p className="text-sm text-on-surface-variant mt-1 break-words">
                {agenda.type === "volunteer"
                  ? "Open Recruitment"
                  : agenda.type === "lomba"
                  ? "Kompetisi & Lomba"
                  : "Event"}:{" "}
                <strong className="text-on-surface">{agenda.title}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href={`/admin/kegiatan/${agenda.id}/feedback`}
              className="inline-flex items-center gap-2 whitespace-nowrap bg-amber-500 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold hover:bg-amber-600 transition-colors shadow-sm"
            >
              <FiMessageSquare size={15} /> Feedback &amp; Saran
            </Link>
            <Link
              href={`/admin/sertifikat?agendaId=${agenda.id}`}
              className="inline-flex items-center gap-2 whitespace-nowrap bg-indigo-600 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold hover:bg-indigo-700 transition-colors shadow-sm"
            >
              <FiAward size={15} /> E-Sertifikat
            </Link>
            <button
              type="button"
              onClick={() => setShowReportModal(true)}
              className="inline-flex items-center gap-2 whitespace-nowrap bg-emerald-600 text-white px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold hover:bg-emerald-700 transition-colors shadow-sm"
            >
              <FiPrinter size={15} /> Laporan PDF{hasImageFields ? " Berfoto" : ""}
            </button>
            <ExportPendaftarButton
              applications={filteredApplications}
              fields={displayFields}
              agendaTitle={agenda.title}
              hasItems={hasItems}
              itemLabel={itemLabel}
              itemStats={itemStats}
              signedUrls={signedUrls}
            />
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface rounded-2xl border border-outline-variant/30 p-4 shadow-2xs">
            <p className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
              Diterima Admin
            </p>
            <p className="text-2xl font-black text-emerald-600 mt-1">
              {totalAccepted}
              {items.length === 0 && agenda.max_participants
                ? ` / ${agenda.max_participants}`
                : " orang"}
            </p>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Slot aktif terpakai: {totalActiveSlots}
            </p>
          </div>
          <div className="bg-surface rounded-2xl border border-outline-variant/30 p-4 shadow-2xs">
            <p className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
              Menunggu Review
            </p>
            <p className="text-2xl font-black text-amber-600 mt-1">{totalPending} orang</p>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Perlu konfirmasi Terima / Tolak
            </p>
          </div>
          <div className="bg-surface rounded-2xl border border-outline-variant/30 p-4 shadow-2xs">
            <p className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
              Ditolak Admin
            </p>
            <p className="text-2xl font-black text-rose-600 mt-1">{totalRejected} orang</p>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Tidak menghitung ke kuota terisi
            </p>
          </div>
          <div className="bg-surface rounded-2xl border border-outline-variant/30 p-4 shadow-2xs">
            <p className="text-xs font-bold uppercase tracking-wider text-on-surface-variant">
              Total Data Masuk
            </p>
            <p className="text-2xl font-black text-primary mt-1">
              {applications.length} baris
            </p>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              {items.length > 0
                ? `${items.length} ${itemLabel.toLowerCase()} terdaftar`
                : "Pendaftaran tunggal"}
            </p>
          </div>
        </div>

        {/* Per-Position / Per-Competition Quota Cards */}
        {itemStats.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
                <FiUsers className="text-primary" /> Rekap Kuota per {itemLabel}
              </h2>
              {selectedItemId !== "all" && (
                <button
                  type="button"
                  onClick={() => setSelectedItemId("all")}
                  className="text-xs font-bold text-primary hover:underline"
                >
                  Tampilkan Semua {itemLabel}
                </button>
              )}
            </div>
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                itemStats.length === 4 || itemStats.length >= 7
                  ? "lg:grid-cols-4"
                  : "lg:grid-cols-3"
              } gap-3.5 items-start`}
            >
              {itemStats.map((it) => {
                const isSelected = selectedItemId === it.id;
                const pct =
                  typeof it.quota === "number" && it.quota > 0
                    ? Math.min(100, Math.round((it.filled_count / it.quota) * 100))
                    : 0;
                return (
                  <div
                    role="button"
                    tabIndex={0}
                    key={it.id}
                    onClick={() =>
                      setSelectedItemId(isSelected ? "all" : it.id)
                    }
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        setSelectedItemId(isSelected ? "all" : it.id);
                      }
                    }}
                    className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                      isSelected
                        ? "bg-primary/5 border-primary ring-2 ring-primary/20"
                        : "bg-surface border-outline-variant/30 hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <p className="font-bold text-sm text-on-surface line-clamp-1">
                        {it.name}
                      </p>
                      <span
                        className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${
                          it.isFull
                            ? "bg-rose-100 text-rose-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {it.isFull ? "Penuh" : "Terbuka"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-on-surface-variant mb-2">
                      <span>
                        Terisi:{" "}
                        <strong className="text-on-surface">{it.filled_count}</strong>
                        {typeof it.quota === "number" ? ` / ${it.quota}` : " (Tanpa batas)"}
                      </span>
                      {typeof it.remaining === "number" && (
                        <span className="font-semibold text-primary">
                          Sisa {it.remaining}
                        </span>
                      )}
                    </div>

                    {typeof it.quota === "number" && (
                      <div className="w-full h-2 rounded-full bg-surface-variant/50 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            it.isFull
                              ? "bg-rose-500"
                              : pct >= 80
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}

                    {isSlotRulesActive(it.quota_rules) && (() => {
                      const releasedNow = isSlotReleased(it.quota_rules);
                      return (
                        <div className="mt-2.5 pt-2 border-t border-outline-variant/20 space-y-2">
                          <SlotBreakdownPanel
                            rules={it.quota_rules}
                            quota={it.quota}
                            counts={it.slot_counts}
                            extraDetails={it.slot_extra_details}
                            locale="id"
                            compact
                            stopPropagation
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                releasedNow
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-indigo-100 text-indigo-800"
                              }`}
                            >
                              {releasedNow ? "Slot Wajib Dilepas" : "Jatah Kelas Aktif"}
                            </span>
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={async (e) => {
                                e.stopPropagation();
                                const nextReleased = !it.quota_rules?.released;
                                const res = await releaseItemSlotRules(
                                  agenda.id,
                                  it.id,
                                  nextReleased
                                );
                                if (res.ok) {
                                  success(
                                    nextReleased
                                      ? `Jatah wajib kosong pada "${it.name}" dilepas ke slot umum.`
                                      : `Jatah wajib kelas pada "${it.name}" kembali dikunci.`
                                  );
                                  router.refresh();
                                } else {
                                  showError(res.error);
                                }
                              }}
                              onKeyDown={async (e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  (e.currentTarget as HTMLElement).click();
                                }
                              }}
                              className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                            >
                              {it.quota_rules?.released ? "Kunci Lagi" : "Lepas Jatah Kosong"}
                            </span>
                          </div>
                        </div>
                      );
                    })()}

                    {it.rejected_count > 0 && (
                      <p className="text-[11px] text-rose-600 mt-1.5 font-medium">
                        {it.rejected_count} ditolak
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Table Container + Filters */}
        <div className="bg-surface rounded-2xl border border-outline-variant/30 overflow-hidden shadow-sm">
          <div className="p-4 sm:p-6 border-b border-outline-variant/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-surface-variant/10">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial min-w-[220px]">
                <FiSearch
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, NIM, atau jawaban..."
                  className="w-full bg-background border border-outline-variant/50 rounded-xl pl-9 pr-3 py-2 text-xs focus:border-primary outline-none"
                />
              </div>

              {items.length > 0 && (
                <select
                  value={selectedItemId}
                  onChange={(e) => setSelectedItemId(e.target.value)}
                  className="bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-xs font-semibold focus:border-primary outline-none"
                >
                  <option value="all">Semua {itemLabel}</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="flex flex-wrap items-center bg-background border border-outline-variant/50 rounded-xl p-0.5 text-xs font-bold">
                {(
                  [
                    ["all", "Semua"],
                    ["pending", "Menunggu"],
                    ["accepted", "Diterima"],
                    ["rejected", "Ditolak"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`px-3 py-1.5 rounded-lg transition-colors ${
                      statusFilter === key
                        ? "bg-primary text-white"
                        : "text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div
                className="flex items-center bg-background border border-outline-variant/50 rounded-xl p-0.5 text-xs font-bold"
                role="group"
                aria-label="Urutkan waktu pendaftaran"
              >
                {(
                  [
                    ["desc", "Terbaru"],
                    ["asc", "Terlama"],
                  ] as const
                ).map(([order, label]) => (
                  <button
                    key={order}
                    type="button"
                    onClick={() => setSortOrder(order)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg transition-colors ${
                      sortOrder === order
                        ? "bg-primary text-white"
                        : "text-on-surface-variant hover:text-on-surface"
                    }`}
                  >
                    {order === "desc" ? (
                      <FiArrowDown size={12} />
                    ) : (
                      <FiArrowUp size={12} />
                    )}
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-on-surface-variant font-medium">
              Menampilkan <strong className="text-on-surface">{filteredApplications.length}</strong>{" "}
              dari {applications.length} pendaftar
            </div>
          </div>

          {filteredApplications.length === 0 ? (
            <div className="p-12 text-center text-on-surface-variant text-sm">
              {applications.length === 0
                ? "Belum ada pendaftar untuk kegiatan ini."
                : "Tidak ada data pendaftar yang cocok dengan filter."}
            </div>
          ) : (
            <>
              {/* Mobile Responsive Card List */}
              <div className="md:hidden divide-y divide-outline-variant/20">
                {filteredApplications.map((app, rowIdx) => {
                  const isRejected = app.status === "rejected";
                  const isPending = app.status === "pending";
                  const isBusy = busyId === app.id;
                  const firstLabel = getApplicantDisplayLabel(
                    app,
                    `Pendaftar #${rowIdx + 1}`
                  );

                  return (
                    <div
                      key={app.id}
                      onClick={() => setDetailApp(app)}
                      className={`p-4 space-y-3 cursor-pointer transition-colors ${
                        isRejected
                          ? "bg-rose-50/40"
                          : isPending
                            ? "bg-amber-50/30"
                            : "bg-surface"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-on-surface-variant">
                              #{rowIdx + 1}
                            </span>
                            {hasItems && (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-primary/10 text-primary text-[11px] font-bold">
                                {app.item_name || "-"}
                              </span>
                            )}
                          </div>
                          <p className="font-extrabold text-sm text-on-surface break-words">
                            {firstLabel}
                          </p>
                          <p className="text-[11px] text-on-surface-variant">
                            {formatDateWithTime(app.created_at)}
                          </p>
                          {app.applicant_email && (
                            <p className="text-[11px] text-primary font-semibold break-all">
                              {app.applicant_email}
                            </p>
                          )}
                        </div>

                        {isRejected ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold shrink-0">
                            <FiXCircle size={12} /> Ditolak
                          </span>
                        ) : isPending ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold shrink-0">
                            <FiClock size={12} /> Menunggu
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 text-[11px] font-bold shrink-0">
                            <FiCheckCircle size={12} /> Diterima
                          </span>
                        )}
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-1.5 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setDetailApp(app)}
                          className="whitespace-nowrap inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white text-xs font-bold transition-colors"
                        >
                          <FiEye size={13} /> Detail
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditModal(app)}
                          className="whitespace-nowrap inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50"
                        >
                          <FiEdit2 size={13} /> Edit
                        </button>
                        {(isRejected || isPending) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setConfirmStatusAction({
                                app,
                                nextStatus: "accepted",
                                applicantLabel: firstLabel,
                              })
                            }
                            className="whitespace-nowrap inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50"
                          >
                            <FiCheckCircle size={13} /> Terima
                          </button>
                        )}
                        {!isRejected && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setConfirmStatusAction({
                                app,
                                nextStatus: "rejected",
                                applicantLabel: firstLabel,
                              })
                            }
                            className="whitespace-nowrap inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50"
                          >
                            <FiXCircle size={13} /> Tolak
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteApp(app)}
                          className="ml-auto p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white transition-colors disabled:opacity-50"
                          title="Hapus permanen"
                        >
                          <FiTrash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-variant/20 text-on-surface-variant text-xs uppercase tracking-wider">
                      <th className="p-3.5 sm:p-4 font-bold">No</th>
                      <th className="p-3.5 sm:p-4 font-bold">
                        <button
                          type="button"
                          onClick={() =>
                            setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))
                          }
                          className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-primary transition-colors cursor-pointer"
                          title={
                            sortOrder === "desc"
                              ? "Diurutkan: Terbaru (klik untuk Terlama)"
                              : "Diurutkan: Terlama (klik untuk Terbaru)"
                          }
                        >
                          Waktu Submit
                          {sortOrder === "desc" ? (
                            <FiArrowDown size={12} className="text-primary" />
                          ) : (
                            <FiArrowUp size={12} className="text-primary" />
                          )}
                        </button>
                      </th>
                      {hasItems && <th className="p-3.5 sm:p-4 font-bold">{itemLabel}</th>}
                      <th className="p-3.5 sm:p-4 font-bold">Status</th>
                      {tableFields.map((field) => (
                        <th key={field.id} className="p-3.5 sm:p-4 font-bold">
                          <div>{field.label}</div>
                          {field.itemTag && (
                            <div className="text-[10px] font-semibold text-primary normal-case mt-0.5">
                              [{field.itemTag}]
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="p-3.5 sm:p-4 font-bold text-right">
                        Aksi
                        {hiddenTableFieldCount > 0 && (
                          <span className="block text-[10px] font-normal normal-case text-on-surface-variant/75">
                            +{hiddenTableFieldCount} detail
                          </span>
                        )}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {filteredApplications.map((app, rowIdx) => {
                      const isRejected = app.status === "rejected";
                      const isPending = app.status === "pending";
                      const isBusy = busyId === app.id;
                      const firstLabel = getApplicantDisplayLabel(
                        app,
                        `Pendaftar #${rowIdx + 1}`
                      );

                      return (
                        <tr
                          key={app.id}
                          onClick={() => setDetailApp(app)}
                          className={`cursor-pointer transition-colors ${
                            isRejected
                              ? "bg-rose-50/40 hover:bg-rose-50/70 opacity-85"
                              : isPending
                                ? "bg-amber-50/30 hover:bg-amber-50/60"
                                : "hover:bg-surface-variant/10"
                          }`}
                        >
                          <td className="p-4 text-xs font-bold text-on-surface-variant">
                            {rowIdx + 1}
                          </td>
                          <td className="p-4 text-xs whitespace-nowrap text-on-surface-variant font-medium">
                            <div>{formatDateWithTime(app.created_at)}</div>
                            {app.applicant_email && (
                              <div className="text-[10px] text-primary font-semibold mt-0.5">
                                {app.applicant_email}
                              </div>
                            )}
                          </td>
                          {hasItems && (
                            <td className="p-4 text-xs whitespace-nowrap">
                              <span className="inline-block px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-bold">
                                {app.item_name || "-"}
                              </span>
                            </td>
                          )}
                          <td className="p-4 text-xs whitespace-nowrap">
                            {isRejected ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 font-bold">
                                <FiXCircle size={12} /> Ditolak
                              </span>
                            ) : isPending ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">
                                <FiClock size={12} /> Menunggu
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                                <FiCheckCircle size={12} /> Diterima
                              </span>
                            )}
                          </td>

                          {tableFields.map((field) => {
                            const answer = app.responses?.[field.id];
                            const notApplicable =
                              !answer && Boolean(field.itemId) && app.item_id !== field.itemId;
                            const safeLink = getSafeHttpsUrl(answer);
                            const isImageField =
                              !notApplicable &&
                              (field.type === "image" ||
                                isRegistrationPrivatePath(answer) ||
                                Boolean(getRegistrationImagePreviewUrl(answer)));

                            return (
                              <td
                                key={field.id}
                                className="p-3.5 sm:p-4 text-sm text-on-surface max-w-[220px]"
                              >
                                {notApplicable ? (
                                  <span
                                    className="text-on-surface-variant/35 text-xs"
                                    title={
                                      field.itemTag
                                        ? `Pertanyaan khusus untuk ${field.itemTag}`
                                        : "Tidak berlaku untuk pilihan ini"
                                    }
                                  >
                                    —
                                  </span>
                                ) : isImageField ? (
                                  <div onClick={(e) => e.stopPropagation()}>
                                    <ThumbnailCell
                                      url={answer}
                                      signedUrl={
                                        typeof answer === "string"
                                          ? signedUrls[answer]
                                          : undefined
                                      }
                                      label={`${field.label} - ${firstLabel}`}
                                      onZoom={(src, href, title) =>
                                        setZoomPhoto({ src, href, title })
                                      }
                                    />
                                  </div>
                                ) : field.type === "file" ? (
                                  safeLink ? (
                                    <a
                                      href={safeLink.href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-1.5 text-primary bg-primary/10 px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-primary/20 transition-colors"
                                      title={safeLink.href}
                                    >
                                      <span className="truncate max-w-[130px]">
                                        {safeLink.hostname}
                                      </span>
                                      <FiExternalLink size={12} className="shrink-0" />
                                    </a>
                                  ) : answer ? (
                                    <span
                                      className="text-red-500/80 text-xs italic"
                                      title="Nilai bukan tautan https yang valid"
                                    >
                                      Tautan tidak valid
                                    </span>
                                  ) : (
                                    <span className="text-on-surface-variant/50 italic text-xs">
                                      Kosong
                                    </span>
                                  )
                                ) : field.type === "repeater" ? (
                                  (() => {
                                    const subFields = getRepeaterSubFields(field);
                                    const formatted = formatRepeaterValueText(answer, subFields);
                                    const parsed = parseRepeaterValue(answer)?.filter(
                                      (r) => !isRepeaterRowEmpty(r)
                                    );
                                    if (!formatted) {
                                      return (
                                        <span className="text-on-surface-variant/50 italic text-xs">
                                          Kosong
                                        </span>
                                      );
                                    }
                                    return (
                                      <div className="truncate text-xs" title={formatted}>
                                        {parsed && parsed.length > 0 ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold border border-emerald-200/70">
                                            <FiUsers size={11} />
                                            {parsed.length} {field.item_label?.trim() || "Anggota"}
                                          </span>
                                        ) : (
                                          formatted
                                        )}
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <div className="truncate" title={answer}>
                                    {answer || (
                                      <span className="text-on-surface-variant/50 italic text-xs">
                                        Kosong
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          <td
                            className="p-3.5 sm:p-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailApp(app)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white text-xs font-bold transition-colors cursor-pointer"
                                title="Lihat jawaban lengkap (alasan, no. telp, pengalaman, dll)"
                              >
                                <FiEye size={13} /> Detail
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditModal(app)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                                title="Edit isian data pendaftar"
                              >
                                <FiEdit2 size={13} /> Edit
                              </button>
                              {(isRejected || isPending) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setConfirmStatusAction({
                                      app,
                                      nextStatus: "accepted",
                                      applicantLabel: firstLabel,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50"
                                  title="Terima pendaftar"
                                >
                                  <FiCheckCircle size={13} /> Terima
                                </button>
                              )}
                              {!isRejected && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setConfirmStatusAction({
                                      app,
                                      nextStatus: "rejected",
                                      applicantLabel: firstLabel,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white text-xs font-bold transition-colors disabled:opacity-50"
                                  title="Tolak pendaftar & buka kembali 1 slot"
                                >
                                  <FiXCircle size={13} /> Tolak
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteApp(app)}
                                className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white transition-colors disabled:opacity-50"
                                title="Hapus permanen"
                              >
                                <FiTrash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Detail Modal Pendaftar Lengkap */}
        {detailApp && (() => {
          const matchedItem = detailApp.item_id
            ? items.find((it) => it.id === detailApp.item_id)
            : null;
          const detailFields: DisplayFormField[] = [
            ...fields.filter((f) => f.type !== "info_image"),
            ...(matchedItem?.extra_fields || [])
              .filter((ef) => ef.type !== "info_image")
              .map((ef) => ({
                ...ef,
                itemId: matchedItem?.id,
                itemTag: matchedItem?.name,
              })),
          ];
          const isRejected = detailApp.status === "rejected";
          const isPending = detailApp.status === "pending";
          const isBusy = busyId === detailApp.id;
          const applicantTitle = getApplicantDisplayLabel(
            detailApp,
            "Detail Pendaftar"
          );

          return (
            <div
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
              onClick={() => setDetailApp(null)}
            >
              <div
                className="bg-surface rounded-2xl sm:rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-outline-variant/30 flex flex-col max-h-[92dvh]"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Modal Header */}
                <div className="p-4 sm:p-6 border-b border-outline-variant/20 bg-surface-variant/15 flex items-start justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      {detailApp.item_name && (
                        <span className="px-2.5 py-0.5 rounded-lg bg-primary/10 text-primary text-xs font-bold">
                          {detailApp.item_name}
                        </span>
                      )}
                      {isRejected ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-xs font-bold">
                          <FiXCircle size={12} /> Ditolak
                        </span>
                      ) : isPending ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-bold">
                          <FiClock size={12} /> Menunggu
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold">
                          <FiCheckCircle size={12} /> Diterima
                        </span>
                      )}
                    </div>
                    <h3 className="text-base sm:text-xl font-extrabold text-on-surface break-words">
                      {applicantTitle}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant mt-1">
                      <span>Submit: {formatDateWithTime(detailApp.created_at)}</span>
                      {detailApp.status !== "pending" && detailApp.reviewed_at && (
                        <span>
                          • Direview:{" "}
                          <strong className="text-on-surface">
                            {formatDateWithTime(detailApp.reviewed_at)}
                          </strong>
                        </span>
                      )}
                      {detailApp.applicant_email && (
                        <span className="inline-flex items-center gap-1 text-primary font-semibold break-all">
                          <FiMail size={12} className="shrink-0" /> {detailApp.applicant_email}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailApp(null)}
                    className="p-2 rounded-full hover:bg-surface-variant/50 shrink-0"
                  >
                    <FiX size={18} />
                  </button>
                </div>

                {/* Modal Body: Seluruh Isian Form */}
                <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-3.5">
                  {isRejected && detailApp.rejection_reason && (
                    <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
                      <p className="font-bold uppercase tracking-wider text-[11px] text-rose-700">
                        Alasan Penolakan
                      </p>
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {detailApp.rejection_reason}
                      </p>
                    </div>
                  )}
                  {detailApp.slot_bucket && (() => {
                    const isTambahan = detailApp.slot_bucket.startsWith("tambahan:");
                    const memberJurusanVals: string[] = [];
                    for (const f of detailFields) {
                      if (f.type !== "repeater") continue;
                      const parsed = parseRepeaterValue(detailApp.responses?.[f.id]);
                      if (!parsed) continue;
                      const subFields = getRepeaterSubFields(f);
                      const jurKeys = subFields
                        .filter((sf) => /jurusan|prodi|department|major/i.test(`${sf.key} ${sf.label}`))
                        .map((sf) => sf.key);
                      for (const row of parsed) {
                        for (const jk of jurKeys) {
                          const v = (row[jk] || "").trim();
                          if (v) memberJurusanVals.push(v);
                        }
                      }
                    }
                    const declaredMixed =
                      detailApp.responses?.["__slot_jurusan"] === "Campuran";
                    const isMismatch =
                      !declaredMixed &&
                      detectSlotMemberMismatch(
                        detailApp.slot_bucket,
                        memberJurusanVals
                      );
                    return (
                      <div className="space-y-2">
                        <div
                          className={`p-3 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                            isTambahan
                              ? "bg-amber-50 border-amber-200 text-amber-950"
                              : "bg-emerald-50 border-emerald-200 text-emerald-900"
                          }`}
                        >
                          <span className="font-bold">
                            Jatah Slot: {describeSlotBucket(detailApp.slot_bucket)}
                          </span>
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white/80">
                            {isTambahan ? "Perlu Cek Koordinasi Angkatan" : "Slot Wajib Kelas"}
                          </span>
                        </div>
                        {isMismatch && (
                          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-xs text-rose-900 font-semibold flex items-start gap-2">
                            <FiAlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600" />
                            <span>
                              Peringatan: Mayoritas jurusan pada Daftar Anggota tidak sesuai dengan{" "}
                              <strong>{describeSlotBucket(detailApp.slot_bucket)}</strong>. Silakan verifikasi sebelum menerima.
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {detailFields.map((field, idx) => {
                    const answer = detailApp.responses?.[field.id];
                    const safeLink = getSafeHttpsUrl(answer);
                    const isImageField =
                      Boolean(answer) &&
                      (field.type === "image" ||
                        isRegistrationPrivatePath(answer) ||
                        Boolean(getRegistrationImagePreviewUrl(answer)));

                    return (
                      <div
                        key={field.id}
                        className="p-3.5 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-1.5"
                      >
                        <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-2">
                          <span>
                            {idx + 1}. {field.label}
                          </span>
                          {field.itemTag && (
                            <span className="text-primary normal-case font-semibold">
                              [{field.itemTag}]
                            </span>
                          )}
                        </p>

                        {isImageField ? (
                          <ThumbnailCell
                            url={answer}
                            signedUrl={
                              typeof answer === "string"
                                ? signedUrls[answer]
                                : undefined
                            }
                            label={`${field.label} - ${applicantTitle}`}
                            onZoom={(src, href, title) =>
                              setZoomPhoto({ src, href, title })
                            }
                          />
                        ) : field.type === "file" ? (
                          safeLink ? (
                            <a
                              href={safeLink.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-primary bg-primary/10 px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-primary/20 transition-colors break-all"
                            >
                              <span>{safeLink.href}</span>
                              <FiExternalLink size={12} className="shrink-0" />
                            </a>
                          ) : (
                            <p className="text-xs text-on-surface-variant/60 italic">
                              {answer || "Kosong"}
                            </p>
                          )
                        ) : field.type === "repeater" ? (
                          (() => {
                            const subFields = getRepeaterSubFields(field);
                            const parsed = parseRepeaterValue(answer);
                            const nonEmpty = parsed
                              ? parsed.filter((r) => !isRepeaterRowEmpty(r))
                              : [];
                            if (nonEmpty.length === 0) {
                              return (
                                <p className="text-sm text-on-surface whitespace-pre-wrap break-words leading-relaxed">
                                  {answer && !parsed ? (
                                    answer
                                  ) : (
                                    <span className="text-on-surface-variant/50 italic text-xs">
                                      Kosong
                                    </span>
                                  )}
                                </p>
                              );
                            }
                            return (
                              <div className="overflow-x-auto rounded-xl border border-outline-variant/30 bg-surface">
                                <table className="w-full text-xs text-left border-collapse">
                                  <thead>
                                    <tr className="bg-surface-variant/30 border-b border-outline-variant/30 text-on-surface-variant">
                                      <th className="px-2.5 py-2 font-bold w-8">#</th>
                                      {subFields.map((sf) => (
                                        <th key={sf.key} className="px-2.5 py-2 font-bold">
                                          {sf.label}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-outline-variant/20">
                                    {nonEmpty.map((row, rowIdx) => (
                                      <tr key={rowIdx}>
                                        <td className="px-2.5 py-2 font-bold text-on-surface-variant">
                                          {rowIdx + 1}
                                        </td>
                                        {subFields.map((sf) => (
                                          <td
                                            key={sf.key}
                                            className="px-2.5 py-2 text-on-surface break-words"
                                          >
                                            {row[sf.key]?.trim() || "-"}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()
                        ) : field.type === "tel" && answer ? (
                          <a
                            href={`https://wa.me/${answer.replace(/[^\d]/g, "")}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-700 hover:underline"
                          >
                            <span>{answer}</span>
                            <FiExternalLink size={12} />
                          </a>
                        ) : (
                          <p className="text-sm text-on-surface whitespace-pre-wrap break-words leading-relaxed">
                            {answer || (
                              <span className="text-on-surface-variant/50 italic text-xs">
                                Kosong
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    );
                  })}

                  {(() => {
                    const knownDetailIds = new Set(detailFields.map((f) => f.id));
                    const legacyEntries = Object.entries(detailApp.responses || {}).filter(
                      ([k, v]) => !knownDetailIds.has(k) && String(v ?? "").trim().length > 0
                    );
                    if (legacyEntries.length === 0) return null;
                    return legacyEntries.map(([legacyKey, legacyVal], legIdx) => {
                      const formatted = formatRepeaterValueText(legacyVal);
                      return (
                        <div
                          key={legacyKey}
                          className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-1.5"
                        >
                          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-2">
                            <span>
                              Data Form Sebelumnya
                              {legacyEntries.length > 1 ? ` #${legIdx + 1}` : ""}
                            </span>
                            <span className="text-[10px] normal-case font-semibold bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full">
                              Pertanyaan Lama
                            </span>
                          </p>
                          <p className="text-sm text-on-surface whitespace-pre-wrap break-words leading-relaxed">
                            {formatted || String(legacyVal)}
                          </p>
                        </div>
                      );
                    });
                  })()}
                </div>

                {/* Modal Footer: Aksi Cepat Edit / Terima / Tolak */}
                <div className="p-4 sm:p-5 border-t border-outline-variant/20 bg-surface flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditModal(detailApp)}
                      className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-bold transition-colors disabled:opacity-50"
                    >
                      <FiEdit2 size={14} /> Edit Data
                    </button>
                    {(isRejected || isPending) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setConfirmStatusAction({
                            app: detailApp,
                            nextStatus: "accepted",
                            applicantLabel: applicantTitle,
                          })
                        }
                        className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        <FiCheckCircle size={14} /> Terima Pendaftar
                      </button>
                    )}
                    {!isRejected && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setConfirmStatusAction({
                            app: detailApp,
                            nextStatus: "rejected",
                            applicantLabel: applicantTitle,
                          })
                        }
                        className="flex-1 sm:flex-none min-w-fit whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-white hover:bg-amber-600 text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        <FiXCircle size={14} /> Tolak
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailApp(null)}
                    className="w-full sm:w-auto px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface hover:bg-surface-variant/30"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Admin Edit Data Pendaftar Modal */}
        {editModalApp && (() => {
          const matchedItem = editModalApp.item_id
            ? items.find((it) => it.id === editModalApp.item_id)
            : null;
          const editFields: DisplayFormField[] = [
            ...fields.filter((f) => f.type !== "info_image" && !isSlotRuleFieldId(f.id)),
            ...(matchedItem?.extra_fields || [])
              .filter((ef) => ef.type !== "info_image" && !isSlotRuleFieldId(ef.id))
              .map((ef) => ({
                ...ef,
                itemId: matchedItem?.id,
                itemTag: matchedItem?.name,
              })),
          ];
          const applicantTitle = getApplicantDisplayLabel(editModalApp, "Pendaftar");

          return (
            <div
              className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
              onClick={() => !isSavingEdit && setEditModalApp(null)}
            >
              <form
                onSubmit={handleSaveAdminEdit}
                onClick={(e) => e.stopPropagation()}
                className="bg-surface rounded-2xl sm:rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-outline-variant/30 flex flex-col max-h-[92dvh]"
              >
                <div className="p-4 sm:p-6 border-b border-outline-variant/20 bg-surface-variant/15 flex items-start justify-between gap-3 shrink-0">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base sm:text-lg font-extrabold text-on-surface flex items-center gap-2">
                      <FiEdit2 className="text-sky-600 shrink-0" size={18} />
                      <span>Edit Data Pendaftar</span>
                    </h3>
                    <p className="text-xs text-on-surface-variant truncate">
                      {applicantTitle}
                      {editModalApp.applicant_email ? ` • ${editModalApp.applicant_email}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    onClick={() => setEditModalApp(null)}
                    className="p-2 rounded-full hover:bg-surface-variant/50 shrink-0"
                  >
                    <FiX size={18} />
                  </button>
                </div>

                <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
                  <div className="p-3 rounded-xl bg-surface-variant/25 border border-outline-variant/30 text-xs flex flex-wrap items-center justify-between gap-2 text-on-surface-variant">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <FiLock size={13} className="shrink-0" />
                      <span>
                        {editModalApp.item_name
                          ? `${itemLabel}: ${editModalApp.item_name}`
                          : "Pilihan & jatah slot"}
                        {editModalApp.slot_bucket
                          ? ` • ${describeSlotBucket(editModalApp.slot_bucket)}`
                          : ""}
                      </span>
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-surface border border-outline-variant/30">
                      Terkunci
                    </span>
                  </div>

                  {editFields.map((field, idx) => {
                    const currentVal = editDraft[field.id] ?? "";
                    const setFieldVal = (next: string) =>
                      setEditDraft((prev) => ({ ...prev, [field.id]: next }));

                    if (field.type === "image") {
                      const isPriv = isRegistrationPrivatePath(currentVal);
                      return (
                        <div
                          key={field.id}
                          className="p-3.5 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-on-surface-variant">
                              {idx + 1}. {field.label}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-on-surface-variant">
                              <FiLock size={11} /> Foto Privat (Tidak diubah lewat edit teks)
                            </span>
                          </div>
                          {currentVal ? (
                            <ThumbnailCell
                              url={currentVal}
                              signedUrl={isPriv ? signedUrls[currentVal] : undefined}
                              label={`${field.label} - ${applicantTitle}`}
                              onZoom={(src, href, title) =>
                                setZoomPhoto({ src, href, title })
                              }
                            />
                          ) : (
                            <p className="text-xs italic text-on-surface-variant/60">Kosong</p>
                          )}
                        </div>
                      );
                    }

                    if (field.type === "repeater") {
                      const subFields = getRepeaterSubFields(field);
                      const parsed = parseRepeaterValue(currentVal) || [];
                      const itemLbl = field.item_label?.trim() || "Anggota";
                      const maxItems = Math.min(30, Math.max(1, field.max_items ?? 15));

                      const updateRows = (nextRows: Array<Record<string, string>>) => {
                        setFieldVal(nextRows.length > 0 ? JSON.stringify(nextRows) : "");
                      };

                      return (
                        <div
                          key={field.id}
                          className="p-3.5 rounded-2xl bg-surface-variant/15 border border-outline-variant/25 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-bold text-on-surface">
                              {idx + 1}. {field.label}
                              {field.required && <span className="text-red-500 ml-0.5">*</span>}
                            </label>
                            {parsed.length < maxItems && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateRows([...parsed, createEmptyRepeaterRow(subFields)])
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20"
                              >
                                <FiPlus size={12} /> Tambah {itemLbl}
                              </button>
                            )}
                          </div>

                          <div className="space-y-2">
                            {parsed.length === 0 ? (
                              <p className="text-xs italic text-on-surface-variant/60">
                                Belum ada {itemLbl.toLowerCase()}.
                              </p>
                            ) : (
                              parsed.map((row, rIdx) => (
                                <div
                                  key={rIdx}
                                  className="p-2.5 rounded-xl bg-surface border border-outline-variant/30 space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-bold text-on-surface-variant">
                                      {itemLbl} #{rIdx + 1}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateRows(parsed.filter((_, i) => i !== rIdx))
                                      }
                                      className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:bg-rose-50 px-2 py-0.5 rounded"
                                    >
                                      <FiTrash2 size={11} /> Hapus
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {subFields.map((sf) => {
                                      const sfOpts =
                                        sf.type === "select" && Array.isArray(sf.options)
                                          ? sf.options.map((o) => o.trim()).filter(Boolean)
                                          : [];
                                      const cellVal = row[sf.key] || "";
                                      const updateCell = (val: string) => {
                                        const next = parsed.map((r, i) =>
                                          i === rIdx ? { ...r, [sf.key]: val } : r
                                        );
                                        updateRows(next);
                                      };
                                      return (
                                        <div key={sf.key} className="space-y-1">
                                          <label className="text-[11px] font-semibold text-on-surface-variant block">
                                            {sf.label}
                                          </label>
                                          {sf.type === "select" && sfOpts.length > 0 ? (
                                            <select
                                              value={cellVal}
                                              onChange={(e) => updateCell(e.target.value)}
                                              className="w-full rounded-lg border border-outline-variant/50 bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                                            >
                                              <option value="">-- Pilih --</option>
                                              {sfOpts.map((opt) => (
                                                <option key={opt} value={opt}>
                                                  {opt}
                                                </option>
                                              ))}
                                            </select>
                                          ) : (
                                            <input
                                              type="text"
                                              maxLength={200}
                                              value={cellVal}
                                              onChange={(e) => updateCell(e.target.value)}
                                              className="w-full rounded-lg border border-outline-variant/50 bg-background px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                                            />
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    }

                    const selectOptions =
                      field.type === "select" && Array.isArray(field.options)
                        ? field.options.map((o) => o.trim()).filter(Boolean)
                        : [];

                    return (
                      <div key={field.id} className="space-y-1.5">
                        <label
                          htmlFor={`admin-edit-${field.id}`}
                          className="text-xs font-bold text-on-surface block"
                        >
                          {idx + 1}. {field.label}
                          {field.required && <span className="text-red-500 ml-0.5">*</span>}
                          {field.itemTag && (
                            <span className="text-primary font-semibold ml-1.5">
                              [{field.itemTag}]
                            </span>
                          )}
                        </label>
                        {field.type === "textarea" ? (
                          <textarea
                            id={`admin-edit-${field.id}`}
                            rows={3}
                            maxLength={3000}
                            required={field.required}
                            value={currentVal}
                            onChange={(e) => setFieldVal(e.target.value)}
                            className="w-full rounded-xl border border-outline-variant/50 bg-background px-3 py-2 text-sm text-on-surface focus:border-primary outline-none resize-y"
                          />
                        ) : field.type === "select" && selectOptions.length > 0 ? (
                          <select
                            id={`admin-edit-${field.id}`}
                            required={field.required}
                            value={currentVal}
                            onChange={(e) => setFieldVal(e.target.value)}
                            className="w-full rounded-xl border border-outline-variant/50 bg-background px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
                          >
                            <option value="">-- Pilih Jawaban --</option>
                            {selectOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={`admin-edit-${field.id}`}
                            type={
                              field.type === "email"
                                ? "email"
                                : field.type === "number"
                                  ? "number"
                                  : field.type === "tel"
                                    ? "tel"
                                    : field.type === "file"
                                      ? "url"
                                      : "text"
                            }
                            maxLength={field.type === "file" ? 500 : 3000}
                            required={field.required}
                            value={currentVal}
                            onChange={(e) => setFieldVal(e.target.value)}
                            className="w-full rounded-xl border border-outline-variant/50 bg-background px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="p-4 sm:p-5 border-t border-outline-variant/20 bg-surface flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isSavingEdit}
                    onClick={() => setEditModalApp(null)}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface hover:bg-surface-variant/30 disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors disabled:opacity-50"
                  >
                    <FiSave size={14} />
                    <span>{isSavingEdit ? "Menyimpan..." : "Simpan Perubahan"}</span>
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

        {/* Lightbox Zoom Foto */}
        {zoomPhoto && (
          <div
            className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setZoomPhoto(null)}
          >
            <div
              className="bg-surface rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-outline-variant/30"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 border-b border-outline-variant/20 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FiImage className="text-primary shrink-0" />
                  <h3 className="font-bold text-sm text-on-surface truncate">
                    {zoomPhoto.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={zoomPhoto.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 whitespace-nowrap shrink-0"
                  >
                    <span>Buka Asli</span>
                    <FiExternalLink size={12} className="shrink-0" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setZoomPhoto(null)}
                    className="p-1.5 rounded-full hover:bg-surface-variant/50"
                  >
                    <FiX size={18} />
                  </button>
                </div>
              </div>
              <div className="p-4 bg-black/5 flex items-center justify-center max-h-[75vh] overflow-auto">
                <img
                  src={zoomPhoto.src}
                  alt={zoomPhoto.title}
                  className="max-w-full max-h-[68vh] object-contain rounded-xl shadow"
                />
              </div>
            </div>
          </div>
        )}

        {/* Confirm Accept / Reject Status Modal */}
        {confirmStatusAction && (() => {
          const isAccept = confirmStatusAction.nextStatus === "accepted";
          const isConfirmBusy = busyId === confirmStatusAction.app.id;
          const isRejectMissingReason =
            !isAccept && rejectionReason.trim().length === 0;
          const closeModal = () => {
            if (!isConfirmBusy) {
              setConfirmStatusAction(null);
              setRejectionReason("");
            }
          };
          return (
            <div
              className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
              onClick={closeModal}
            >
              <div
                className="bg-surface rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-outline-variant/30 text-center space-y-4"
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  className={`w-14 h-14 mx-auto rounded-full flex items-center justify-center ${
                    isAccept
                      ? "bg-emerald-100 text-emerald-600"
                      : "bg-amber-100 text-amber-600"
                  }`}
                >
                  {isAccept ? (
                    <FiCheckCircle size={24} />
                  ) : (
                    <FiXCircle size={24} />
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-lg text-on-surface">
                    {isAccept
                      ? "Yakin Terima Pendaftar?"
                      : "Yakin Tolak Pendaftar?"}
                  </h3>
                  <p className="text-xs text-on-surface-variant mt-1.5 leading-relaxed">
                    <strong className="text-on-surface">
                      {confirmStatusAction.applicantLabel}
                    </strong>
                    {confirmStatusAction.app.item_name
                      ? ` (${confirmStatusAction.app.item_name})`
                      : ""}{" "}
                    {isAccept
                      ? "akan ditandai sebagai Diterima untuk kegiatan ini."
                      : "akan ditolak. Slot kuota akan langsung terbuka kembali jika sebelumnya berstatus diterima."}
                  </p>
                </div>
                {!isAccept && (
                  <div className="text-left space-y-1.5">
                    <label
                      htmlFor="rejection-reason-input"
                      className="text-xs font-bold text-on-surface block"
                    >
                      Alasan Penolakan <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      id="rejection-reason-input"
                      rows={3}
                      maxLength={500}
                      disabled={isConfirmBusy}
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="Contoh: Bukti pembayaran tidak sesuai nominal / buram."
                      className="w-full rounded-xl border border-outline-variant/50 bg-background px-3 py-2 text-xs text-on-surface focus:border-primary outline-none resize-none"
                    />
                  </div>
                )}
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    disabled={isConfirmBusy}
                    onClick={closeModal}
                    className="flex-1 py-2.5 rounded-xl font-bold text-xs border border-outline-variant hover:bg-surface-variant/30 disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={isConfirmBusy || isRejectMissingReason}
                    onClick={() =>
                      handleStatusChange(
                        confirmStatusAction.app,
                        confirmStatusAction.nextStatus,
                        rejectionReason
                      )
                    }
                    className={`flex-1 py-2.5 rounded-xl font-bold text-xs text-white disabled:opacity-50 transition-colors ${
                      isAccept
                        ? "bg-emerald-600 hover:bg-emerald-700"
                        : "bg-amber-600 hover:bg-amber-700"
                    }`}
                  >
                    {isConfirmBusy
                      ? "Menyimpan..."
                      : isAccept
                        ? "Ya, Terima"
                        : "Ya, Tolak"}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Confirm Delete Modal */}
        {confirmDeleteApp && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-surface rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-outline-variant/30 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
                <FiTrash2 size={24} />
              </div>
              <div>
                <h3 className="font-bold text-lg text-on-surface">
                  Hapus Data Pendaftar?
                </h3>
                <p className="text-xs text-on-surface-variant mt-1">
                  Data pendaftar{confirmDeleteApp.item_name ? ` (${confirmDeleteApp.item_name})` : ""}{" "}
                  akan dihapus permanen dan slot kuota akan langsung terbuka kembali jika sebelumnya berstatus diterima.
                </p>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteApp(null)}
                  className="flex-1 py-2.5 rounded-xl font-bold text-xs border border-outline-variant hover:bg-surface-variant/30"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busyId === confirmDeleteApp.id}
                  onClick={handleConfirmDelete}
                  className="flex-1 py-2.5 rounded-xl font-bold text-xs bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {busyId === confirmDeleteApp.id ? "Menghapus..." : "Ya, Hapus"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Preview & Settings Modal untuk Laporan PDF Berfoto */}
        {showReportModal && (
          <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-surface w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
              <div className="p-5 border-b border-outline-variant/30 flex items-center justify-between gap-4 bg-surface-variant/10">
                <div>
                  <h2 className="text-lg font-bold text-on-surface flex items-center gap-2">
                    <FiPrinter className="text-emerald-600" /> Pratinjau Laporan PDF
                    {hasImageFields ? " Berfoto" : ""}
                  </h2>
                  <p className="text-xs text-on-surface-variant">
                    Atur filter laporan di bawah lalu klik <strong>Cetak / Simpan PDF</strong> (pilih Save as PDF di dialog print).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReportModal(false)}
                  className="p-2 rounded-full hover:bg-surface-variant/40"
                >
                  <FiX size={20} />
                </button>
              </div>

              {/* Controls */}
              <div className="px-5 py-3 border-b border-outline-variant/20 bg-background flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reportOnlyAccepted}
                    onChange={(e) => setReportOnlyAccepted(e.target.checked)}
                    className="w-4 h-4 text-primary rounded"
                  />
                  Hanya tampilkan pendaftar berstatus Diterima
                </label>

                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reportIncludePhotos}
                    onChange={(e) => setReportIncludePhotos(e.target.checked)}
                    className="w-4 h-4 text-primary rounded"
                  />
                  Tampilkan Foto Langsung di Laporan
                </label>

                {items.length > 0 && (
                  <select
                    value={reportItemId}
                    onChange={(e) => setReportItemId(e.target.value)}
                    className="bg-surface border border-outline-variant/50 rounded-lg px-3 py-1.5 font-semibold"
                  >
                    <option value="all">Semua {itemLabel}</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex items-center gap-1 bg-surface border border-outline-variant/50 rounded-lg p-0.5 ml-auto">
                  {(
                    [
                      ["auto", "Otomatis"],
                      ["card", "Kartu A4"],
                      ["table", "Tabel Landscape"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setReportLayout(mode)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                        reportLayout === mode
                          ? "bg-primary text-white"
                          : "text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Preview Body */}
              <div className="p-6 overflow-auto flex-1 bg-slate-100">
                <div className="bg-white rounded-xl shadow-sm p-6 border border-slate-200 max-w-4xl mx-auto">
                  <PrintableReportDocument
                    agendaTitle={agenda.title}
                    itemLabel={itemLabel}
                    hasItems={hasItems}
                    itemStats={
                      reportItemId === "all"
                        ? itemStats
                        : itemStats.filter((it) => it.id === reportItemId)
                    }
                    fields={reportFields}
                    applications={reportApplications}
                    onlyAccepted={reportOnlyAccepted}
                    includePhotos={reportIncludePhotos}
                    layoutMode={reportLayout}
                    signedUrls={signedUrls}
                  />
                </div>
              </div>

              <div className="p-5 border-t border-outline-variant/30 bg-surface flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowReportModal(false)}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold border border-outline-variant hover:bg-surface-variant/20"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={handlePrintReport}
                  disabled={reportApplications.length === 0}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <FiPrinter size={16} /> Cetak / Simpan PDF
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* DEDICATED PRINT LAYOUT (Visible ONLY when printing to PDF)    */}
      {/* ============================================================ */}
      <style media="print">{`@page { size: A4 ${
        resolveReportLayout(reportFields, reportIncludePhotos, reportLayout) === "table"
          ? "landscape"
          : "portrait"
      }; margin: 10mm; }`}</style>
      <div className="hidden print:block bg-white text-black p-2">
        <PrintableReportDocument
          agendaTitle={agenda.title}
          itemLabel={itemLabel}
          hasItems={hasItems}
          itemStats={
            reportItemId === "all"
              ? itemStats
              : itemStats.filter((it) => it.id === reportItemId)
          }
          fields={reportFields}
          applications={reportApplications}
          onlyAccepted={reportOnlyAccepted}
          includePhotos={reportIncludePhotos}
          layoutMode={reportLayout}
          signedUrls={signedUrls}
        />
      </div>
    </>
  );
}
