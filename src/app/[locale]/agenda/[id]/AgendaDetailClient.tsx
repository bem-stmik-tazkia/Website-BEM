"use client";

import React, { Suspense } from "react";
import { Link, useRouter } from "@/i18n/routing";
import { useSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { useTranslatedList } from "@/hooks/useTranslatedContent";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiArrowLeft,
  FiCalendar,
  FiClock,
  FiMapPin,
  FiInfo,
  FiVideo,
  FiExternalLink,
  FiImage,
  FiMic,
  FiDownload,
  FiCheckSquare,
  FiCheckCircle,
  FiX,
  FiXCircle,
  FiChevronLeft,
  FiChevronRight,
  FiClipboard,
  FiFolder,
  FiLink,
  FiShare2,
  FiLayers,
  FiUsers,
  FiUser,
  FiArrowRight
} from "react-icons/fi";
import { SiWhatsapp } from "react-icons/si";
import { useToast } from "@/components/ui/Toast";
import UserAvatar from "@/components/ui/UserAvatar";
import SlotBreakdownPanel from "@/components/agenda/SlotBreakdownPanel";
import AgendaFeedbackSection from "@/components/feedback/AgendaFeedbackSection";
import { isAgendaFeedbackWindowOpen } from "@/lib/feedback-utils";
import { createClient } from "@/utils/supabase/client";
import { isSlotRulesActive } from "@/lib/slot-quota";
import { AgendaKegiatan } from "@/types/agenda";
import {
  hasAnyFormQuestions,
  isDeadlinePassedJakarta,
  isRegistrationNotYetOpenJakarta,
} from "@/lib/registration-validation";
import { formatDateToIndo, formatDateLocalized, formatDeadlineWib } from "@/utils/dateFormatter";
import {
  getSafeHttpsUrl,
  groupAgendaItems,
  localizeVariantLabel,
  splitItemVariantName,
} from "@/lib/registration-utils";
import { translateContent } from "@/utils/translate";
import {
  dedupeCategoryLabel,
  getDefaultPosterBgClass,
  getKegiatanPosterUrl,
  isDefaultPosterPath,
} from "@/lib/default-posters";

