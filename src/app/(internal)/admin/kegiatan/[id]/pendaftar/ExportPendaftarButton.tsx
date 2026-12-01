"use client";

import React, { useMemo, useState } from "react";
import { FiDownload, FiX, FiFileText, FiFile, FiExternalLink } from "react-icons/fi";
import { DynamicFormField, VolunteerApplication } from "@/types/agenda";
import { downloadCsvFile, downloadXlsxWorkbook, type ExcelSheetInput } from "@/lib/excel-export";
import {
  formatRepeaterValueText,
  getRepeaterSubFields,
  isRegistrationPrivatePath,
  isRepeaterRowEmpty,
  parseRepeaterValue,
} from "@/lib/registration-utils";
import { describeSlotBucket } from "@/lib/slot-quota";
import { getRegistrationSignedUrls } from "../../actions";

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

interface ExportField extends DynamicFormField {
  itemTag?: string;
  itemId?: string;
}

interface ExportItemStat {
  name: string;
  quota?: number | null;
  filled_count: number;
  remaining: number | null;
  rejected_count?: number;
}

interface ExportPendaftarButtonProps {
  applications: VolunteerApplication[];
  fields: ExportField[];
  agendaTitle: string;
  hasItems?: boolean;
  itemLabel?: string;
  itemStats?: ExportItemStat[];
  signedUrls?: Record<string, string>;
}

function getStatusLabel(status?: string | null): string {
  if (status === "rejected") return "Ditolak";
  if (status === "pending") return "Menunggu";
  return "Diterima";
}

function parseLegacyMemberLines(
  rawText: string,
  colCount: number
): string[][] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[\.\)\-]|[\-\*•])\s*/, "").trim())
    .filter(Boolean);

  return lines.map((line) => {
    const parts = line
      .split(/\s*(?:\s[-–—]\s|\|)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    const cols = Array.from({ length: colCount }, () => "-");
    if (parts.length > 1) {
      for (let i = 0; i < Math.min(parts.length, colCount); i++) {
        cols[i] = parts[i];
      }
      if (parts.length > colCount && colCount > 0) {
        cols[colCount - 1] = parts.slice(colCount - 1).join(" - ");
      }
    } else if (colCount > 0) {
      cols[0] = line;
    }
    return cols;
  });
}

