"use client";

import React, { useState } from "react";
import { SiDiscord } from "react-icons/si";
import { useToast } from "@/components/ui/Toast";

interface BroadcastFeedbackButtonProps {
  agendaId: string;
  agendaTitle: string;
  isPublished?: boolean;
  isFeedbackOpen?: boolean;
}

export default function BroadcastFeedbackButton({
  agendaId,
  agendaTitle,
  isPublished = false,
  isFeedbackOpen = false,
}: BroadcastFeedbackButtonProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  const canBroadcast = isPublished && isFeedbackOpen;

  const handleBroadcast = async () => {
    if (!isPublished) {
      toast(
        "Kegiatan masih berstatus Draft. Publikasikan kegiatan terlebih dahulu sebelum menyiarkan ajakan feedback ke Discord.",
        "info"
      );
      return;
    }

    if (!isFeedbackOpen) {
      toast(
        "Ajakan feedback baru dapat disiarkan ke Discord saat kegiatan sedang berlangsung, sudah selesai, atau berstatus dokumentasi.",
        "info"
      );
      return;
    }

    const confirmed = window.confirm(
      `Siarkan ajakan pengisian feedback & rating untuk "${agendaTitle}" ke Discord #Pengumuman?`
    );
    if (!confirmed) return;

    try {
      setLoading(true);
      const res = await fetch("/api/admin/discord", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "broadcast_feedback",
          kegiatanId: agendaId,
        }),
      });

      const json = await res.json();
      if (res.ok && json.ok) {
        toast(
          json.message ||
            `Ajakan feedback "${agendaTitle}" berhasil disiarkan ke Discord #Pengumuman!`,
          "success"
        );
      } else {
        toast("Gagal: " + (json.error || "Terjadi kesalahan saat menyiarkan ke Discord"), "error");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Terjadi kesalahan jaringan";
      toast("Error: " + msg, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleBroadcast}
      disabled={loading}
      title={
        !isPublished
          ? "Publikasikan kegiatan dulu untuk siarkan ajakan feedback ke Discord"
          : !isFeedbackOpen
            ? "Ajakan feedback dapat disiarkan saat acara berlangsung/selesai"
            : "Siarkan ajakan feedback ke Discord #Pengumuman"
      }
      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors shadow-2xs disabled:opacity-50 cursor-pointer ${
        canBroadcast
          ? "border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600 hover:text-white hover:border-indigo-600"
          : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-400 dark:text-slate-500"
      }`}
    >
      <SiDiscord size={14} className={loading ? "animate-spin" : ""} />
      <span>{loading ? "Menyiarkan..." : "Siarkan Ajakan Feedback"}</span>
    </button>
  );
}