function GoogleDriveFolderCard({ url, folderId }: { url: string; folderId: string }) {
  const t = useTranslations("AgendaDetail");
  const [showPreview, setShowPreview] = React.useState(false);

  return (
    <div className="rounded-2xl border border-outline-variant/30 bg-surface p-5 md:p-6 transition-all shadow-sm">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0 border border-amber-500/20 shadow-sm">
            <FiFolder size={24} />
          </div>
          <div>
            <h4 className="font-bold text-base text-on-surface">
              {t("driveFolderTitle")}
            </h4>
            <p className="text-xs text-on-surface-variant mt-0.5 leading-relaxed">
              {t("driveFolderDesc")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((prev) => !prev)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-outline-variant/40 hover:bg-surface-variant/40 text-xs font-bold text-on-surface transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
          >
            {showPreview ? t("hidePreview") : t("togglePreview")}
          </button>
          <a
            href={/^https?:\/\//i.test(url) ? url : `https://drive.google.com/drive/folders/${folderId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-primary text-white text-xs font-bold rounded-xl hover:bg-primary/90 transition-all shadow-sm hover:shadow-md whitespace-nowrap min-h-[40px]"
          >
            <FiExternalLink size={14} className="shrink-0" /> {t("openDriveFolder")}
          </a>
        </div>
      </div>

      {showPreview && (
        <div className="mt-5 pt-5 border-t border-outline-variant/20">
          <div className="w-full h-[450px] md:h-[520px] rounded-xl overflow-hidden border border-outline-variant/30 bg-white shadow-inner">
            <iframe
              className="w-full h-full"
              src={`https://drive.google.com/embeddedfolderview?id=${folderId}#grid`}
              title={t("driveFolderTitle")}
              frameBorder="0"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function AgendaDetailClientContent({ agenda: rawAgenda, participantCount }: { agenda: AgendaKegiatan, participantCount: number }) {
  const t = useTranslations("AgendaDetail");
  const { toast } = useToast();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const router = useRouter();
  const from = searchParams.get("from");

  const { data: translatedArr } = useTranslatedList([rawAgenda], "agenda_kegiatan", locale, ["title", "description", "location", "category"]);
  const agenda = translatedArr[0] || rawAgenda;
  const rawItems = React.useMemo(() => rawAgenda.items || [], [rawAgenda.items]);
  const { data: translatedItems } = useTranslatedList(rawItems, "agenda_items", locale, ["name"]);

  const [translatedSpeakers, setTranslatedSpeakers] = React.useState(rawAgenda.speakers || []);

  React.useEffect(() => {
    if (!rawAgenda.speakers || rawAgenda.speakers.length === 0 || locale === "id") {
      setTranslatedSpeakers(rawAgenda.speakers || []);
      return;
    }

    let isMounted = true;
    Promise.all(
      rawAgenda.speakers.map(async (sp) => {
        if (!sp.role) return sp;
        try {
          const transRole = await translateContent(
            `${rawAgenda.id}_sp_${sp.name}`,
            "speakers",
            "role",
            sp.role,
            locale
          );
          return { ...sp, role: transRole || sp.role };
        } catch {
          return sp;
        }
      })
    ).then((res) => {
      if (isMounted) setTranslatedSpeakers(res);
    });

    return () => { isMounted = false; };
  }, [rawAgenda.speakers, rawAgenda.id, locale]);

  const handleBack = (e: React.MouseEvent) => {
    e.preventDefault();
    if (from === "home") {
      router.push("/");
      return;
    }
    if (from === "agenda-event") {
      router.push("/agenda?tab=event");
      return;
    }
    if (from === "agenda-volunteer") {
      router.push("/agenda?tab=volunteer");
      return;
    }
    if (from === "dokumentasi") {
      router.push("/dokumentasi");
      return;
    }
    if (from === "dashboard") {
      router.push("/dashboard");
      return;
    }
    if (from === "dashboard-kegiatan") {
      router.push("/dashboard/kegiatan");
      return;
    }

    // Mundur 1 langkah jika ada referrer internal aman (hindari loop balik ke /apply atau login/OAuth)
    if (typeof window !== "undefined" && window.history.length > 1 && document.referrer) {
      try {
        const refUrl = new URL(document.referrer);
        const blocked = ["/apply", "/masuk", "/login", "/auth/callback"];
        if (
          refUrl.origin === window.location.origin &&
          !blocked.some((seg) => refUrl.pathname.includes(seg))
        ) {
          router.back();
          return;
        }
      } catch {
        // lanjut fallback
      }
    }

    router.push("/agenda");
  };

  const getShareUrl = React.useCallback(() => {
    const slugOrId = rawAgenda.slug || rawAgenda.id;
    if (typeof window === "undefined") {
      return `https://bem.stmik.tazkia.ac.id/${locale}/agenda/${slugOrId}`;
    }
    // Jika sedang di localhost, gunakan domain production agar crawler WhatsApp & medsos bisa mengambil preview banner
    if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
      return `https://bem.stmik.tazkia.ac.id${window.location.pathname}`;
    }
    return window.location.href;
  }, [locale, rawAgenda.id, rawAgenda.slug]);

  const [shareUrl, setShareUrl] = React.useState(
    `https://bem.stmik.tazkia.ac.id/${locale}/agenda/${rawAgenda.slug || rawAgenda.id}`
  );

  React.useEffect(() => {
    setShareUrl(getShareUrl());
  }, [getShareUrl]);

  const handleShare = async () => {
    if (!agenda) return;
    const shareUrl = getShareUrl();
    const shareText = t("shareText", { title: agenda.title });
    const fullText = `${shareText}\n${shareUrl}`;
    const shareData = {
      title: agenda.title,
      text: fullText,
      url: shareUrl,
    };

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.error("Error sharing:", err);
        }
      }
    } else {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(fullText);
        } else {
          const textArea = document.createElement("textarea");
          textArea.value = fullText;
          textArea.style.position = "fixed";
          textArea.style.left = "-999999px";
          textArea.style.top = "-999999px";
          document.body.appendChild(textArea);
          textArea.focus();
          textArea.select();
          document.execCommand("copy");
          textArea.remove();
        }
        toast(t("copied"), "success");
      } catch (err) {
        toast(t("copyFail"), "error");
      }
    }
  };

  // Helper: parse tanggal sebagai local date (hindari UTC timezone shift)
  const parseDateLocal = (dateStr: string) => {
    const [y, m, d] = dateStr.split("T")[0].split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setHours(0, 0, 0, 0);
    return dt;
  };

  const getEventStatus = (dateStr?: string | null, endDateStr?: string | null, timeRange?: string | null) => {
    if (!dateStr) return t("statusUpcoming");
    const now = new Date();
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const eventDateNorm = parseDateLocal(dateStr);
    const endDateNorm = endDateStr ? parseDateLocal(endDateStr) : parseDateLocal(dateStr);

    // Sudah lewat tanggal terakhir
    if (endDateNorm < today) return t("statusDone");

    // Event multi-hari yang sedang berlangsung
    const isMultiDay = endDateStr && endDateStr !== dateStr;
    if (isMultiDay && eventDateNorm < today && today <= endDateNorm) return t("statusLive");

    // Event 1 hari: cek jam jika ada time_range
    if (eventDateNorm.getTime() === today.getTime()) {
      if (timeRange) {
        const tm = timeRange.match(/(\d{1,2})[:.](\d{2})\s*(?:-|s\/d|to)\s*(\d{1,2})[:.](\d{2})/i);
        if (tm) {
          const evStart = new Date(today); evStart.setHours(parseInt(tm[1], 10), parseInt(tm[2], 10), 0, 0);
          const evEnd   = new Date(today); evEnd.setHours(parseInt(tm[3], 10), parseInt(tm[4], 10), 0, 0);
          if (now < evStart) return t("statusUpcoming");
          if (now > evEnd)   return t("statusDone");
          return t("statusLive");
        }
      }
      // Tidak ada time_range → seharian live
      return t("statusLive");
    }

    return t("statusUpcoming");
  };

  const eventStatus = getEventStatus(agenda.date, agenda.end_date, agenda.time_range);
  const isLive = eventStatus === t("statusLive");
  const isFinished = eventStatus === t("statusDone");
  const isManualDokumentasi = agenda.type === 'dokumentasi';

  const items = translatedItems;
  const hasItems = items.length > 0;
  const hasRegistration = hasAnyFormQuestions(agenda.form_schema, items);

  const isNotYetOpen = isRegistrationNotYetOpenJakarta(agenda.registration_open_at);
  const isDeadlinePassed = isDeadlinePassedJakarta(agenda.deadline);

  const maxQuota = agenda.max_participants;
  const totalItemFilled = items.reduce((s, it) => s + (it.filled_count || 0), 0);
  const totalItemQuota = items.reduce(
    (s, it) => s + (typeof it.quota === "number" ? it.quota : 0),
    0
  );
  const hasUnlimitedItem = items.some((it) => it.quota == null);
  const isAllItemsFull =
    hasItems &&
    !hasUnlimitedItem &&
    items.every((it) => typeof it.quota === "number" && (it.filled_count || 0) >= it.quota);

  const isQuotaFull = hasItems
    ? isAllItemsFull
    : maxQuota !== null && maxQuota !== undefined && participantCount >= maxQuota;
  const remainingQuota = hasItems
    ? hasUnlimitedItem
      ? null
      : Math.max(0, totalItemQuota - totalItemFilled)
    : maxQuota !== null && maxQuota !== undefined
    ? Math.max(0, maxQuota - participantCount)
    : null;
  const effectiveParticipantCount = hasItems ? totalItemFilled : participantCount;
  const effectiveMaxQuota = hasItems ? (hasUnlimitedItem ? null : totalItemQuota) : maxQuota;

  const [myRegSummary, setMyRegSummary] = React.useState<{
    status: "accepted" | "pending" | "rejected";
    itemNames: string[];
  } | null>(null);

  React.useEffect(() => {
    if (!hasRegistration || !rawAgenda.id) return;
    let isMounted = true;
    const loadMyStatus = async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        const { data: ownApps } = await supabase
          .from("volunteer_applications")
          .select("status, item_name, created_at")
          .eq("agenda_id", rawAgenda.id)
          .eq("user_id", user.id)
          .order("created_at", { ascending: false });

        if (!isMounted || !Array.isArray(ownApps) || ownApps.length === 0) return;

        const activeApps = ownApps.filter((a) => a.status !== "rejected");
        const targetApps = activeApps.length > 0 ? activeApps : [ownApps[0]];
        const resolvedStatus: "accepted" | "pending" | "rejected" =
          activeApps.some((a) => a.status === "accepted")
            ? "accepted"
            : activeApps.length > 0
              ? "pending"
              : "rejected";
        const itemNames = Array.from(
          new Set(
            targetApps
              .map((a) => (typeof a.item_name === "string" ? a.item_name.trim() : ""))
              .filter(Boolean)
          )
        );
        setMyRegSummary({ status: resolvedStatus, itemNames });
      } catch {
        // Abaikan jika sesi offline/belum tersedia
      }
    };
    void loadMyStatus();
    return () => {
      isMounted = false;
    };
  }, [hasRegistration, rawAgenda.id]);

  const renderMyRegistrationPill = (onColoredBanner = false) => {
    if (!myRegSummary) return null;
    const isAcc = myRegSummary.status === "accepted";
    const isRej = myRegSummary.status === "rejected";
    const statusText = isAcc
      ? t("myRegAccepted")
      : isRej
        ? t("myRegRejected")
        : t("myRegPending");
    const itemsText =
      myRegSummary.itemNames.length > 0
        ? ` • ${myRegSummary.itemNames.join(", ")}`
        : "";
    const pillClass = onColoredBanner
      ? isRej
        ? "bg-rose-950/35 border-rose-200/40 text-white"
        : "bg-white/20 border-white/35 text-white"
      : isAcc
        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
        : isRej
          ? "bg-rose-50 border-rose-200 text-rose-800"
          : "bg-amber-50 border-amber-200 text-amber-900";
    const linkClass = onColoredBanner
      ? "underline underline-offset-2 font-extrabold hover:opacity-85 shrink-0 whitespace-nowrap"
      : "underline underline-offset-2 font-extrabold hover:opacity-80 shrink-0 whitespace-nowrap";

    return (
      <div
        className={`mt-1.5 inline-flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold max-w-full ${pillClass}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {isAcc ? (
            <FiCheckCircle size={12} className="shrink-0" />
          ) : isRej ? (
            <FiXCircle size={12} className="shrink-0" />
          ) : (
            <FiClock size={12} className="shrink-0" />
          )}
          <span className="break-words">
            {statusText}
            {itemsText}
          </span>
        </span>
        <Link
          href={`/${locale}/dashboard/kegiatan`}
          className={`${linkClass} inline-flex items-center gap-1`}
        >
          <span>{t("myRegViewDashboard")}</span>
          <FiArrowRight size={12} className="shrink-0" />
        </Link>
      </div>
    );
  };

  const [lightboxIndex, setLightboxIndex] = React.useState<number | null>(null);
  const [flipDirection, setFlipDirection] = React.useState<number>(1);
  const [isSelectionMode, setIsSelectionMode] = React.useState(false);
  const [selectedPhotos, setSelectedPhotos] = React.useState<Set<number>>(new Set());
  const [isDownloading, setIsDownloading] = React.useState(false);
  const { drivePhotoUrls, actualVideoUrls } = React.useMemo(() => {
    if (!agenda.video_url) return { drivePhotoUrls: [], actualVideoUrls: [] };
    const urls = agenda.video_url.split(/[\s,]+/).filter(Boolean);
    const drivePhotos: string[] = [];
    const videos: string[] = [];
    
    urls.forEach(url => {
      const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\//i);
      // We assume Google Drive links pasted here are photos as requested by user
      if (driveMatch && driveMatch[1]) {
        drivePhotos.push(`https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w1000`);
      } else {
        videos.push(url);
      }
    });
    
    return { drivePhotoUrls: drivePhotos, actualVideoUrls: videos };
  }, [agenda.video_url]);

  const validGallery = React.useMemo(() => {
    const baseGallery = agenda.gallery ? agenda.gallery.filter(Boolean).map(url => {
      const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\//i);
      if (driveMatch && driveMatch[1]) {
        return `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w1000`;
      }
      return url;
    }) : [];
    
    return [...baseGallery, ...drivePhotoUrls];
  }, [agenda.gallery, drivePhotoUrls]);

  const videoUrls = actualVideoUrls;

  const [currentBannerIndex, setCurrentBannerIndex] = React.useState(0);
  
  React.useEffect(() => {
    if (validGallery.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentBannerIndex((prev) => (prev + 1) % validGallery.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [validGallery]);

  const downloadImage = async (url: string, index: number) => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `Dokumentasi-${agenda.title.replace(/\s+/g, '-')}-${index + 1}.jpg`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('Download failed', err);
    }
  };

  const handleDownloadSelected = async () => {
    setIsDownloading(true);
    const urlsToDownload = Array.from(selectedPhotos).map(idx => validGallery[idx]);
    
    for (let i = 0; i < urlsToDownload.length; i++) {
      const url = urlsToDownload[i];
      const originalIndex = Array.from(selectedPhotos)[i];
      await downloadImage(url, originalIndex);
      if (i < urlsToDownload.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    
    setIsDownloading(false);
    setIsSelectionMode(false);
    setSelectedPhotos(new Set());
  };

  const handleDownloadAll = async () => {
    setIsDownloading(true);
    const gallery = validGallery;
    
    for (let i = 0; i < gallery.length; i++) {
      await downloadImage(gallery[i], i);
      if (i < gallery.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    
    setIsDownloading(false);
  };

  const toggleSelection = (idx: number) => {
    const newSet = new Set(selectedPhotos);
    if (newSet.has(idx)) newSet.delete(idx);
    else newSet.add(idx);
    setSelectedPhotos(newSet);
  };

  const handlePrev = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFlipDirection(-1);
    setLightboxIndex(prev => prev! > 0 ? prev! - 1 : validGallery.length - 1);
  };

  const handleNext = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFlipDirection(1);
    setLightboxIndex(prev => prev! < validGallery.length - 1 ? prev! + 1 : 0);
  };

  const renderVideo = (url: string) => {
    // YouTube
    const ytMatch = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
    if (ytMatch && ytMatch[1]) {
      return (
        <div className="aspect-video w-full rounded-xl overflow-hidden border border-outline-variant/30 bg-black">
          <iframe 
            className="w-full h-full"
            src={`https://www.youtube.com/embed/${ytMatch[1]}`} 
            title="YouTube video player" 
            frameBorder="0" 
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" 
            allowFullScreen
          ></iframe>
        </div>
      );
    }
    
    // Google Drive
    const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\//i);
    if (driveMatch && driveMatch[1]) {
      return (
        <div className="aspect-video w-full rounded-xl overflow-hidden border border-outline-variant/30 bg-black">
          <iframe 
            className="w-full h-full"
            src={`https://drive.google.com/file/d/${driveMatch[1]}/preview`} 
            title="Google Drive player" 
            frameBorder="0" 
            allow="autoplay; fullscreen"
          ></iframe>
        </div>
      );
    }

    // Instagram
    const igMatch = url.match(/instagram\.com\/(?:p|reel)\/([a-zA-Z0-9_-]+)/i);
    if (igMatch && igMatch[1]) {
      return (
        <div className="w-full sm:max-w-md mx-auto rounded-xl overflow-hidden border border-outline-variant/30 bg-white">
          <iframe 
            className="w-full h-[600px]"
            src={`https://www.instagram.com/p/${igMatch[1]}/embed`} 
            title="Instagram embed" 
            frameBorder="0" 
            scrolling="no" 
            allow="encrypted-media"
          ></iframe>
        </div>
      );
    }
    
    if (url.match(/\.(mp4|webm|ogg)$/i)) {
      return (
        <div className="aspect-video w-full rounded-xl overflow-hidden border border-outline-variant/30 bg-black">
          <video src={url} controls className="w-full h-full object-contain" />
        </div>
      );
    }
    
    const isDriveFolder = url.match(/^https?:\/\/drive\.google\.com\/drive\/folders\/([a-zA-Z0-9_-]+)/i);
    if (isDriveFolder && isDriveFolder[1]) {
      return (
        <GoogleDriveFolderCard key={url} url={url} folderId={isDriveFolder[1]} />
      );
    }

    const safeDocUrl = /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
    if (!safeDocUrl) return null;
    
    return (
      <div className="p-4 rounded-xl border border-outline-variant/30 bg-surface-variant/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 overflow-hidden w-full">
          <FiLink className="text-primary shrink-0" size={24} />
          <span className="truncate text-sm font-medium">{safeDocUrl}</span>
        </div>
        <a href={safeDocUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 px-4 py-2 bg-primary text-white text-xs font-bold rounded-lg hover:bg-primary/90 transition-colors w-full sm:w-auto text-center inline-flex items-center justify-center gap-1.5">
          <FiExternalLink size={14} /> {t("openDocumentationLink")}
        </a>
      </div>
    );
  };

  return (
    <div className="bg-[#f8f9fc] min-h-screen pt-24 sm:pt-28 md:pt-32 pb-28 lg:pb-20 font-sans overflow-x-hidden">
      
      {/* ── BACK BUTTON & TOP ACTIONS ───────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-5 md:px-8 mb-4 md:mb-6 flex items-center justify-between gap-3">
        <Link 
          href="/agenda" 
          onClick={handleBack}
          className="inline-flex items-center gap-2 text-on-surface-variant hover:text-primary transition-colors font-medium text-sm"
        >
          <FiArrowLeft /> {t("back")}
        </Link>
        <button
          type="button"
          onClick={handleShare}
          className="inline-flex items-center gap-2 px-4 py-2 bg-surface border border-outline-variant/30 text-on-surface-variant hover:text-primary hover:border-primary/40 rounded-full transition-all duration-200 shadow-sm text-sm font-semibold cursor-pointer active:scale-95"
        >
          <FiShare2 size={16} className="text-primary" /> {t("share")}
        </button>
      </section>

      {/* ── HERO SECTION ───────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-5 md:px-8 mb-6 md:mb-10">
        {(() => {
          const bannerSrc =
            validGallery.length > 0
              ? validGallery[currentBannerIndex]
              : getKegiatanPosterUrl(agenda.image_url, agenda.type, agenda.gallery);
          const isDefault = validGallery.length === 0 && isDefaultPosterPath(bannerSrc);
          const categoryLabel = dedupeCategoryLabel(agenda.category);

          const renderDateText = () => {
            if (agenda.type === "volunteer" && agenda.deadline) {
              return formatDeadlineWib(agenda.deadline, locale);
            }
            const startDate = agenda.date || agenda.deadline;
            if (!startDate) return "-";
            const startOpt: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
            const endOpt: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
            const localeCode =
              locale === "en" ? "en-GB" : locale === "ar" ? "ar-SA" : locale === "fr" ? "fr-FR" : locale === "ja" ? "ja-JP" : "id-ID";
            const startStr = new Date(startDate).toLocaleDateString(localeCode, startOpt);

            if (agenda.end_date && agenda.end_date !== agenda.date) {
              const dStart = new Date(startDate);
              const dEnd = new Date(agenda.end_date);
              if (dStart.getMonth() === dEnd.getMonth() && dStart.getFullYear() === dEnd.getFullYear()) {
                return `${dStart.getDate()} - ${dEnd.toLocaleDateString(localeCode, endOpt)}`;
              } else if (dStart.getFullYear() === dEnd.getFullYear()) {
                return `${dStart.getDate()} ${dStart.toLocaleDateString(localeCode, { month: "short" })} - ${dEnd.toLocaleDateString(localeCode, endOpt)}`;
              } else {
                return `${startStr} - ${dEnd.toLocaleDateString(localeCode, endOpt)}`;
              }
            }
            return startStr;
          };

          if (isDefault) {
            // Split hero layout agar tulisan judul tidak menabrak teks pada poster default SVG
            return (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
                className="rounded-2xl md:rounded-3xl overflow-hidden shadow-lg border border-outline-variant/20 bg-surface grid grid-cols-1 lg:grid-cols-12"
              >
                <div className={`lg:col-span-6 relative aspect-[16/9] w-full overflow-hidden ${getDefaultPosterBgClass(agenda.type)}`}>
                  <img
                    src={bannerSrc}
                    alt={agenda.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="lg:col-span-6 p-4 sm:p-7 md:p-9 flex flex-col justify-center bg-gradient-to-br from-[#0F2458] to-[#16337A] text-white min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    {categoryLabel && (
                      <span className="inline-block bg-white/15 backdrop-blur-sm border border-white/25 text-white text-[10px] md:text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider">
                        {categoryLabel}
                      </span>
                    )}
                    {(isFinished || isManualDokumentasi) && (
                      <span className="inline-block bg-gray-500 text-white text-[10px] md:text-xs font-bold px-3 py-1 rounded-full uppercase tracking-wider">
                        {t("statusDone")}
                      </span>
                    )}
                  </div>
                  <h1 className="text-lg sm:text-2xl md:text-3xl font-extrabold mb-3 sm:mb-4 leading-tight break-words">
                    {agenda.title}
                  </h1>
                  <div className="flex flex-col gap-2 text-xs md:text-sm text-white/90 font-medium">
                    <span className="flex items-start sm:items-center gap-2 min-w-0">
                      <FiCalendar className="text-[var(--color-secondary)] shrink-0 mt-0.5 sm:mt-0" size={16} />
                      <span className="min-w-0 break-words">{renderDateText()}</span>
                    </span>
                    {agenda.time_range && agenda.time_range !== "-" && (
                      <span className="flex items-start sm:items-center gap-2 min-w-0">
                        <FiClock className="text-[var(--color-secondary)] shrink-0 mt-0.5 sm:mt-0" size={16} />
                        <span className="min-w-0 break-words">
                          {locale === "en"
                            ? agenda.time_range.replace(/selesai/gi, "End").replace(/s\/d/gi, "to")
                            : agenda.time_range}
                        </span>
                      </span>
                    )}
                    {agenda.location && agenda.location !== "-" && (
                      <span className="flex items-start sm:items-center gap-2 min-w-0">
                        <FiMapPin className="text-[var(--color-secondary)] shrink-0 mt-0.5 sm:mt-0" size={16} />
                        <span className="min-w-0 break-words">{agenda.location}</span>
                      </span>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          }

          return (
            <motion.div
              initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}
              className="relative w-full aspect-[4/3] sm:aspect-[16/9] md:aspect-[21/8] min-h-[290px] sm:min-h-0 rounded-2xl md:rounded-3xl overflow-hidden shadow-lg border border-outline-variant/20 flex flex-col justify-end bg-surface-variant"
            >
              {/* Background Image Carousel */}
              <AnimatePresence mode="popLayout">
                <motion.img
                  key={`${currentBannerIndex}-${bannerSrc}`}
                  src={bannerSrc}
                  alt={agenda.title}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 1 }}
                  className="absolute inset-0 w-full h-full object-cover object-center"
                />
              </AnimatePresence>

              {/* Gradient Overlay for Text Readability */}
              <div className="absolute inset-0 bg-gradient-to-t from-primary/95 via-primary/60 to-transparent pointer-events-none"></div>

              {/* Hero Content */}
              <div className="relative z-10 p-4 md:p-8 text-white w-full">
                {categoryLabel && (
                  <span className="inline-block bg-surface/20 backdrop-blur-sm border border-white/30 text-white text-[10px] md:text-xs font-bold px-3 py-1 md:px-4 md:py-1.5 rounded-full uppercase tracking-wider mb-2 md:mb-4 shadow-sm">
                    {categoryLabel}
                  </span>
                )}
                {(isFinished || isManualDokumentasi) && (
                  <span className="inline-block ml-2 bg-gray-500 text-white text-[10px] md:text-xs font-bold px-3 py-1 md:px-4 md:py-1.5 rounded-full uppercase tracking-wider mb-2 md:mb-4 shadow-sm">
                    {t("statusDone")}
                  </span>
                )}

                <h1 className="text-xl sm:text-2xl md:text-4xl lg:text-5xl font-extrabold mb-2 md:mb-4 leading-tight">
                  {agenda.title}
                </h1>

                <div className="flex flex-col md:flex-row md:items-center gap-x-6 gap-y-1.5 md:gap-y-3 text-xs md:text-base text-white/90 font-medium">
                  <span className="flex items-center gap-2">
                    <FiCalendar className="text-[var(--color-secondary)] shrink-0" size={16} />
                    {renderDateText()}
                  </span>
                  {agenda.time_range && agenda.time_range !== "-" && (
                    <span className="flex items-center gap-2">
                      <FiClock className="text-[var(--color-secondary)] shrink-0" size={16} />
                      {locale === "en"
                        ? agenda.time_range.replace(/selesai/gi, "End").replace(/s\/d/gi, "to")
                        : agenda.time_range}
                    </span>
                  )}
                  {agenda.location && agenda.location !== "-" && (
                    <span className="flex items-center gap-2">
                      <FiMapPin className="text-[var(--color-secondary)] shrink-0" size={16} /> {agenda.location}
                    </span>
                  )}
                </div>
              </div>
            </motion.div>
          );
        })()}

        {/* ── LIVE BUTTON & ONLINE LINK (For Events & Lomba) ───────────────────── */}
        {(agenda.type === 'event' || agenda.type === 'lomba') && !isFinished && !isManualDokumentasi && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.3 }}
            className={`mt-4 md:mt-6 p-4 sm:p-5 md:p-6 rounded-2xl shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 border ${isLive ? 'bg-gradient-to-r from-red-500 to-red-600 border-red-400' : 'bg-surface border-outline-variant/30'}`}
          >
            <div className={`flex flex-col sm:flex-row sm:items-center gap-3 md:gap-4 w-full sm:w-auto min-w-0 ${isLive ? 'text-white' : 'text-on-surface'}`}>
              <div className="flex items-center gap-3 sm:contents">
                <div className={`w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center shrink-0 ${isLive ? 'bg-surface/20 animate-pulse' : 'bg-primary/10 text-primary'}`}>
                  {isLive || (!hasRegistration && agenda.online_link) ? <FiVideo size={20} /> : <FiClipboard size={20} />}
                </div>
                <h3 className="font-bold text-base md:text-lg sm:hidden leading-snug">
                  {isLive ? t("eventOngoing") : hasRegistration ? t("ticketRegistration") : t("attendanceInfo")}
                </h3>
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="hidden sm:block font-bold text-base md:text-lg">
                  {isLive ? t("eventOngoing") : hasRegistration ? t("ticketRegistration") : t("attendanceInfo")}
                </h3>
                <p className={`text-xs md:text-sm leading-relaxed ${isLive ? 'text-red-100' : 'text-on-surface-variant'}`}>
                  {hasRegistration 
                    ? t("descTicket")
                    : agenda.online_link 
                      ? t("descOnline") 
                      : t("descPublic")}
                </p>
                {hasRegistration && (
                   <p className={`text-xs pt-0.5 font-bold ${isQuotaFull || isDeadlinePassed ? 'text-red-500' : isNotYetOpen ? 'text-amber-600' : isLive ? 'text-white' : 'text-primary'}`}>
                     {isNotYetOpen
                       ? t("regNotOpenYet")
                       : isDeadlinePassed
                       ? t("regClosed")
                       : hasItems
                       ? `${items.length} ${t("competitionsCount")} • ${
                           effectiveMaxQuota !== null && effectiveMaxQuota !== undefined
                             ? isQuotaFull
                               ? t("quotaFull")
                               : `${t("remainingQuota")}: ${remainingQuota} ${t("of")} ${effectiveMaxQuota}`
                             : `${t("totalRegistrants")}: ${effectiveParticipantCount}`
                         }`
                       : effectiveMaxQuota !== null && effectiveMaxQuota !== undefined 
                         ? (isQuotaFull ? t("quotaFull") : `${t("remainingQuota")}: ${remainingQuota} ${t("of")} ${effectiveMaxQuota}`)
                         : t("unlimitedQuota")}
                     {!hasItems && !isNotYetOpen && !isDeadlinePassed && ` (${t("totalRegistrants")}: ${effectiveParticipantCount})`}
                   </p>
                )}
                {hasRegistration && agenda.registration_open_at && (
                  <p className={`text-xs font-medium flex flex-wrap items-center gap-x-1.5 ${isLive ? 'text-red-100' : 'text-on-surface-variant'}`}>
                    <span>{t("opensAt")}</span>
                    <strong className={`whitespace-nowrap ${isLive ? 'text-white' : 'text-on-surface'}`}>{formatDeadlineWib(agenda.registration_open_at, locale)}</strong>
                  </p>
                )}
                {hasRegistration && agenda.deadline && (
                  <p className={`text-xs font-medium flex flex-wrap items-center gap-x-1.5 ${isLive ? 'text-red-100' : 'text-on-surface-variant'}`}>
                    <span>{t("deadline")}</span>
                    <strong className={`whitespace-nowrap ${isLive ? 'text-white' : 'text-on-surface'}`}>{formatDeadlineWib(agenda.deadline, locale)}</strong>
                  </p>
                )}
                {hasRegistration && renderMyRegistrationPill(isLive)}
              </div>
            </div>
            
            <div className="flex flex-col sm:flex-row w-full sm:w-auto shrink-0 gap-3">
              {agenda.online_link && /^https?:\/\//i.test(agenda.online_link.trim()) && (
                <a 
                  href={agenda.online_link.trim()} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className={`w-full sm:w-auto px-6 py-3 font-extrabold rounded-xl shadow-md transition-all text-center flex items-center justify-center gap-2 text-sm whitespace-nowrap ${isLive ? 'bg-surface text-red-600 hover:bg-red-50 hover:scale-105' : 'bg-secondary text-white hover:bg-secondary/90'}`}
                >
                  {isLive ? t("enterLive") : t("onlineLink")} <FiExternalLink size={16} />
                </a>
              )}
              {hasRegistration && (
                <Link 
                  href={isQuotaFull || isDeadlinePassed || isNotYetOpen ? '#' : `/agenda/${agenda.slug || agenda.id}/apply`}
                  className={`w-full sm:w-auto px-6 py-3 font-extrabold rounded-xl shadow-md transition-all text-center flex items-center justify-center gap-2 text-sm whitespace-nowrap ${isQuotaFull || isDeadlinePassed || isNotYetOpen ? 'bg-surface-variant text-on-surface-variant cursor-not-allowed' : 'bg-primary text-white hover:bg-primary/90 hover:scale-105'}`}
                  onClick={(e) => (isQuotaFull || isDeadlinePassed || isNotYetOpen) && e.preventDefault()}
                >
                  {isNotYetOpen ? t("regNotOpenYet") : isDeadlinePassed ? t("regClosed") : isQuotaFull ? t("quotaFull") : t("registerNow")}
                </Link>
              )}
            </div>
          </motion.div>
        )}

        {/* ── APPLY BUTTON (For Volunteers) ───────────────────── */}
        {agenda.type === 'volunteer' && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.3 }}
            className={`mt-4 md:mt-6 p-4 sm:p-5 md:p-6 rounded-2xl shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 border bg-gradient-to-r from-emerald-500 to-emerald-600 border-emerald-400 text-white`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 md:gap-4 w-full sm:w-auto min-w-0">
              <div className="flex items-center gap-3 sm:contents">
                <div className={`w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center shrink-0 bg-surface/20 animate-pulse`}>
                  <FiExternalLink size={20} />
                </div>
                <h3 className="font-bold text-base md:text-lg sm:hidden leading-snug">
                  {isDeadlinePassed ? t("regClosed") : t("oprecOpen")}
                </h3>
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="hidden sm:block font-bold text-base md:text-lg">
                  {isDeadlinePassed ? t("regClosed") : t("oprecOpen")}
                </h3>
                <p className={`text-xs md:text-sm text-emerald-100 leading-relaxed`}>
                  {isDeadlinePassed ? t("oprecClosedDesc") : t("oprecDesc")}
                </p>
                <p className="text-xs pt-0.5 font-bold text-emerald-100">
                  {hasItems
                    ? `${items.length} ${t("positionsCount")} • ${
                        effectiveMaxQuota !== null && effectiveMaxQuota !== undefined
                          ? isQuotaFull
                            ? t("quotaFull")
                            : `${t("filledLabel")}: ${effectiveParticipantCount} ${t("of")} ${effectiveMaxQuota} (${t("remainingQuota")}: ${remainingQuota})`
                          : `${t("filledLabel")}: ${effectiveParticipantCount}`
                      }`
                    : effectiveMaxQuota !== null && effectiveMaxQuota !== undefined 
                      ? (isQuotaFull ? t("quotaFull") : `${t("remainingQuota")}: ${remainingQuota} ${t("of")} ${effectiveMaxQuota}`)
                      : t("unlimitedQuota")}
                  {!hasItems && ` (${t("totalRegistrants")}: ${effectiveParticipantCount})`}
                </p>
                {agenda.deadline && (
                  <p className="text-xs text-emerald-100 flex flex-wrap items-center gap-x-1.5">
                    <span>{t("deadline")}</span>
                    <strong className="text-white whitespace-nowrap">{formatDeadlineWib(agenda.deadline, locale)}</strong>
                  </p>
                )}
                {renderMyRegistrationPill(true)}
              </div>
            </div>
            
            <Link 
              href={isQuotaFull || isDeadlinePassed ? '#' : `/agenda/${agenda.slug || agenda.id}/apply`}
              className={`w-full sm:w-auto shrink-0 px-6 py-3 font-extrabold rounded-xl shadow-md transition-all text-center flex items-center justify-center gap-2 text-sm whitespace-nowrap ${isQuotaFull || isDeadlinePassed ? 'bg-white/30 text-white cursor-not-allowed' : 'bg-surface text-emerald-700 hover:bg-emerald-50 hover:scale-105'}`}
              onClick={(e) => (isQuotaFull || isDeadlinePassed) && e.preventDefault()}
            >
              {isDeadlinePassed ? t("regClosed") : isQuotaFull ? t("quotaFull") : t("registerNow")}
            </Link>
          </motion.div>
        )}

        {/* ── POSITIONS / COMPETITIONS BREAKDOWN CARDS ─────────── */}
        {hasItems && !isFinished && !isManualDokumentasi && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.35 }}
            className="mt-6 bg-surface rounded-2xl md:rounded-3xl p-4 sm:p-5 md:p-7 border border-outline-variant/30 shadow-sm space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg md:text-xl font-extrabold text-on-surface flex items-center gap-2">
                  <FiLayers className="text-primary shrink-0" />
                  <span>{agenda.type === "volunteer" ? t("positionsTitle") : t("competitionsTitle")}</span>
                </h3>
                <p className="text-xs md:text-sm text-on-surface-variant mt-0.5 leading-relaxed">
                  {agenda.type === "volunteer"
                    ? t("positionsSubtitle")
                    : agenda.allow_multiple_items !== false && items.length > 1
                    ? t("competitionsMultiSubtitle")
                    : t("competitionsSingleSubtitle")}
                </p>
              </div>
              {(agenda.type === "event" || agenda.type === "lomba") && agenda.allow_multiple_items !== false && items.length > 1 && !isNotYetOpen && !isDeadlinePassed && !isQuotaFull && (
                <Link
                  href={`/agenda/${agenda.slug || agenda.id}/apply`}
                  className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1.5 text-xs font-bold bg-primary/10 text-primary hover:bg-primary hover:text-white px-4 py-2.5 sm:py-2 rounded-xl transition-colors whitespace-nowrap"
                >
                  {t("registerMultiple")} <FiArrowRight size={14} />
                </Link>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
              {(() => {
                const translatedById = new Map(items.map((it) => [it.id, it]));
                const groups = groupAgendaItems(rawItems);
                return groups.map((group) => {
                  if (!group.isGrouped) {
                    const item = translatedById.get(group.variants[0].item.id) || group.variants[0].item;
                    const filled = item.filled_count || 0;
                    const hasQuota = typeof item.quota === "number";
                    const isItemFull = hasQuota && filled >= item.quota!;
                    const itemRemaining = hasQuota ? Math.max(0, item.quota! - filled) : null;
                    const pct =
                      hasQuota && item.quota! > 0
                        ? Math.min(100, Math.round((filled / item.quota!) * 100))
                        : 0;
                    const disabled = isItemFull || isDeadlinePassed || isNotYetOpen;

                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border p-4 md:p-5 flex flex-col justify-between gap-4 transition-all ${
                          disabled
                            ? "bg-surface-variant/20 border-outline-variant/30 opacity-80"
                            : "bg-background border-outline-variant/40 hover:border-primary/50 hover:shadow-md"
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="font-extrabold text-base text-on-surface leading-snug min-w-0 break-words">
                              {item.name}
                            </h4>
                            <span
                              className={`shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase ${
                                isItemFull
                                  ? "bg-rose-100 text-rose-700"
                                  : isNotYetOpen
                                  ? "bg-amber-100 text-amber-800"
                                  : isDeadlinePassed
                                  ? "bg-surface-variant text-on-surface-variant"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              {isItemFull
                                ? t("quotaFull")
                                : isNotYetOpen
                                ? t("regNotOpenYet")
                                : isDeadlinePassed
                                ? t("regClosed")
                                : hasQuota
                                ? `${t("remainingLabel")} ${itemRemaining}`
                                : t("openLabel")}
                            </span>
                          </div>

                          {(agenda.type === "event" || agenda.type === "lomba") && (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-primary/10 text-primary px-2.5 py-0.5 rounded-full">
                                {item.participant_type === "tim" ? (
                                  <>
                                    <FiUsers size={11} /> {t("teamType")}
                                  </>
                                ) : (
                                  <>
                                    <FiUser size={11} /> {t("individualType")}
                                  </>
                                )}
                              </span>
                              {(() => {
                                const safeRulebook = getSafeHttpsUrl(item.rulebook_url);
                                if (!safeRulebook) return null;
                                return (
                                  <a
                                    href={safeRulebook.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-secondary hover:underline"
                                  >
                                    <FiExternalLink size={11} /> {t("rulebook")}
                                  </a>
                                );
                              })()}
                            </div>
                          )}
                        </div>

                        <div className="space-y-3 pt-2 border-t border-outline-variant/20">
                          <div className="grid grid-cols-3 gap-2 text-center bg-surface rounded-xl p-2.5 border border-outline-variant/20">
                            <div>
                              <p className="text-[10px] text-on-surface-variant font-medium">
                                {agenda.type === "volunteer" ? t("neededLabel") : t("quotaLabel")}
                              </p>
                              <p className="text-sm font-extrabold text-on-surface">
                                {hasQuota ? item.quota : "∞"}
                              </p>
                            </div>
                            <div className="border-x border-outline-variant/20">
                              <p className="text-[10px] text-on-surface-variant font-medium">
                                {t("filledLabel")}
                              </p>
                              <p className="text-sm font-extrabold text-primary">{filled}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-on-surface-variant font-medium">
                                {t("remainingLabel")}
                              </p>
                              <p
                                className={`text-sm font-extrabold ${
                                  isItemFull ? "text-rose-600" : "text-emerald-600"
                                }`}
                              >
                                {hasQuota ? itemRemaining : "∞"}
                              </p>
                            </div>
                          </div>

                          {hasQuota && (
                            <div className="w-full h-2 rounded-full bg-surface-variant/50 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isItemFull
                                    ? "bg-rose-500"
                                    : pct >= 80
                                    ? "bg-amber-500"
                                    : "bg-emerald-500"
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}

                          <SlotBreakdownPanel
                            rules={item.quota_rules}
                            quota={item.quota}
                            counts={item.slot_counts}
                            extraDetails={item.slot_extra_details}
                            locale={locale}
                          />

                          <Link
                            href={disabled ? "#" : `/agenda/${agenda.slug || agenda.id}/apply?item=${item.id}`}
                            onClick={(e) => disabled && e.preventDefault()}
                            className={`w-full py-2.5 px-4 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                              disabled
                                ? "bg-surface-variant text-on-surface-variant cursor-not-allowed"
                                : "bg-primary text-white hover:bg-primary/90 shadow-xs"
                            }`}
                          >
                            {isItemFull
                              ? t("quotaFull")
                              : isNotYetOpen
                              ? t("regNotOpenYet")
                              : isDeadlinePassed
                              ? t("regClosed")
                              : agenda.type === "volunteer"
                              ? t("applyThisPosition")
                              : t("registerThisCompetition")}
                            {!disabled && <FiArrowRight size={13} />}
                          </Link>
                        </div>
                      </div>
                    );
                  }

                  const firstTr =
                    translatedById.get(group.variants[0].item.id) || group.variants[0].item;
                  const trSplit = splitItemVariantName(firstTr.name);
                  const groupTitle = trSplit.baseName || group.baseName;
                  const hasTotalQuota = group.totalQuota !== null;
                  const allGroupFull = group.variants.every((v) => {
                    const q = v.item.quota;
                    return typeof q === "number" && (v.item.filled_count || 0) >= q;
                  });
                  const totalRemaining = hasTotalQuota
                    ? Math.max(0, (group.totalQuota || 0) - group.totalFilled)
                    : null;
                  const totalPct =
                    hasTotalQuota && (group.totalQuota || 0) > 0
                      ? Math.min(100, Math.round((group.totalFilled / group.totalQuota!) * 100))
                      : 0;
                  const groupDisabled = allGroupFull || isDeadlinePassed || isNotYetOpen;

                  return (
                    <div
                      key={group.key}
                      className={`rounded-2xl border p-4 md:p-5 flex flex-col justify-between gap-4 transition-all ${
                        groupDisabled
                          ? "bg-surface-variant/20 border-outline-variant/30 opacity-80"
                          : "bg-background border-outline-variant/40 hover:border-primary/50 hover:shadow-md"
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="font-extrabold text-base text-on-surface leading-snug min-w-0 break-words">
                            {groupTitle}
                          </h4>
                          <span
                            className={`shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase ${
                              allGroupFull
                                ? "bg-rose-100 text-rose-700"
                                : isNotYetOpen
                                ? "bg-amber-100 text-amber-800"
                                : isDeadlinePassed
                                ? "bg-surface-variant text-on-surface-variant"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {allGroupFull
                              ? t("quotaFull")
                              : isNotYetOpen
                              ? t("regNotOpenYet")
                              : isDeadlinePassed
                              ? t("regClosed")
                              : hasTotalQuota
                              ? `${t("remainingLabel")} ${totalRemaining}`
                              : t("openLabel")}
                          </span>
                        </div>

                        {(agenda.type === "event" || agenda.type === "lomba") && (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-primary/10 text-primary px-2.5 py-0.5 rounded-full">
                              {firstTr.participant_type === "tim" ? (
                                <>
                                  <FiUsers size={11} /> {t("teamType")}
                                </>
                              ) : (
                                <>
                                  <FiUser size={11} /> {t("individualType")}
                                </>
                              )}
                            </span>
                            {(() => {
                              const safeRulebook = getSafeHttpsUrl(firstTr.rulebook_url);
                              if (!safeRulebook) return null;
                              return (
                                <a
                                  href={safeRulebook.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-secondary hover:underline"
                                >
                                  <FiExternalLink size={11} /> {t("rulebook")}
                                </a>
                              );
                            })()}
                          </div>
                        )}
                      </div>

                      <div className="space-y-3 pt-2 border-t border-outline-variant/20">
                        <div className="grid grid-cols-3 gap-2 text-center bg-surface rounded-xl p-2.5 border border-outline-variant/20">
                          <div>
                            <p className="text-[10px] text-on-surface-variant font-medium">
                              {agenda.type === "volunteer" ? t("neededLabel") : t("quotaLabel")}
                            </p>
                            <p className="text-sm font-extrabold text-on-surface">
                              {hasTotalQuota ? group.totalQuota : "∞"}
                            </p>
                          </div>
                          <div className="border-x border-outline-variant/20">
                            <p className="text-[10px] text-on-surface-variant font-medium">
                              {t("filledLabel")}
                            </p>
                            <p className="text-sm font-extrabold text-primary">{group.totalFilled}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-on-surface-variant font-medium">
                              {t("remainingLabel")}
                            </p>
                            <p
                              className={`text-sm font-extrabold ${
                                allGroupFull ? "text-rose-600" : "text-emerald-600"
                              }`}
                            >
                              {hasTotalQuota ? totalRemaining : "∞"}
                            </p>
                          </div>
                        </div>

                        {hasTotalQuota && (
                          <div className="w-full h-2 rounded-full bg-surface-variant/50 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                allGroupFull
                                  ? "bg-rose-500"
                                  : totalPct >= 80
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                              }`}
                              style={{ width: `${totalPct}%` }}
                            />
                          </div>
                        )}

                        <div className="space-y-1.5">
                          {group.variants.map((v) => {
                            const vTr = translatedById.get(v.item.id) || v.item;
                            const vLabel = localizeVariantLabel(
                              v.variantLabel,
                              locale,
                              splitItemVariantName(vTr.name).variantLabel
                            );
                            const vFilled = vTr.filled_count || 0;
                            const vHasQuota = typeof vTr.quota === "number";
                            const vFull = vHasQuota && vFilled >= vTr.quota!;
                            const vDisabled = vFull || isDeadlinePassed || isNotYetOpen;
                            const vRem = vHasQuota ? Math.max(0, vTr.quota! - vFilled) : null;

                            const hasVariantSlotRules = isSlotRulesActive(vTr.quota_rules);

                            return (
                              <div
                                key={vTr.id}
                                className={
                                  hasVariantSlotRules
                                    ? "rounded-xl border border-outline-variant/40 overflow-hidden bg-surface"
                                    : undefined
                                }
                              >
                                <Link
                                  href={vDisabled ? "#" : `/agenda/${agenda.slug || agenda.id}/apply?item=${vTr.id}`}
                                  onClick={(e) => vDisabled && e.preventDefault()}
                                  className={`w-full py-2 px-3 ${
                                    hasVariantSlotRules ? "rounded-none" : "rounded-xl shadow-xs"
                                  } text-xs font-bold flex items-center justify-between gap-2 transition-all ${
                                    vDisabled
                                      ? "bg-surface-variant text-on-surface-variant cursor-not-allowed opacity-70"
                                      : "bg-primary text-white hover:bg-primary/90"
                                  }`}
                                >
                                  <span className="truncate">{vLabel}</span>
                                  <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px]">
                                    <span>
                                      {vFull
                                        ? t("quotaFull")
                                        : vHasQuota
                                        ? `${vFilled}/${vTr.quota} (${t("remainingLabel")} ${vRem})`
                                        : `${vFilled} • ${t("openLabel")}`}
                                    </span>
                                    {!vDisabled && <FiArrowRight size={12} />}
                                  </span>
                                </Link>
                                {hasVariantSlotRules && (
                                  <SlotBreakdownPanel
                                    rules={vTr.quota_rules}
                                    quota={vTr.quota}
                                    counts={vTr.slot_counts}
                                    extraDetails={vTr.slot_extra_details}
                                    locale={locale}
                                    compact
                                    attached
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </motion.div>
        )}
      </section>

      {/* ── MAIN CONTENT ────────────────────────────────────────────── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-5 md:px-8 grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8 items-start">
        
        {/* Deskripsi & Dokumentasi */}
        <div className={`flex flex-col gap-6 md:gap-8 ${translatedSpeakers && translatedSpeakers.length > 0 ? "lg:col-span-2" : "lg:col-span-3"}`}>
          
          {translatedSpeakers && translatedSpeakers.length > 0 && (
            <div className="lg:hidden flex flex-col gap-4 mb-2">
              <span className="text-[10px] font-bold text-secondary uppercase tracking-wider block bg-secondary/10 w-fit px-3 py-1.5 rounded-full">{t("featuringSpeakers")}</span>
              {translatedSpeakers.map((speaker, idx) => (
                <div key={idx} className="bg-surface rounded-2xl md:rounded-3xl p-5 md:p-6 border border-outline-variant/30 shadow-sm flex flex-col sm:flex-row items-center sm:items-start gap-4 md:gap-6">
                  <div className="w-20 h-20 md:w-24 md:h-24 rounded-full bg-primary/10 flex items-center justify-center overflow-hidden shrink-0 border-2 border-primary/20">
                    <UserAvatar
                      src={speaker.photo}
                      alt={speaker.name}
                      size={96}
                      fallback={
                        <span className="text-2xl md:text-3xl font-black text-primary">
                          {speaker.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase()}
                        </span>
                      }
                    />
                  </div>
                  <div className="text-center sm:text-left flex-grow flex flex-col justify-center">
                    <h3 className="text-lg md:text-xl font-bold text-on-background mb-1">{speaker.name}</h3>
                    {speaker.role && (
                      <p className="text-sm text-on-surface-variant font-medium">{speaker.role}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Only show description box if it has meaningful content */}
          {agenda.description && agenda.description !== "-" && agenda.description !== "" && !agenda.description?.startsWith("Dokumentasi ") && (
            <div className="bg-surface rounded-2xl md:rounded-3xl p-5 md:p-8 border border-outline-variant/30 shadow-sm">
              <h3 className="text-lg md:text-xl font-bold text-on-background mb-4 md:mb-6 flex items-center gap-2">
                <FiInfo className="text-primary" size={20} /> {t("detailInfo")}
              </h3>
              
              <div className="text-on-surface-variant text-sm md:text-base leading-relaxed whitespace-pre-wrap break-words max-w-full overflow-hidden">
                {agenda.description}
              </div>
            </div>
          )}

          {/* Video Dokumentasi */}
          {videoUrls.length > 0 && (
            <div className="bg-surface rounded-2xl md:rounded-3xl p-5 md:p-8 border border-outline-variant/30 shadow-sm">
              <h3 className="text-lg md:text-xl font-bold text-on-background mb-4 md:mb-6 flex items-center gap-2">
                <FiVideo className="text-primary" size={20} /> {t("documentation")}
              </h3>
              <div className="flex flex-col gap-6">
                {videoUrls.map((vUrl, idx) => (
                  <div key={idx}>{renderVideo(vUrl)}</div>
                ))}
              </div>
            </div>
          )}

          {/* Galeri / Dokumentasi */}
          {validGallery.length > 0 && (
            <div className="bg-surface rounded-2xl md:rounded-3xl p-5 md:p-8 border border-outline-variant/30 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4 md:mb-6">
                <h3 className="text-lg md:text-xl font-bold text-on-background flex flex-wrap items-center gap-2">
                  <FiImage className="text-primary shrink-0" size={20} /> {t("activityDocumentation")}
                  <span className="text-sm font-normal text-on-surface-variant ml-0 sm:ml-2">{validGallery.length} {t("photos")}</span>
                </h3>

                <div className="flex items-center gap-2">
                  {isSelectionMode ? (
                    <>
                      <button onClick={() => { setIsSelectionMode(false); setSelectedPhotos(new Set()); }} className="text-xs md:text-sm font-semibold px-3 py-1.5 rounded-lg border border-outline-variant/50 hover:bg-surface-variant transition-colors">
                        {t("cancel")}
                      </button>
                      <button 
                        onClick={handleDownloadSelected}
                        disabled={selectedPhotos.size === 0 || isDownloading}
                        className="text-xs md:text-sm font-bold bg-primary text-white px-4 py-1.5 rounded-lg disabled:opacity-50 hover:bg-primary/90 transition-colors flex items-center gap-1.5"
                      >
                        {isDownloading ? (
                          <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin"></div> {t("downloading")}</>
                        ) : (
                          <><FiDownload size={14} /> {t("download")} ({selectedPhotos.size})</>
                        )}
                      </button>
                    </>
                  ) : (
                    <>
                      <button onClick={handleDownloadAll} disabled={isDownloading} className="text-xs md:text-sm font-semibold px-3 py-1.5 rounded-lg border border-outline-variant/50 hover:bg-surface-variant transition-colors flex items-center gap-1.5 disabled:opacity-50">
                        {isDownloading ? <div className="w-3 h-3 border-2 border-primary/40 border-t-primary rounded-full animate-spin"></div> : <FiDownload size={14} />} {t("all")}
                      </button>
                      <button onClick={() => setIsSelectionMode(true)} disabled={isDownloading} className="text-xs md:text-sm font-bold bg-secondary-container text-secondary px-3 py-1.5 rounded-lg hover:bg-secondary/20 transition-colors flex items-center gap-1.5 disabled:opacity-50">
                        <FiCheckSquare size={14} /> {t("select")}
                      </button>
                    </>
                  )}
                </div>
              </div>
              
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 gap-3 md:gap-4">
                {validGallery.slice(0, 6).map((imgUrl, idx) => {
                  const isLastItem = idx === 5;
                  const remainingCount = validGallery.length - 6;
                  const showOverlay = isLastItem && remainingCount > 0;
                  
                  return (
                    <div 
                      key={idx} 
                      onClick={() => {
                        if (isSelectionMode) toggleSelection(idx);
                        else setLightboxIndex(idx);
                      }}
                      className={`relative rounded-xl overflow-hidden shadow-sm border aspect-square bg-surface-variant cursor-pointer group transition-all duration-200 ${isSelectionMode && selectedPhotos.has(idx) ? 'border-primary ring-2 ring-primary ring-offset-1 scale-[0.96]' : 'border-outline-variant/20 hover:scale-[1.02]'}`}
                    >
                      <img src={imgUrl} alt={`Dokumentasi ${idx + 1}`} className="w-full h-full object-cover" />
                      
                      {/* +X Overlay */}
                      {showOverlay && !isSelectionMode && (
                        <div 
                          className="absolute inset-0 z-10 backdrop-blur-md flex items-center justify-center"
                          style={{ backgroundColor: 'rgba(0, 0, 0, 0.75)' }}
                        >
                          <span 
                            className="text-white text-4xl md:text-5xl font-black tracking-widest"
                            style={{ textShadow: '0 4px 12px rgba(0,0,0,0.8)' }}
                          >
                            +{remainingCount}
                          </span>
                        </div>
                      )}
                      
                      {/* Selection overlay */}
                      {isSelectionMode && (
                        <div className="absolute inset-0 bg-black/10 flex items-start justify-end p-2">
                          <div className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${selectedPhotos.has(idx) ? 'bg-primary border-primary text-white' : 'bg-white/70 border-white text-transparent'}`}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                          </div>
                        </div>
                      )}
                      
                      {/* Hover overlay for preview (only if not selecting and not overlay) */}
                      {!isSelectionMode && !showOverlay && (
                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors duration-200 flex items-center justify-center">
                          <div className="w-10 h-10 bg-white/20 backdrop-blur-sm rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity transform scale-75 group-hover:scale-100">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Feedback & Rating Kegiatan */}
          <AgendaFeedbackSection
            agendaId={agenda.id}
            agendaTitle={agenda.title}
            agendaType={rawAgenda.type}
            isFeedbackOpen={isAgendaFeedbackWindowOpen(rawAgenda)}
            returnPath={`/agenda/${rawAgenda.slug || rawAgenda.id}`}
          />

          {/* Social Share Bottom */}
          <div className="p-6 sm:p-8 bg-surface rounded-2xl md:rounded-3xl flex flex-col md:flex-row items-center justify-between gap-6 border border-outline-variant/30 shadow-sm relative overflow-hidden">
            <div className="absolute top-0 right-0 w-32 h-32 bg-[var(--color-primary)]/5 rounded-bl-full pointer-events-none -z-0"></div>
            <div className="flex flex-col z-10 text-center md:text-left">
              <span className="font-extrabold text-lg text-on-background">{t("shareTitle")}</span>
              <span className="text-sm text-on-surface-variant mt-0.5">{t("shareDesc")}</span>
            </div>
            <div className="flex flex-wrap items-center justify-center md:justify-end gap-3 z-10 w-full md:w-auto">
              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`${t("shareText", { title: agenda.title })}\n${shareUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-3 bg-[#25D366] text-white rounded-xl font-bold shadow-md hover:-translate-y-0.5 hover:shadow-lg hover:bg-[#20ba59] transition-all duration-300 shrink-0 cursor-pointer active:scale-95 text-sm whitespace-nowrap"
              >
                <SiWhatsapp size={18} /> WhatsApp
              </a>
              <button
                type="button"
                onClick={handleShare}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-3 bg-[var(--color-primary)] text-white rounded-xl font-bold shadow-md hover:-translate-y-0.5 hover:shadow-lg hover:bg-blue-800 transition-all duration-300 shrink-0 cursor-pointer active:scale-95 text-sm whitespace-nowrap"
              >
                <FiShare2 size={18} /> {t("shareNow")}
              </button>
            </div>
          </div>

        </div>

        {/* Sidebar / Speaker Card (Desktop) */}
        {translatedSpeakers && translatedSpeakers.length > 0 && (
          <div className="hidden lg:flex flex-col gap-6 lg:col-span-1">
            <div className="flex flex-col gap-4">
              <span className="text-[10px] font-bold text-secondary uppercase tracking-wider bg-secondary/10 px-3 py-1.5 rounded-full w-fit">{t("featuringSpeakers")}</span>
              {translatedSpeakers.map((speaker, idx) => (
                <div key={idx} className="bg-surface rounded-2xl p-6 border border-outline-variant/30 shadow-sm flex flex-col items-center text-center transition-all hover:border-primary/30">
                  <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center overflow-hidden mb-3 border-2 border-primary/20 shadow-sm">
                    <UserAvatar
                      src={speaker.photo}
                      alt={speaker.name}
                      size={80}
                      fallback={
                        <span className="text-2xl font-black text-primary">
                          {speaker.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase()}
                        </span>
                      }
                    />
                  </div>
                  <h3 className="text-base font-bold text-on-background mb-1">{speaker.name}</h3>
                  {speaker.role && (
                    <p className="text-xs text-on-surface-variant font-medium leading-relaxed">{speaker.role}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ── LIGHTBOX MODAL ────────────────────────────────────────── */}
      {lightboxIndex !== null && validGallery.length > 0 && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-black/95 backdrop-blur-xl">
          
          {/* Header Bar */}
          <div className="w-full flex justify-between items-center px-4 md:px-8 py-4 z-20 shrink-0 bg-gradient-to-b from-black/80 to-transparent">
            {/* Counter */}
            <div className="text-white/90 font-medium text-sm md:text-base tracking-widest bg-white/10 px-4 py-1.5 rounded-full">
              {lightboxIndex + 1} / {validGallery.length}
            </div>
            
            {/* Actions */}
            <div className="flex items-center gap-2 md:gap-4">
              <button 
                onClick={() => downloadImage(validGallery[lightboxIndex], lightboxIndex)}
                className="flex items-center gap-2 hover:bg-white/20 text-white px-3 md:px-4 py-2 rounded-lg transition-colors font-semibold"
                title={t("download")}
              >
                <FiDownload size={20} /> <span className="hidden sm:inline">{t("download")}</span>
              </button>
              <div className="w-px h-6 bg-white/20 hidden md:block"></div>
              <button 
                onClick={() => setLightboxIndex(null)}
                className="text-white/70 hover:text-white p-2 rounded-lg hover:bg-white/20 transition-colors"
              >
                <FiX size={28} />
              </button>
            </div>
          </div>
          
          {/* Main Image Area */}
          <div 
            className="relative w-full flex-grow flex items-center justify-center cursor-pointer overflow-hidden px-4 md:px-12"
            onClick={handleNext}
            style={{ perspective: "1200px" }}
          >
            <button 
              onClick={(e) => { e.stopPropagation(); handlePrev(); }}
              className="absolute left-2 md:left-6 top-1/2 -translate-y-1/2 text-white/40 hover:text-white p-3 hover:bg-white/10 rounded-full transition-colors hidden sm:block z-10"
            >
              <FiChevronLeft size={48} />
            </button>
            
            <button 
              onClick={(e) => { e.stopPropagation(); handleNext(); }}
              className="absolute right-2 md:right-6 top-1/2 -translate-y-1/2 text-white/40 hover:text-white p-3 hover:bg-white/10 rounded-full transition-colors hidden sm:block z-10"
            >
              <FiChevronRight size={48} />
            </button>

            <AnimatePresence mode="wait">
              <motion.div
                key={lightboxIndex}
                initial={{ rotateY: 90 * flipDirection, opacity: 0, scale: 0.8 }}
                animate={{ rotateY: 0, opacity: 1, scale: 1 }}
                exit={{ rotateY: -90 * flipDirection, opacity: 0, scale: 0.8 }}
                transition={{ duration: 0.4, ease: "easeInOut" }}
                drag="x"
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={1}
                onDragEnd={(e, { offset }) => {
                  e.stopPropagation();
                  if (offset.x < -50) handleNext();
                  else if (offset.x > 50) handlePrev();
                }}
                className="flex items-center justify-center cursor-grab active:cursor-grabbing w-full h-full p-4"
                style={{ transformStyle: "preserve-3d", backfaceVisibility: "hidden" }}
                onClick={(e) => e.stopPropagation()} 
              >
                <img 
                  src={validGallery[lightboxIndex]} 
                  alt={`Preview ${lightboxIndex + 1}`} 
                  className="w-auto h-auto object-contain drop-shadow-2xl pointer-events-none rounded-xl border border-white/10 bg-black/20" 
                  style={{ maxWidth: '80vw', maxHeight: '65vh' }}
                  draggable={false}
                />
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Thumbnail Strip (Bottom) */}
          <div className="w-full h-24 md:h-32 bg-black/60 border-t border-white/5 flex items-center overflow-x-auto shrink-0 z-20 px-2 md:px-6 hide-scrollbar py-3" style={{ scrollbarWidth: 'none' }}>
            <div className="flex gap-2 md:gap-3 mx-auto px-2">
              {validGallery.map((imgUrl, idx) => (
                <button
                  key={idx}
                  onClick={(e) => { e.stopPropagation(); setLightboxIndex(idx); }}
                  className={`relative shrink-0 h-16 md:h-20 snap-center rounded-lg overflow-hidden transition-all duration-300 ${idx === lightboxIndex ? 'border-2 border-primary ring-2 ring-primary ring-offset-2 ring-offset-black scale-105 z-10 brightness-110 shadow-lg shadow-primary/20' : 'border border-white/10 opacity-40 hover:opacity-100 hover:scale-100'}`}
                  style={{ aspectRatio: '16/10' }}
                >
                  <img src={imgUrl} alt={`Thumb ${idx + 1}`} className="w-full h-full object-cover pointer-events-none" />
                </button>
              ))}
            </div>
          </div>
          
        </div>
      )}
    </div>
  );
}

export default function AgendaDetailClient({ agenda, participantCount = 0 }: { agenda: AgendaKegiatan, participantCount?: number }) {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-background text-primary font-bold">Memuat...</div>}>
      <AgendaDetailClientContent agenda={agenda} participantCount={participantCount} />
    </Suspense>
  );
}