export default function ExportPendaftarButton({
  applications,
  fields,
  agendaTitle,
  hasItems = false,
  itemLabel = "Posisi / Cabang",
  itemStats = [],
  signedUrls = {},
}: ExportPendaftarButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const hasAccountEmails = useMemo(
    () => applications.some((app) => Boolean(app.applicant_email)),
    [applications]
  );

  const hasSlotBuckets = useMemo(
    () => applications.some((app) => Boolean(app.slot_bucket)),
    [applications]
  );

  // Detect any orphaned/legacy response keys from deleted/replaced form questions
  const legacyKeys = useMemo(() => {
    const knownIds = new Set(fields.map((f) => f.id));
    const found: string[] = [];
    const seen = new Set<string>();
    for (const app of applications) {
      for (const [k, v] of Object.entries(app.responses || {})) {
        if (!knownIds.has(k) && !seen.has(k) && String(v ?? "").trim()) {
          seen.add(k);
          found.push(k);
        }
      }
    }
    return found;
  }, [applications, fields]);

  const { headers, rows } = useMemo(() => {
    const legacyHeaders = legacyKeys.map((_, idx) =>
      legacyKeys.length === 1
        ? "Data Form Sebelumnya"
        : `Data Form Sebelumnya #${idx + 1}`
    );

    const cols = [
      "No",
      "Waktu Submit",
      ...(hasAccountEmails ? ["Email Akun"] : []),
      ...(hasItems ? [itemLabel] : []),
      ...(hasSlotBuckets ? ["Jatah Slot"] : []),
      "Status",
      ...fields.map((f) => (f.itemTag ? `${f.label} [${f.itemTag}]` : f.label)),
      ...legacyHeaders,
    ];

    const mappedRows = applications.map((app, idx) => {
      const baseCells: Array<string | number> = [
        idx + 1,
        formatDateWithTime(app.created_at),
        ...(hasAccountEmails ? [app.applicant_email || "-"] : []),
        ...(hasItems ? [app.item_name || "-"] : []),
        ...(hasSlotBuckets ? [describeSlotBucket(app.slot_bucket)] : []),
        getStatusLabel(app.status),
      ];

      fields.forEach((field) => {
        const answer = app.responses?.[field.id];
        const notApplicable =
          !answer && Boolean(field.itemId) && app.item_id !== field.itemId;
        if (notApplicable) {
          baseCells.push("—");
          return;
        }
        if (field.type === "repeater") {
          const formatted = formatRepeaterValueText(answer, getRepeaterSubFields(field));
          baseCells.push(formatted || "-");
          return;
        }
        baseCells.push(String(answer || "-"));
      });

      legacyKeys.forEach((key) => {
        const raw = app.responses?.[key];
        const formatted = formatRepeaterValueText(raw);
        baseCells.push(formatted || "-");
      });

      return baseCells;
    });

    return { headers: cols, rows: mappedRows };
  }, [applications, fields, legacyKeys, hasItems, itemLabel, hasAccountEmails, hasSlotBuckets]);

  const baseFilename = `Data_Pendaftar_${agendaTitle.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Kegiatan"}`;

  const privatePaths = useMemo(() => {
    const paths = new Set<string>();
    for (const row of rows) {
      for (const cell of row) {
        if (typeof cell === "string" && isRegistrationPrivatePath(cell)) {
          paths.add(cell);
        }
      }
    }
    return Array.from(paths);
  }, [rows]);

  const buildResolvedRows = async () => {
    if (privatePaths.length === 0) return rows;

    let exportSignedUrls: Record<string, string> = { ...signedUrls };
    try {
      const freshUrls = await getRegistrationSignedUrls(privatePaths, 604800);
      exportSignedUrls = { ...exportSignedUrls, ...freshUrls };
    } catch (err) {
      console.warn("[ExportPendaftarButton] Gagal membuat signed URL export:", err);
    }

    return rows.map((row) =>
      row.map((cell) => {
        if (typeof cell === "string" && isRegistrationPrivatePath(cell)) {
          return exportSignedUrls[cell] || cell;
        }
        return cell;
      })
    );
  };

  const handleDownloadXlsx = async () => {
    setIsExporting(true);
    try {
      const exportRows = await buildResolvedRows();
      const nowLabel = formatDateWithTime(new Date().toISOString());
      const acceptedCount = applications.filter(
        (a) => a.status !== "pending" && a.status !== "rejected"
      ).length;
      const pendingCount = applications.filter((a) => a.status === "pending").length;
      const rejectedCount = applications.filter((a) => a.status === "rejected").length;

      // Build dedicated "Daftar Anggota" sheet if any repeater field exists
      const repeaterFields = fields.filter((f) => f.type === "repeater");
      let memberSheet: ExcelSheetInput | null = null;
      if (repeaterFields.length > 0) {
        const subColMap = new Map<string, string>();
        for (const rf of repeaterFields) {
          for (const sf of getRepeaterSubFields(rf)) {
            if (!subColMap.has(sf.key)) {
              subColMap.set(sf.key, sf.label);
            }
          }
        }
        const subColEntries = Array.from(subColMap.entries());
        const memberHeaders = [
          "No",
          "Waktu Submit",
          ...(hasItems ? [itemLabel] : []),
          "Tim / Pendaftar",
          "Status",
          "Anggota Ke",
          ...subColEntries.map(([, label]) => label),
        ];

        const memberRows: Array<Array<string | number>> = [];
        let memberNo = 1;
        for (const app of applications) {
          const teamOrApplicant =
            Object.values(app.responses || {}).find(
              (v) =>
                typeof v === "string" &&
                v.trim().length > 0 &&
                !v.startsWith("http") &&
                !v.trim().startsWith("[") &&
                !isRegistrationPrivatePath(v)
            ) ||
            app.applicant_email ||
            "-";

          let appHadMemberRows = false;
          for (const rf of repeaterFields) {
            const raw = app.responses?.[rf.id];
            if (!raw || !String(raw).trim()) continue;
            const parsed = parseRepeaterValue(raw);
            if (parsed) {
              const nonEmpty = parsed.filter((r) => !isRepeaterRowEmpty(r));
              nonEmpty.forEach((row, rowIdx) => {
                appHadMemberRows = true;
                memberRows.push([
                  memberNo++,
                  formatDateWithTime(app.created_at),
                  ...(hasItems ? [app.item_name || "-"] : []),
                  String(teamOrApplicant),
                  getStatusLabel(app.status),
                  rowIdx + 1,
                  ...subColEntries.map(([key]) => String(row[key] ?? "").trim() || "-"),
                ]);
              });
            } else if (typeof raw === "string" && raw.trim()) {
              // Backward-compatible: old plain-text textarea answer on the same field.id
              const legacyRows = parseLegacyMemberLines(raw, subColEntries.length);
              legacyRows.forEach((cols, rowIdx) => {
                appHadMemberRows = true;
                memberRows.push([
                  memberNo++,
                  formatDateWithTime(app.created_at),
                  ...(hasItems ? [app.item_name || "-"] : []),
                  String(teamOrApplicant),
                  getStatusLabel(app.status),
                  rowIdx + 1,
                  ...cols,
                ]);
              });
            }
          }

          // Fallback: if old member field was deleted & replaced, pull from orphaned legacy text
          if (!appHadMemberRows && legacyKeys.length > 0) {
            for (const lk of legacyKeys) {
              const raw = app.responses?.[lk];
              if (
                typeof raw !== "string" ||
                !raw.trim() ||
                raw.trim().startsWith("http") ||
                isRegistrationPrivatePath(raw)
              ) {
                continue;
              }
              const parsed = parseRepeaterValue(raw);
              if (parsed) {
                const nonEmpty = parsed.filter((r) => !isRepeaterRowEmpty(r));
                nonEmpty.forEach((row, rowIdx) => {
                  memberRows.push([
                    memberNo++,
                    formatDateWithTime(app.created_at),
                    ...(hasItems ? [app.item_name || "-"] : []),
                    String(teamOrApplicant),
                    getStatusLabel(app.status),
                    rowIdx + 1,
                    ...subColEntries.map(([key]) => String(row[key] ?? "").trim() || "-"),
                  ]);
                });
              } else {
                const legacyRows = parseLegacyMemberLines(raw, subColEntries.length);
                legacyRows.forEach((cols, rowIdx) => {
                  memberRows.push([
                    memberNo++,
                    formatDateWithTime(app.created_at),
                    ...(hasItems ? [app.item_name || "-"] : []),
                    String(teamOrApplicant),
                    getStatusLabel(app.status),
                    rowIdx + 1,
                    ...cols,
                  ]);
                });
              }
            }
          }
        }

        if (memberRows.length > 0) {
          memberSheet = {
            name: "Daftar Anggota",
            title: `DAFTAR ANGGOTA — ${agendaTitle.toUpperCase()}`,
            subtitle: `Diekspor: ${nowLabel} WIB  •  Total: ${memberRows.length} anggota dari ${applications.length} pendaftaran`,
            headerTheme: "emerald",
            tabColor: "047857",
            headers: memberHeaders,
            rows: memberRows,
          };
        }
      }

      const sheets: ExcelSheetInput[] = [
        {
          name: "Data Pendaftar",
          title: `DATA PENDAFTAR — ${agendaTitle.toUpperCase()}`,
          subtitle: `Diekspor: ${nowLabel} WIB  •  Total: ${applications.length} pendaftar  •  Diterima: ${acceptedCount}  •  Menunggu: ${pendingCount}  •  Ditolak: ${rejectedCount}`,
          headerTheme: "navy",
          tabColor: "1B4086",
          headers,
          rows: exportRows,
        },
        ...(memberSheet ? [memberSheet] : []),
        ...(itemStats.length > 0
          ? [
              {
                name: "Ringkasan Kuota",
                title: `RINGKASAN KUOTA — ${agendaTitle.toUpperCase()}`,
                subtitle: `Diekspor: ${nowLabel} WIB  •  Total ${itemStats.length} ${itemLabel.toLowerCase()}`,
                headerTheme: "amber" as const,
                tabColor: "B45309",
                headers: [itemLabel, "Kuota Dibutuhkan", "Terisi Aktif", "Sisa Kuota", "Ditolak"],
                rows: itemStats.map((it) => [
                  it.name,
                  typeof it.quota === "number" ? it.quota : "Tanpa batas",
                  it.filled_count,
                  typeof it.remaining === "number" ? it.remaining : "-",
                  it.rejected_count ?? 0,
                ]),
              },
            ]
          : []),
      ];

      downloadXlsxWorkbook(baseFilename, sheets);
      setIsOpen(false);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadCsv = async () => {
    setIsExporting(true);
    try {
      const exportRows = await buildResolvedRows();
      downloadCsvFile(baseFilename, headers, exportRows, ";");
      setIsOpen(false);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-2 whitespace-nowrap bg-primary text-on-primary px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold hover:bg-primary/90 transition-colors shadow-sm"
      >
        <FiDownload size={15} /> Export Excel
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-surface w-full max-w-5xl rounded-3xl shadow-xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-200">
            <div className="p-5 sm:p-6 border-b border-outline-variant/30 flex justify-between items-center bg-surface-variant/10">
              <h2 className="text-lg sm:text-xl font-bold text-on-surface flex items-center gap-2">
                <FiFileText className="text-primary" /> Pratinjau Export Excel / CSV
              </h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-surface-variant/50 transition-colors"
              >
                <FiX size={20} />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-auto flex-1 bg-surface-variant/5">
              <p className="text-xs sm:text-sm text-on-surface-variant mb-4 font-medium bg-blue-50 text-blue-800 p-3.5 rounded-xl border border-blue-200 leading-relaxed">
                <strong className="text-blue-900">Info Format:</strong> File{" "}
                <strong className="text-blue-900">Excel (.xlsx)</strong> sudah dilengkapi banner judul, header berwarna, baris selang-seling, warna status otomatis (hijau/kuning/merah), auto-filter, lebar kolom otomatis, dan proteksi teks agar NIM/No. HP tidak berubah menjadi angka ilmiah (<code className="text-[11px]">2.6E+11</code>).
                {fields.some((f) => f.type === "repeater") && (
                  <> Data anggota tim juga otomatis dipisahkan ke sheet khusus <strong className="text-blue-900">Daftar Anggota</strong> agar mudah difilter per jurusan/kelas.</>
                )}
                {privatePaths.length > 0 && (
                  <> Link berkas/foto privat akan otomatis diubah menjadi tautan aman (<em>signed URL</em>) yang berlaku selama 7 hari.</>
                )}{" "}
                Menampilkan pratinjau 5 dari{" "}
                <strong className="text-blue-900">{applications.length} data</strong> sesuai filter aktif.
              </p>

              <div className="bg-surface border border-outline-variant/30 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="bg-[#1B4086] text-white text-xs uppercase tracking-wider">
                      {headers.map((col, i) => (
                        <th
                          key={`${col}-${i}`}
                          className="p-3 font-bold border-b-2 border-amber-400 whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {rows.slice(0, 5).map((row, rIdx) => (
                      <tr
                        key={applications[rIdx]?.id || rIdx}
                        className={`align-top ${rIdx % 2 === 1 ? "bg-blue-50/50" : "bg-surface"}`}
                      >
                        {row.map((cell, cIdx) => {
                          const strVal = String(cell ?? "-");
                          const colHeader = headers[cIdx] || "";
                          const isStatusCol = colHeader.trim().toLowerCase() === "status";
                          const signedPreview =
                            typeof cell === "string" && isRegistrationPrivatePath(cell)
                              ? signedUrls[cell]
                              : undefined;
                          return (
                            <td
                              key={cIdx}
                              className={`p-3 text-xs ${
                                cIdx <= 1
                                  ? "whitespace-nowrap font-medium"
                                  : "max-w-[240px] break-words whitespace-pre-line"
                              }`}
                            >
                              {signedPreview ? (
                                <a
                                  href={signedPreview}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-primary font-semibold hover:underline whitespace-nowrap"
                                >
                                  <span>Lihat Foto</span>
                                  <FiExternalLink size={12} />
                                </a>
                              ) : isStatusCol ? (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    strVal === "Diterima"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : strVal === "Menunggu"
                                        ? "bg-amber-100 text-amber-800"
                                        : "bg-rose-100 text-rose-800"
                                  }`}
                                >
                                  {strVal}
                                </span>
                              ) : (
                                strVal
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td
                          colSpan={headers.length}
                          className="p-8 text-center text-on-surface-variant text-sm"
                        >
                          Belum ada data pendaftar.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {applications.length > 5 && (
                <p className="text-xs text-center text-on-surface-variant mt-4 font-medium italic">
                  ... dan {applications.length - 5} baris data lainnya (Total {applications.length} baris pendaftar).
                </p>
              )}
            </div>

            <div className="p-5 sm:p-6 border-t border-outline-variant/30 bg-surface flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-5 py-2.5 rounded-xl text-sm font-bold border border-outline-variant hover:bg-surface-variant/20 transition-colors text-on-surface"
              >
                Batal
              </button>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  disabled={applications.length === 0 || isExporting}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold border border-outline-variant/60 hover:bg-surface-variant/30 text-on-surface transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <FiFile size={15} /> {isExporting ? "Menyiapkan..." : "Download CSV (;)"}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadXlsx}
                  disabled={applications.length === 0 || isExporting}
                  className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold bg-primary text-on-primary hover:bg-primary/90 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <FiDownload size={16} /> {isExporting ? "Menyiapkan..." : "Download Excel (.xlsx)"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
