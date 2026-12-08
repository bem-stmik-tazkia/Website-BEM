"use client";

import React, { useState, useEffect } from "react";
import { useRouter, Link } from "@/i18n/routing";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  FiArrowLeft,
  FiSave,
  FiSend,
  FiAlertCircle,
  FiCheckCircle,
  FiEye,
  FiEdit3,
  FiImage,
  FiTag,
  FiInfo,
  FiHelpCircle,
} from "react-icons/fi";
import { createClient } from "@/utils/supabase/client";
import { useToast } from "@/components/ui/Toast";
import ImageUpload from "@/components/ui/ImageUpload";
import { ArticleItem } from "./ArticleCard";
import UnsavedChangesModal from "./UnsavedChangesModal";
import { notifyArticleSubmitted, notifyArticleModerated } from "@/actions/telegram-notifications";
import { notifyDiscordArticlePublished } from "@/actions/discord-notifications";
import { cleanupReplacedArticleImagesAction } from "@/actions/article";
import { revalidateArtikelModerationAction } from "@/app/(internal)/admin/artikel/actions";
import { clearPublicLatestDatesCache } from "@/lib/public-update-cache";
import dynamic from "next/dynamic";
import "react-quill-new/dist/quill.snow.css";
import DOMPurify from "isomorphic-dompurify";
import { processQuillHtml } from "@/utils/quill";

const ReactQuill = dynamic(() => import("react-quill-new"), {
  ssr: false,
  loading: () => <p className="text-sm text-on-surface-variant p-4">Memuat editor...</p>,
});

const QUILL_MODULES = {
  toolbar: [
    [{ header: [1, 2, 3, false] }],
    ["bold", "italic", "underline", "strike"],
    [{ list: "ordered" }, { list: "bullet" }],
    [{ align: [] }],
    ["link"],
    ["clean"],
  ],
};

const CATEGORIES = [
  "Opini & Esai",
  "Teknologi & AI",
  "Akademik & Riset",
  "Prestasi Mahasiswa",
  "Kegiatan Kampus",
  "Tips & Karir",
  "Seni & Budaya",
  "Lainnya",
];

const RESERVED_SLUGS = ["baru", "edit", "admin", "api", "login", "masuk", "dashboard"];

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 70)
    .replace(/^-+|-+$/g, "");
}

interface ArticleFormProps {
  initialData?: ArticleItem | null;
  mode: "new" | "edit" | "revision";
}

