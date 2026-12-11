import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FiArrowLeft, FiAward, FiUsers } from "react-icons/fi";
import { getAdminAgendaFeedbackDetail } from "@/app/(internal)/admin/feedback-actions";
import AdminFeedbackPanel from "@/components/feedback/AdminFeedbackPanel";
import BroadcastFeedbackButton from "@/components/feedback/BroadcastFeedbackButton";
import { getAdminEventStatusLabel } from "@/lib/registration-validation";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Rekap Feedback Kegiatan - Admin BEM",
};

export default async function AdminAgendaFeedbackPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ id }, resolvedSearch] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);
  const detail = await getAdminAgendaFeedbackDetail(id);

  if (!detail.agenda) {
    notFound();
  }

  const fromParam =
    typeof resolvedSearch.from === "string" ? resolvedSearch.from : "";
  const eventStatusLabel = getAdminEventStatusLabel(detail.agenda);
  const isInDokumentasi =
    fromParam === "dokumentasi" ||
    detail.agenda.type === "dokumentasi" ||
    ((detail.agenda.type === "event" || detail.agenda.type === "lomba") &&
      (eventStatusLabel === "Selesai" || eventStatusLabel === "Live"));

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 mb-2">
            <Link
              href={isInDokumentasi ? "/admin/dokumentasi" : "/admin/kegiatan"}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
            >
              <FiArrowLeft size={14} />{" "}
              {isInDokumentasi
                ? "Kembali ke Kelola Dokumentasi"
                : "Kembali ke Kelola Kegiatan"}
            </Link>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span
              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                isInDokumentasi
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/50"
                  : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50"
              }`}
            >
              {isInDokumentasi ? "Kelola Dokumentasi" : eventStatusLabel}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight break-words">
            Feedback &amp; Saran: {detail.agenda.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Rekap penilaian bintang, pendapat peserta/lomba, dan kritik/saran rahasia untuk evaluasi LPJ panitia.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <BroadcastFeedbackButton
            agendaId={detail.agenda.id}
            agendaTitle={detail.agenda.title}
            isPublished={detail.agenda.is_published !== false}
            isFeedbackOpen={Boolean(detail.agenda.is_feedback_open)}
          />
          <Link
            href={
              isInDokumentasi
                ? `/admin/kegiatan/${detail.agenda.id}/pendaftar?from=dokumentasi`
                : `/admin/kegiatan/${detail.agenda.id}/pendaftar`
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-primary hover:text-primary transition-colors shadow-2xs"
          >
            <FiUsers size={14} /> Lihat Pendaftar
          </Link>
          <Link
            href={`/admin/sertifikat?agendaId=${detail.agenda.id}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 shadow-xs transition-colors"
          >
            <FiAward size={14} /> Kelola E-Sertifikat
          </Link>
        </div>
      </div>

      <AdminFeedbackPanel
        title={detail.agenda.title}
        agendaId={detail.agenda.id}
        schemaReady={detail.schemaReady}
        stats={detail.stats}
        feedbacks={detail.feedbacks}
      />
    </div>
  );
}
