"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  FiAlertTriangle,
  FiDownload,
  FiFile,
  FiFileText,
  FiMessageSquare,
  FiSearch,
  FiStar,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import type { AdminFeedbackEntry, AgendaFeedbackAggregate } from "@/types/feedback";
import {
  downloadCsvFile,
  downloadXlsxWorkbook,
  type ExcelSheetInput,
} from "@/lib/excel-export";
import { sanitizeCertificateFilename } from "@/lib/certificate-utils";
import { computeFeedbackAggregateStats } from "@/lib/feedback-utils";
import { deleteAdminFeedbackEntry } from "@/app/(internal)/admin/feedback-actions";
import { useToast } from "@/components/ui/Toast";

const SOURCE_LABELS: Record<AdminFeedbackEntry["source"], string> = {
  certificate: "Pra-Klaim Sertifikat",
  registration: "Pendaftar Kegiatan",
  agenda: "Halaman Acara",
};

const SOURCE_BADGES: Record<AdminFeedbackEntry["source"], string> = {
  certificate:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/50",
  registration:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50",
  agenda:
    "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
};

function formatDateTimeId(dateStr: string): string {
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return "-";
  return dt.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function neutralizeExcelCellText(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "-";
  if (/^[=+@\t\r]|^-[^0-9\s]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

export default function AdminFeedbackPanel({
  title,
  agendaId,
  templateId,
  schemaReady,
  stats,
  feedbacks,
  requireFeedbackFlag,
}: {
  title: string;
  agendaId?: string | null;
  templateId?: string | null;
  schemaReady: boolean;
  stats: AgendaFeedbackAggregate;
  feedbacks: AdminFeedbackEntry[];
  requireFeedbackFlag?: boolean;
}) {
  const router = useRouter();
  const { success, error: showError } = useToast();

  const [searchQuery, setSearchQuery] = useState("");
  const [filterRating, setFilterRating] = useState<number>(0);
  const [filterSource, setFilterSource] = useState<"all" | AdminFeedbackEntry["source"]>("all");
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<AdminFeedbackEntry | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  const [exportModalOpen, setExportModalOpen] = useState(false);

  const activeFeedbacks = useMemo(
    () => feedbacks.filter((f) => !deletedIds.has(f.id)),
    [feedbacks, deletedIds]
  );

  const liveStats = useMemo(
    () =>
      deletedIds.size > 0
        ? computeFeedbackAggregateStats(activeFeedbacks)
        : stats,
    [activeFeedbacks, deletedIds.size, stats]
  );

  const sourceBreakdown = useMemo(() => {
    let certificate = 0;
    let registration = 0;
    let agenda = 0;
    for (const f of activeFeedbacks) {
      if (f.source === "certificate") certificate += 1;
      else if (f.source === "registration") registration += 1;
      else agenda += 1;
    }
    return { certificate, registration, agenda };
  }, [activeFeedbacks]);

  const visibleFeedbacks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeFeedbacks.filter((f) => {
      if (filterRating > 0 && f.rating !== filterRating) return false;
      if (filterSource !== "all" && f.source !== filterSource) return false;
      if (!q) return true;
      return (
        f.display_name.toLowerCase().includes(q) ||
        (f.role_label || "").toLowerCase().includes(q) ||
        f.comment.toLowerCase().includes(q) ||
        (f.suggestion || "").toLowerCase().includes(q)
      );
    });
  }, [activeFeedbacks, filterRating, filterSource, searchQuery]);

  const exportHeaders = useMemo(
    () => [
      "No",
      "Waktu Kirim",
      "Nama Pengirim",
      "Peran / Status",
      "Sumber Masukan",
      "Rating (1-5)",
      "Pendapat / Kesan",
      "Kritik & Saran",
    ],
    []
  );

  const exportRows = useMemo(
    () =>
      visibleFeedbacks.map((f, idx) => [
        idx + 1,
        formatDateTimeId(f.created_at),
        neutralizeExcelCellText(f.display_name),
        neutralizeExcelCellText(f.role_label || "-"),
        SOURCE_LABELS[f.source] || f.source,
        f.rating,
        neutralizeExcelCellText(f.comment),
        neutralizeExcelCellText(f.suggestion),
      ]),
    [visibleFeedbacks]
  );

  const baseFilename = `Feedback_Saran_${sanitizeCertificateFilename(title)}`;

  const handleDownloadXlsx = () => {
    const nowLabel = new Date().toLocaleString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const avgStr =
      liveStats.totalCount > 0 ? liveStats.averageRating.toFixed(2) : "0.00";

    const sheets: ExcelSheetInput[] = [
      {
        name: "Feedback & Saran",
        title: `REKAP FEEDBACK & EVALUASI — ${title.toUpperCase()}`,
        subtitle: `Diekspor: ${nowLabel} WIB  •  Total Masukan: ${visibleFeedbacks.length}  •  Rata-Rata Bintang: ${avgStr} / 5.00`,
        headerTheme: "navy",
        tabColor: "1B4086",
        headers: exportHeaders,
        rows: exportRows,
      },
      {
        name: "Ringkasan Rating",
        title: `RINGKASAN PENILAIAN — ${title.toUpperCase()}`,
        subtitle: `Diekspor: ${nowLabel} WIB  •  Total Responden: ${liveStats.totalCount}  •  Skor Rata-Rata: ${avgStr} / 5.00`,
        headerTheme: "amber",
        tabColor: "B45309",
        headers: ["Kategori Bintang", "Jumlah Masukan", "Persentase"],
        rows: [
          ...([5, 4, 3, 2, 1] as const).map((star) => {
            const cnt = liveStats.ratingCounts[star] || 0;
            const pct =
              liveStats.totalCount > 0
                ? `${Math.round((cnt / liveStats.totalCount) * 100)}%`
                : "0%";
            return [`${star} Bintang`, cnt, pct];
          }),
          ["Total / Rata-rata Keseluruhan", liveStats.totalCount, `${avgStr} / 5.00`],
        ],
      },
    ];

    downloadXlsxWorkbook(baseFilename, sheets);
    setExportModalOpen(false);
    success("File Excel (.xlsx) rekap feedback berhasil diunduh!");
  };

  const handleDownloadCsv = () => {
    downloadCsvFile(baseFilename, exportHeaders, exportRows, ";");
    setExportModalOpen(false);
    success("File CSV rekap feedback berhasil diunduh!");
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteEntry) return;
    const targetId = confirmDeleteEntry.id;
    setDeletingId(targetId);
    try {
      const res = await deleteAdminFeedbackEntry(targetId, { agendaId, templateId });
      if (!res.ok) {
        showError(res.error || "Gagal menghapus feedback.");
        return;
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        next.add(targetId);
        return next;
      });
      setConfirmDeleteEntry(null);
      success("Masukan feedback berhasil dihapus permanen.");
      router.refresh();
    } finally {
      setDeletingId(null);
    }
  };

  if (!schemaReady) {
    return (
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-2xl p-6 text-amber-950 dark:text-amber-100 space-y-2 shadow-xs">
        <div className="flex items-start gap-3">
          <FiAlertTriangle size={20} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-extrabold text-sm sm:text-base">
              Tabel Feedback &amp; Evaluasi Kegiatan Belum Dijalankan
            </h3>
            <p className="text-xs sm:text-sm text-amber-900 dark:text-amber-200/90 mt-1">
              Jalankan file migrasi SQL berikut di <strong>Supabase Dashboard → SQL Editor</strong> untuk mengaktifkan penilaian bintang, pendapat, dan kritik/saran mahasiswa:
            </p>
            <code className="block mt-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-700/60 text-xs font-mono">
              supabase/migrations/20261211180000_create_agenda_feedbacks.sql
            </code>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* KPI & Rating Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Rata-Rata Penilaian
              </p>
              <div className="flex items-baseline gap-1.5 mt-1">
                <span className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white tracking-tight">
                  {liveStats.totalCount > 0 ? liveStats.averageRating.toFixed(2) : "0.00"}
                </span>
                <span className="text-xs font-bold text-slate-400">/ 5.00</span>
              </div>
              <div className="flex items-center gap-1 mt-1.5" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((star) => {
                  const active =
                    liveStats.totalCount > 0 && star <= Math.round(liveStats.averageRating);
                  return (
                    <FiStar
                      key={star}
                      size={14}
                      className={
                        active
                          ? "text-amber-400 fill-amber-400"
                          : "text-slate-200 dark:text-slate-700"
                      }
                    />
                  );
                })}
                <span className="ml-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  ({activeFeedbacks.length} responden)
                </span>
              </div>
            </div>

            <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-800/50 text-amber-500 flex items-center justify-center shrink-0">
              <FiStar size={20} className="fill-amber-400" />
            </div>
          </div>

          <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
            {typeof requireFeedbackFlag === "boolean" && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Gerbang E-Sertifikat
                </span>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                    requireFeedbackFlag
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50"
                      : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                  }`}
                >
                  {requireFeedbackFlag ? "Aktif" : "Nonaktif"}
                </span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/50 px-2.5 py-2">
                <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                  Sertifikat
                </span>
                <span className="text-sm font-extrabold text-indigo-600 dark:text-indigo-400">
                  {sourceBreakdown.certificate}
                </span>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/50 px-2.5 py-2">
                <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                  Pendaftar
                </span>
                <span className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                  {sourceBreakdown.registration}
                </span>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/50 px-2.5 py-2">
                <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                  Acara
                </span>
                <span className="text-sm font-extrabold text-slate-800 dark:text-slate-200">
                  {sourceBreakdown.agenda}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 rounded-2xl p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Distribusi Penilaian Bintang
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Klik salah satu peringkat bintang untuk memfilter komentar
              </p>
            </div>
            {filterRating > 0 && (
              <button
                type="button"
                onClick={() => setFilterRating(0)}
                className="text-xs font-bold text-primary hover:underline cursor-pointer"
              >
                Tampilkan Semua Bintang
              </button>
            )}
          </div>

          <div className="space-y-2">
            {([5, 4, 3, 2, 1] as const).map((star) => {
              const count = liveStats.ratingCounts[star] || 0;
              const pct =
                liveStats.totalCount > 0
                  ? Math.round((count / liveStats.totalCount) * 100)
                  : 0;
              const active = filterRating === star;
              return (
                <button
                  key={star}
                  type="button"
                  onClick={() => setFilterRating(active ? 0 : star)}
                  className={`w-full flex items-center gap-3 px-3 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    active
                      ? "bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700"
                      : "bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/60 dark:border-slate-700/50 hover:border-amber-300"
                  }`}
                >
                  <span className="inline-flex items-center gap-1 text-xs font-extrabold text-amber-600 dark:text-amber-400 w-10 shrink-0">
                    {star} <FiStar size={11} className="fill-amber-400" />
                  </span>
                  <div className="flex-1 h-2 rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 w-16 text-right shrink-0">
                    {count} ({pct}%)
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main List & Filters Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 rounded-2xl overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200/70 dark:border-slate-800/80 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <FiMessageSquare size={17} />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Daftar Pendapat, Kesan &amp; Saran ({visibleFeedbacks.length})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Data evaluasi tersusun rapi siap ekspor ke laporan Excel LPJ panitia.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={visibleFeedbacks.length === 0}
              onClick={() => setExportModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-primary text-white text-xs sm:text-sm font-bold hover:bg-primary/90 shadow-xs disabled:opacity-50 cursor-pointer shrink-0 transition-colors"
            >
              <FiDownload size={15} /> Export Excel
            </button>
          </div>

          {/* Search & Source Filter Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-1">
            <div className="relative flex-1 max-w-md">
              <FiSearch
                size={14}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama pengirim, peran, pendapat, atau saran..."
                className="w-full bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "Semua Sumber"],
                  ["certificate", "Pra-Klaim Sertifikat"],
                  ["registration", "Pendaftar"],
                  ["agenda", "Halaman Acara"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterSource(key)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                    filterSource === key
                      ? "bg-primary text-white border-primary"
                      : "bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-primary"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {visibleFeedbacks.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
              <FiMessageSquare size={22} />
            </div>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              {activeFeedbacks.length === 0
                ? "Belum ada pendapat atau saran masuk"
                : "Tidak ada feedback yang cocok dengan filter"}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {activeFeedbacks.length === 0
                ? "Masukan dari penerima sertifikat, pendaftar lomba/kegiatan, maupun pengunjung login akan muncul di sini."
                : "Ubah kata kunci pencarian atau reset filter bintang/sumber untuk melihat semua masukan."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {visibleFeedbacks.map((fb) => (
              <div
                key={fb.id}
                className="p-4 sm:p-5 space-y-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 text-xs font-black">
                      {fb.rating} <FiStar size={11} className="fill-amber-400" />
                    </span>
                    <span className="font-bold text-sm text-slate-900 dark:text-white">
                      {fb.display_name}
                    </span>
                    {fb.role_label && (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-primary/10 text-primary">
                        {fb.role_label}
                      </span>
                    )}
                    <span
                      className={`text-[11px] px-2.5 py-0.5 rounded-full border font-semibold ${SOURCE_BADGES[fb.source]}`}
                    >
                      {SOURCE_LABELS[fb.source]}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{formatDateTimeId(fb.created_at)}</span>
                    <button
                      type="button"
                      disabled={deletingId === fb.id}
                      onClick={() => setConfirmDeleteEntry(fb)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200/70 dark:border-rose-800/50 hover:bg-rose-600 hover:text-white font-bold disabled:opacity-50 cursor-pointer transition-colors"
                      title="Hapus masukan ini"
                    >
                      <FiTrash2 size={12} />
                      <span className="hidden sm:inline">Hapus</span>
                    </button>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                  {fb.comment}
                </p>

                {fb.suggestion && (
                  <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50 text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                    <span className="font-extrabold text-primary">Kritik &amp; Saran: </span>
                    <span className="whitespace-pre-line">{fb.suggestion}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeleteEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => !deletingId && setConfirmDeleteEntry(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl sm:rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center shrink-0">
                <FiAlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Hapus Masukan Feedback?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Anda akan menghapus permanen masukan dari{" "}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {confirmDeleteEntry.display_name}
                  </strong>{" "}
                  ({confirmDeleteEntry.rating}★).
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 line-clamp-3">
              &ldquo;{confirmDeleteEntry.comment}&rdquo;
            </div>

            <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 rounded-xl p-2.5">
              Catatan: Jika kegiatan memakai syarat feedback sebelum unduh sertifikat, penerima bersangkutan akan diminta mengisi ulasan lagi sebelum mengunduh.
            </p>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteEntry(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {deletingId ? "Menghapus..." : "Ya, Hapus Masukan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Excel Preview Modal (matches ExportPendaftarButton pattern) */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 w-full max-w-5xl rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50/70 dark:bg-slate-800/40">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FiFileText className="text-primary" /> Pratinjau Export Excel / CSV LPJ
              </h2>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-slate-200/60 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
                aria-label="Tutup"
              >
                <FiX size={20} />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-auto flex-1 space-y-4">
              <p className="text-xs sm:text-sm text-blue-800 dark:text-blue-200 font-medium bg-blue-50 dark:bg-blue-950/40 p-3.5 rounded-xl border border-blue-200 dark:border-blue-800/50 leading-relaxed">
                <strong>Format Excel Resmi (.xlsx):</strong> Sudah dilengkapi 2 sheet (
                <strong>Feedback &amp; Saran</strong> + <strong>Ringkasan Rating</strong>), judul banner, header biru navy, baris zebra selang-seling, perataan otomatis, teks anti-rumus, serta freeze header siap cetak LPJ. Menampilkan pratinjau {Math.min(5, exportRows.length)} dari{" "}
                <strong>{exportRows.length} data</strong> sesuai filter aktif.
              </p>

              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="bg-[#1B4086] text-white text-xs uppercase tracking-wider">
                      {exportHeaders.map((col) => (
                        <th
                          key={col}
                          className="p-3 font-bold border-b-2 border-amber-400 whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                    {exportRows.slice(0, 5).map((row, rIdx) => (
                      <tr
                        key={visibleFeedbacks[rIdx]?.id || rIdx}
                        className={`align-top text-xs ${
                          rIdx % 2 === 1
                            ? "bg-blue-50/50 dark:bg-slate-800/60"
                            : "bg-white dark:bg-slate-900"
                        }`}
                      >
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="p-3 text-slate-700 dark:text-slate-200 max-w-[260px] whitespace-pre-line break-words"
                          >
                            {String(cell ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="p-5 sm:p-6 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-3 bg-slate-50/70 dark:bg-slate-800/40">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {visibleFeedbacks.length} data akan diekspor
              </span>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-primary hover:text-primary cursor-pointer"
                >
                  <FiFile size={15} /> Download CSV
                </button>
                <button
                  type="button"
                  onClick={handleDownloadXlsx}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 shadow-sm cursor-pointer"
                >
                  <FiDownload size={15} /> Download Excel (.xlsx)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