export default function ArticleForm({ initialData, mode }: ArticleFormProps) {
  const router = useRouter();
  const { toast } = useToast();
  const t = useTranslations("ArticlePortal");
  const supabase = createClient();

  const isNew = mode === "new";
  const isRevision = mode === "revision";
  const isEdit = mode === "edit";

  const [title, setTitle] = useState(initialData?.title || "");
  const [slug, setSlug] = useState(initialData?.slug || "");
  const [slugManual, setSlugManual] = useState(Boolean(initialData?.slug));
  const [category] = useState(initialData?.category || "Artikel");
  const [coverUrl, setCoverUrl] = useState(initialData?.cover_url || "");
  const [content, setContent] = useState(initialData?.content || "");
  const [activeTab, setActiveTab] = useState<"write" | "preview">("write");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const searchParams = useSearchParams();
  const fromParam = searchParams ? searchParams.get("from") : null;
  const isFromAdmin = fromParam === "admin" || isAdmin;
  const returnUrl = isFromAdmin ? "/admin/artikel" : "/dashboard/artikel";

  const navigateTo = (url: string) => {
    if (url.startsWith("/admin")) {
      window.location.href = url;
    } else {
      router.push(url);
    }
  };

  // State untuk popup konfirmasi draf belum disimpan
  const [pendingTargetUrl, setPendingTargetUrl] = useState<string | null>(null);
  const [showLeaveModal, setShowLeaveModal] = useState(false);

  // Kunci penyimpanan draf di browser (agar tidak hilang saat ganti bahasa atau refresh)
  const DRAFT_STORAGE_KEY = isNew ? "bem_article_draft_new" : `bem_article_draft_${initialData?.id || "edit"}`;

  // Pulihkan draf dari localStorage saat komponen dimuat
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.title && !initialData?.title) setTitle(parsed.title);
        if (parsed.content && !initialData?.content) setContent(parsed.content);
        if (parsed.coverUrl && !initialData?.cover_url) setCoverUrl(parsed.coverUrl);
      }
    } catch (e) {
      console.warn("[ArticleForm] Gagal memulihkan draf lokal:", e);
    }
  }, [DRAFT_STORAGE_KEY, initialData]);

  // Simpan otomatis ke localStorage saat user mengetik
  useEffect(() => {
    if (typeof window === "undefined" || isSubmitting) return;
    if (title.trim() || content.trim() || coverUrl.trim()) {
      try {
        localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            title,
            content,
            coverUrl,
            savedAt: Date.now(),
          })
        );
      } catch (e) {
        console.warn("[ArticleForm] Gagal menyimpan draf lokal:", e);
      }
    }
  }, [title, content, coverUrl, isSubmitting, DRAFT_STORAGE_KEY]);

  // Periksa apakah user yang sedang aktif memiliki role admin
  useEffect(() => {
    async function checkAdminStatus() {
      try {
        const { data } = await supabase.rpc("is_admin");
        if (data) setIsAdmin(true);
      } catch {
        // Bukan admin
      }
    }
    checkAdminStatus();
  }, [supabase]);

  // Cek apakah form memiliki data tulisan yang belum disimpan (Dirty state)
  const isCleanContentEmpty = !content || content === "<p><br></p>" || !content.replace(/<[^>]*>?/gm, "").trim();
  const normalizedContent = isCleanContentEmpty ? "" : content.trim();
  const initialNormalizedContent = (!initialData?.content || initialData.content === "<p><br></p>" || !initialData.content.replace(/<[^>]*>?/gm, "").trim()) ? "" : initialData.content.trim();

  const isCoverValid = coverUrl.trim().length > 0;
  const isDirty = (
    !isSubmitted &&
    !isSubmitting &&
    (
      title.trim() !== (initialData?.title || "").trim() ||
      normalizedContent !== initialNormalizedContent ||
      coverUrl.trim() !== (initialData?.cover_url || "").trim()
    ) &&
    (title.trim().length > 0 || normalizedContent.length > 0 || coverUrl.trim().length > 0)
  );

  // 1. Guard penutupan tab atau reload browser (F5 / tutup tab browser)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty && !isSubmitting) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty, isSubmitting]);

  // 2. Guard navigasi in-app (intersepsi klik tautan navbar, logo, atau link lain)
  useEffect(() => {
    if (!isDirty || isSubmitting) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest("a[href]");
      if (!anchor) return;
      const href = (anchor as HTMLAnchorElement).href;
      if (!href || href === window.location.href || href.startsWith("javascript:") || href.startsWith("#")) return;

      e.preventDefault();
      e.stopPropagation();

      setPendingTargetUrl(href);
      setShowLeaveModal(true);
    };

    document.addEventListener("click", handleLinkClick, true);
    return () => document.removeEventListener("click", handleLinkClick, true);
  }, [isDirty, isSubmitting]);

  // 3. Guard tombol Back browser
  useEffect(() => {
    if (!isDirty || isSubmitting) return;

    window.history.pushState(null, "", window.location.href);

    const handlePopState = (e: PopStateEvent) => {
      e.preventDefault();
      window.history.pushState(null, "", window.location.href);
      setPendingTargetUrl(returnUrl);
      setShowLeaveModal(true);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isDirty, isSubmitting, returnUrl]);

  const handleStay = () => {
    setPendingTargetUrl(null);
    setShowLeaveModal(false);
  };

  const handleLeave = () => {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {}
    setIsSubmitting(true);
    setShowLeaveModal(false);

    const dest = pendingTargetUrl || returnUrl;
    navigateTo(dest);
  };

  // Auto-generate slug dari judul jika belum manual diubah
  useEffect(() => {
    if (!slugManual && isNew) {
      setSlug(slugify(title));
    }
  }, [title, slugManual, isNew]);

  // Perhitungan karakter dan kata (menghapus tag HTML agar akurat)
  const titleLen = title.trim().length;
  const strippedContent = content
    .replace(/<[^>]*>?/gm, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\u00A0/g, " ")
    .trim();
  const contentLen = strippedContent.length;
  const wordCount = strippedContent ? strippedContent.split(/\s+/).filter(Boolean).length : 0;
  const readingTime = Math.max(1, Math.ceil(wordCount / 200));

  // Validasi form
  const isTitleValid = titleLen >= 10 && titleLen <= 120;
  const isContentValid = contentLen >= 300 && contentLen <= 20000;
  const isSlugValid =
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) &&
    slug.length <= 80 &&
    !RESERVED_SLUGS.includes(slug);

  const handleSubmit = async (targetStatus: "draft" | "pending" | "published") => {
    setErrorMessage(null);

    // Validasi untuk pengajuan review atau terbit langsung
    if (targetStatus === "pending" || targetStatus === "published") {
      if (!isTitleValid) {
        setErrorMessage(t("errTitle"));
        return;
      }
      if (!coverUrl.trim()) {
        setErrorMessage(t("errCover"));
        return;
      }
      if (isEdit && !isSlugValid) {
        setErrorMessage("Slug hanya boleh berupa huruf kecil, angka, dan tanda hubung (-), maksimal 80 karakter.");
        return;
      }
      if (!isContentValid) {
        setErrorMessage(t("errContent", { len: contentLen }));
        const el = document.getElementById("field-content");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    } else {
      // Validasi minimal untuk draft
      if (titleLen === 0) {
        setErrorMessage(t("errDraftTitle"));
        return;
      }
    }

    // Keamanan Berlapis: Hanya admin yang berhak mempublikasikan artikel secara langsung
    const effectiveStatus: "draft" | "pending" | "published" =
      (!isAdmin && targetStatus === "published") ? "pending" : targetStatus;

    try {
      setIsSubmitting(true);
      const { data: { user }, error: authError } = await supabase.auth.getUser();

      if (authError || !user) {
        toast(t("sessionExpired"), "error");
        const nextUrl = typeof window !== "undefined" ? encodeURIComponent(window.location.pathname) : "";
        window.location.assign(nextUrl ? `/masuk?next=${nextUrl}` : "/masuk");
        return;
      }

      const cleanedContent = processQuillHtml(content).trim();

      if (isRevision && initialData) {
        // Alur Pengajuan Revisi Artikel Tayang (Tabel article_revisions)
        const { error: revError } = await supabase
          .from("article_revisions")
          .insert({
            article_id: initialData.id,
            author_id: user.id,
            title: title.trim(),
            content: cleanedContent,
            cover_url: coverUrl || null,
            category: category,
            status: effectiveStatus === "published" ? "pending" : effectiveStatus,
            submitted_at: new Date().toISOString(),
          });

        if (revError) throw revError;

        // Notifikasi Telegram pengajuan revisi artikel
        if (targetStatus === "pending") {
          notifyArticleSubmitted({
            title: title.trim(),
            category,
            authorName: user.user_metadata?.full_name || user.email,
            authorEmail: user.email,
            isRevision: true,
            slug: initialData.slug,
          }).catch((err) => console.warn("[Telegram] Gagal kirim notif revisi:", err));
        }

        setIsSubmitted(true);
        cleanupReplacedArticleImagesAction([
          initialData.cover_url,
          initialData.content,
        ]).catch(() => {});
        try { localStorage.removeItem(DRAFT_STORAGE_KEY); } catch {}
        toast(targetStatus === "pending" ? t("toastRevisionSubmitted") : t("toastDraftSaved"), "success");
        navigateTo(returnUrl);
      } else if (isEdit && initialData) {
        // Alur Update Artikel Draf atau Rejected
        const updatePayload: Record<string, any> = {
          title: title.trim(),
          content: cleanedContent,
          cover_url: coverUrl || null,
          category: category,
          status: effectiveStatus,
          updated_at: new Date().toISOString(),
        };

        const wasPreviouslyPublished = Boolean(initialData.published_at);

        if (effectiveStatus === "published") {
          if (!wasPreviouslyPublished) {
            updatePayload.published_at = new Date().toISOString();
          }
          updatePayload.review_note = null;
        } else if (targetStatus === "pending") {
          updatePayload.submitted_at = new Date().toISOString();
          updatePayload.review_note = null;
        }

        // Slug hanya bisa diedit jika draf/rejected
        if (slug) {
          updatePayload.slug = slug.trim();
        }

        const { error: updateError } = await supabase
          .from("articles")
          .update(updatePayload)
          .eq("id", initialData.id)
          .eq("author_id", user.id);

        if (updateError) throw updateError;

        // Notifikasi pengajuan atau publikasi langsung (lewati jika artikel sudah pernah tayang lalu ditarik & diedit ulang)
        if (targetStatus === "pending" && !wasPreviouslyPublished) {
          notifyArticleSubmitted({
            title: title.trim(),
            category,
            authorName: user.user_metadata?.full_name || user.email,
            authorEmail: user.email,
            isRevision: false,
            slug: slug.trim() || initialData.slug,
          }).catch((err) => console.warn("[Telegram] Gagal kirim notif pengajuan:", err));
        } else if (effectiveStatus === "published" && initialData.status !== "published") {
          const finalSlug = slug.trim() || initialData.slug;
          await revalidateArtikelModerationAction(finalSlug).catch(() => {});
          clearPublicLatestDatesCache();

          if (!wasPreviouslyPublished) {
            notifyArticleModerated({
              title: title.trim(),
              action: "approved",
              category,
              authorName: user.user_metadata?.full_name || user.email,
              slug: finalSlug,
            }).catch((err) => console.warn("[Telegram] Gagal kirim notif terbit admin:", err));

            notifyDiscordArticlePublished({
              title: title.trim(),
              category,
              authorName: user.user_metadata?.full_name || user.email,
              slug: finalSlug,
              coverUrl: coverUrl || undefined,
            }).catch((err) => console.warn("[Discord] Gagal kirim notif artikel tayang:", err));
          }
        }

        setIsSubmitted(true);
        cleanupReplacedArticleImagesAction([
          initialData.cover_url,
          initialData.content,
        ]).catch(() => {});
        try { localStorage.removeItem(DRAFT_STORAGE_KEY); } catch {}
        toast(targetStatus === "published" ? t("toastDirectPublished") : targetStatus === "pending" ? t("toastSubmitted") : t("toastDraftSaved"), "success");
        navigateTo(isFromAdmin ? (targetStatus === "draft" ? "/admin/artikel?tab=draft" : "/admin/artikel") : (targetStatus === "published" ? "/admin/artikel" : "/dashboard/artikel"));
      } else {
        // Alur Buat Artikel Baru
        const baseSlug = slugify(title);
        const randomSuffix = Math.random().toString(36).substring(2, 8);
        const finalSlug = baseSlug ? `${baseSlug}-${randomSuffix}` : `artikel-${randomSuffix}`;

        const insertPayload: Record<string, any> = {
          author_id: user.id,
          title: title.trim(),
          slug: finalSlug,
          content: cleanedContent,
          cover_url: coverUrl || null,
          category: category,
          status: effectiveStatus,
          submitted_at: effectiveStatus === "pending" ? new Date().toISOString() : null,
        };

        if (effectiveStatus === "published") {
          insertPayload.published_at = new Date().toISOString();
        }

        const { error: insertError } = await supabase
          .from("articles")
          .insert(insertPayload);

        if (insertError) throw insertError;

        // Notifikasi Telegram & Discord
        if (targetStatus === "pending") {
          notifyArticleSubmitted({
            title: title.trim(),
            category,
            authorName: user.user_metadata?.full_name || user.email,
            authorEmail: user.email,
            isRevision: false,
            slug: finalSlug,
          }).catch((err) => console.warn("[Telegram] Gagal kirim notif pengajuan baru:", err));
        } else if (effectiveStatus === "published") {
          await revalidateArtikelModerationAction(finalSlug).catch(() => {});
          clearPublicLatestDatesCache();
          notifyArticleModerated({
            title: title.trim(),
            action: "approved",
            category,
            authorName: user.user_metadata?.full_name || user.email,
            slug: finalSlug,
          }).catch((err) => console.warn("[Telegram] Gagal kirim notif terbit admin:", err));

          notifyDiscordArticlePublished({
            title: title.trim(),
            category,
            authorName: user.user_metadata?.full_name || user.email,
            slug: finalSlug,
            coverUrl: coverUrl || undefined,
          }).catch((err) => console.warn("[Discord] Gagal kirim notif terbit admin:", err));
        }

        setIsSubmitted(true);
        try { localStorage.removeItem(DRAFT_STORAGE_KEY); } catch {}
        toast(targetStatus === "published" ? t("toastDirectPublished") : targetStatus === "pending" ? t("toastSubmitted") : t("toastDraftSaved"), "success");
        navigateTo(isFromAdmin ? (targetStatus === "draft" ? "/admin/artikel?tab=draft" : "/admin/artikel") : (targetStatus === "published" ? "/admin/artikel" : "/dashboard/artikel"));
      }
    } catch (err: any) {
      setIsSubmitting(false);
      setIsSubmitted(false);
      console.error("[ArticleForm] Submit error:", err);
      const msg = err.message || "Terjadi kesalahan saat menyimpan artikel.";

      let userFriendlyMsg = msg;
      // Tangani pesan kuota dari PostgreSQL trigger
      if (msg.includes("10 draft") || msg.includes("10 draf")) {
        userFriendlyMsg = "Anda telah mencapai batas maksimal 10 draf. Harap ajukan atau hapus draf yang ada.";
      } else if (msg.includes("3 pengajuan")) {
        userFriendlyMsg = "Anda telah memiliki 3 artikel yang sedang menunggu moderasi. Mohon tunggu proses review admin selesai.";
      } else if (msg.includes("5 pengajuan") || msg.includes("harian")) {
        userFriendlyMsg = "Kuota harian Anda telah mencapai batas maksimal (5 pengajuan per hari). Silakan coba lagi besok.";
      } else if (msg.includes("duplicate key") || msg.includes("articles_slug_key")) {
        userFriendlyMsg = "Tautan artikel ini sudah ada atau sedang digunakan. Silakan sesuaikan sedikit judul artikel.";
      } else if (msg.includes("slug_fmt")) {
        userFriendlyMsg = "Format tautan otomatis artikel terlalu panjang atau mengandung karakter yang tidak didukung.";
      }

      setErrorMessage(userFriendlyMsg);
      toast(userFriendlyMsg, "error");

      // Auto scroll ke banner error agar pengguna langsung melihat pesan penyebab kegagalan
      setTimeout(() => {
        const errorEl = document.getElementById("form-error-banner");
        if (errorEl) {
          errorEl.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }, 50);
    }
  };

  return (
    <div className="max-w-4xl mx-auto pb-16">
      {/* Top Navigation */}
      <div className="flex items-center justify-between gap-4 mb-6">
        <button
          type="button"
          onClick={() => {
            if (isDirty) {
              setPendingTargetUrl(returnUrl);
              setShowLeaveModal(true);
            } else {
              navigateTo(returnUrl);
            }
          }}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-on-surface-variant hover:text-primary transition-colors cursor-pointer"
        >
          <FiArrowLeft size={16} />
          <span>{isFromAdmin ? t("backToAdmin") : t("backToDashboard")}</span>
        </button>

        <div className="flex items-center gap-3">
          {isDirty && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>{t("autoSavedDraft")}</span>
            </span>
          )}
          <div className="text-xs text-on-surface-variant font-medium">
            {t("readingTimeEstimate", { min: readingTime, words: wordCount })}
          </div>
        </div>
      </div>

      {/* Header Banner */}
      <div className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 mb-6 shadow-sm">
        <h1 className="text-xl sm:text-2xl font-black text-on-surface leading-tight">
          {isNew && t("newTitle")}
          {isEdit && t("editTitle")}
          {isRevision && t("revisionTitle")}
        </h1>
        <p className="text-xs sm:text-sm text-on-surface-variant mt-1.5 leading-relaxed">
          {isNew && t("newSubtitle")}
          {isEdit && t("editSubtitle")}
          {isRevision && t("revisionSubtitle")}
        </p>

        {/* Catatan Review Jika Rejected */}
        {initialData?.status === "rejected" && initialData.review_note && (
          <div className="mt-4 p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300">
            <div className="flex items-start gap-2.5">
              <FiAlertCircle className="text-rose-600 text-base shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-xs sm:text-sm">{t("modNoteTitle")}</p>
                <p className="text-xs mt-1 leading-relaxed bg-surface/60 p-2.5 rounded-lg border border-rose-500/10">
                  {initialData.review_note}
                </p>
                <p className="text-[11px] text-rose-600/80 mt-1.5">
                  {t("modNoteTips")}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Alert Info Jika Mode Revisi */}
        {isRevision && (
          <div className="mt-4 p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300 flex items-start gap-2.5 text-xs">
            <FiInfo className="text-blue-600 text-sm shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">{t("protectedRevisionTitle")}</p>
              <p className="mt-0.5 text-blue-600/90 leading-relaxed">
                {t("protectedRevisionDesc")}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Error Message Box */}
      {errorMessage && (
        <div
          id="form-error-banner"
          className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 flex items-start gap-3 text-xs sm:text-sm animate-shake"
        >
          <FiAlertCircle className="text-rose-600 text-base shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-bold">{t("attention")}: </span>
            <span>{errorMessage}</span>
          </div>
        </div>
      )}

      {/* Main Form Fields */}
      <div className="space-y-6">
        {/* Judul Artikel */}
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-2">
            <label htmlFor="article-title" className="text-xs sm:text-sm font-bold text-on-surface">
              {t("titleLabel")} <span className="text-rose-500">*</span>
            </label>
            <span className={`text-[11px] font-semibold ${isTitleValid ? "text-emerald-600" : "text-on-surface-variant"}`}>
              {titleLen} / 120 {t("charsMin", { min: 10 })}
            </span>
          </div>
          <input
            id="article-title"
            type="text"
            dir="auto"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("titlePlaceholder")}
            className="w-full px-4 py-3 rounded-xl bg-surface-variant/20 border border-outline-variant/40 focus:border-primary focus:ring-2 focus:ring-primary/20 text-on-surface text-sm sm:text-base outline-none transition-all placeholder:text-on-surface-variant/40"
            maxLength={120}
          />

          {/* Info Tautan Publik Otomatis */}
          <div className="mt-3 pt-2.5 border-t border-outline-variant/15 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs text-on-surface-variant min-w-0">
            <span className="font-medium text-on-surface-variant/70 shrink-0">{t("autoUrlLabel")}</span>
            <span className="font-mono text-primary text-[11px] sm:text-xs break-all bg-surface-variant/30 sm:bg-transparent px-2 sm:px-0 py-1 sm:py-0 rounded-lg sm:rounded-none border border-outline-variant/20 sm:border-0 sm:text-right max-w-full">
              /artikel/{slugify(title) || t("slugPlaceholderTitle")}-{isNew ? t("slugPlaceholderHash") : (initialData?.slug?.split('-').pop() || "id")}
            </span>
          </div>
        </div>

        {/* Gambar Sampul (Cover Image) */}
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 shadow-sm">
          <div className="mb-3">
            <label className="text-xs sm:text-sm font-bold text-on-surface flex items-center gap-1.5">
              <FiImage className="text-primary" />
              <span>{t("coverLabel")} <span className="text-rose-500">*</span></span>
            </label>
            <p className="text-[11px] text-on-surface-variant leading-relaxed">
              {t("coverDesc")}
            </p>
          </div>

          <ImageUpload
            value={coverUrl}
            onChange={(url) => setCoverUrl(url)}
            folder="artikel"
            label={t("uploadPhoto")}
          />
        </div>

        {/* Konten Artikel */}
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 shadow-sm min-w-0 overflow-hidden">
          {/* Header Editor: Tabs & Status */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3 pb-3 border-b border-outline-variant/20">
            <div className="flex items-center gap-1 bg-surface-variant/30 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setActiveTab("write")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "write"
                    ? "bg-surface text-primary shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <FiEdit3 size={13} />
                <span>{t("tabWrite")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("preview")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "preview"
                    ? "bg-surface text-primary shadow-sm"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                <FiEye size={13} />
                <span>{t("tabPreview")}</span>
              </button>
            </div>

            {/* Character & Validity Counter */}
            <div className="flex items-center gap-2">
              <span
                className={`text-xs font-semibold px-2.5 py-1 rounded-lg ${
                  isContentValid
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                }`}
              >
                {contentLen} / 20.000 {t("charsMin", { min: 300 })}
              </span>
            </div>
          </div>

          {activeTab === "write" ? (
            <div id="field-content">
              <div className={`${errorMessage && !isContentValid ? "ring-2 ring-rose-500/40 rounded-xl" : ""}`}>
                <ReactQuill
                  theme="snow"
                  value={content}
                  onChange={(val) => {
                    const isBlank = !val || val === "<p><br></p>";
                    setContent(isBlank ? "" : val);
                  }}
                  modules={QUILL_MODULES}
                  className="bg-surface rounded-xl overflow-hidden [&_.ql-toolbar]:border-outline-variant/30 [&_.ql-toolbar]:rounded-t-xl [&_.ql-container]:border-outline-variant/30 [&_.ql-container]:rounded-b-xl [&_.ql-editor]:min-h-[350px] text-on-surface"
                  placeholder={t("contentPlaceholder")}
                />
              </div>
            </div>
          ) : (
            /* Live Article Preview */
            <div className="p-4 sm:p-6 rounded-xl bg-surface-variant/10 border border-outline-variant/30 min-h-[350px] max-w-none break-words overflow-hidden">
              {coverUrl && (
                <div className="mb-6 rounded-xl overflow-hidden max-h-80 border border-outline-variant/30">
                  <img src={coverUrl} alt="Preview Cover" className="w-full h-full object-cover" />
                </div>
              )}
              <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface mb-4 break-words [overflow-wrap:anywhere]">
                {title || t("previewPlaceholderTitle")}
              </h1>
              <div className="text-xs text-on-surface-variant flex items-center gap-3 pb-4 mb-6 border-b border-outline-variant/20">
                <span>{t("previewReadTime", { min: readingTime })}</span>
              </div>
              {content && strippedContent ? (
                <div
                  className="ql-content leading-relaxed text-sm sm:text-base text-on-surface space-y-4"
                  dangerouslySetInnerHTML={{
                    __html: DOMPurify.sanitize(processQuillHtml(content)),
                  }}
                />
              ) : (
                <p className="italic text-on-surface-variant/50">
                  {t("emptyPreview")}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Action Buttons Bar */}
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              if (isDirty) {
                setPendingTargetUrl(returnUrl);
                setShowLeaveModal(true);
              } else {
                navigateTo(returnUrl);
              }
            }}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl border border-outline-variant/40 text-on-surface hover:bg-surface-variant/30 text-xs sm:text-sm font-bold transition-colors text-center cursor-pointer"
          >
            {t("cancelBack")}
          </button>

          <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
            {/* Tombol Simpan Draf */}
            <button
              type="button"
              disabled={isSubmitting || (isEdit && initialData?.status === "draft" && !isDirty)}
              onClick={() => handleSubmit("draft")}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-surface-variant/50 hover:bg-surface-variant text-on-surface border border-outline-variant/40 text-xs sm:text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <FiSave size={15} />
              <span>{isSubmitting ? t("savingDraft") : t("saveDraft")}</span>
            </button>

            {/* Tombol Ajukan ke Admin */}
            <button
              type="button"
              disabled={
                isSubmitting ||
                !isTitleValid ||
                !isContentValid ||
                !isCoverValid ||
                ((isRevision || (isEdit && initialData?.status === "rejected")) && !isDirty)
              }
              onClick={() => handleSubmit("pending")}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs sm:text-sm font-bold shadow-md shadow-primary/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <FiSend size={15} />
              <span>{isSubmitting ? t("submitting") : isRevision ? t("submitRevision") : t("submitModeration")}</span>
            </button>

            {/* Tombol Terbitkan Langsung Khusus Admin (Bypass Moderasi) */}
            {isAdmin && !isRevision && (
              <button
                type="button"
                disabled={isSubmitting || !isTitleValid || !isContentValid || !isCoverValid}
                onClick={() => handleSubmit("published")}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-md shadow-emerald-600/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <FiCheckCircle size={15} />
                <span>{isSubmitting ? t("publishingDirect") : t("publishDirect")}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Modal Popup Konfirmasi Draf Belum Disimpan */}
      <UnsavedChangesModal
        isOpen={showLeaveModal}
        onStay={handleStay}
        onLeave={handleLeave}
      />
    </div>
  );
}

