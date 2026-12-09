"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Link } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { FiBookOpen, FiCalendar, FiClock, FiEye, FiHeart } from "react-icons/fi";
import UserAvatar from "@/components/ui/UserAvatar";
import { useTranslatedList } from "@/hooks/useTranslatedContent";
import { formatDateLocalized } from "@/utils/dateFormatter";
import { createClient } from "@/utils/supabase/client";
import type { PublishedArticleItem } from "@/app/[locale]/artikel/ArtikelClient";

interface ArtikelSorotanClientProps {
  articles: PublishedArticleItem[];
}

export default function ArtikelSorotanClient({ articles }: ArtikelSorotanClientProps) {
  const locale = useLocale();
  const t = useTranslations("HomeArticles");
  const [liveStats, setLiveStats] = useState<Record<string, { views: number; likes: number }>>({});

  // Sinkronisasi angka views & likes terbaru dari DB agar tidak tertinggal cache ISR
  useEffect(() => {
    if (articles.length === 0) return;
    let isMounted = true;
    const supabase = createClient();

    const fetchLatestStats = async () => {
      try {
        const ids = articles.map((a) => a.id);
        const { data } = await supabase
          .from("articles")
          .select("id, views, likes")
          .in("id", ids);

        if (data && data.length > 0 && isMounted) {
          const updates: Record<string, { views: number; likes: number }> = {};
          for (const d of data as Array<{ id: string; views?: number; likes?: number }>) {
            updates[d.id] = { views: d.views ?? 0, likes: d.likes ?? 0 };
          }
          setLiveStats(updates);
        }
      } catch (err) {
        console.warn("[ArtikelSorotanClient] Failed to fetch live stats:", err);
      }
    };

    fetchLatestStats();
    return () => {
      isMounted = false;
    };
  }, [articles]);

  const mergedArticles = useMemo(
    () =>
      articles.map((art) => {
        const fresh = liveStats[art.id];
        return fresh ? { ...art, views: fresh.views, likes: fresh.likes } : art;
      }),
    [articles, liveStats]
  );

  const { data: translatedArticles } = useTranslatedList(
    mergedArticles,
    "articles",
    locale,
    ["title"]
  );

  const getAuthorAvatar = (author?: PublishedArticleItem["author"]) => {
    if (author?.avatar_url) return author.avatar_url;
    const name = author?.full_name?.toLowerCase() || "";
    const email = author?.email?.toLowerCase() || "";
    if (name.includes("bem") || name.includes("tazkia") || email.includes("bem@stmik.tazkia.ac.id")) {
      return "/images/logo2.webp";
    }
    return null;
  };

  const getPlainExcerpt = (html: string) =>
    (html || "")
      .replace(/<[^>]*>?/gm, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const getReadingMinutes = (html: string) => {
    const plain = getPlainExcerpt(html);
    const words = plain ? plain.split(/\s+/).length : 0;
    return Math.max(1, Math.ceil(words / 200));
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
      {translatedArticles.map((art) => {
        const avatar = getAuthorAvatar(art.author);
        const excerpt = getPlainExcerpt(art.content);
        const readingMin = getReadingMinutes(art.content);

        return (
          <Link
            key={art.id}
            href={`/artikel/${art.slug}`}
            className="group bg-surface border border-outline-variant/30 hover:border-primary/40 rounded-2xl sm:rounded-3xl overflow-hidden shadow-xs hover:shadow-md transition-all duration-300 flex flex-col"
          >
            {/* Cover */}
            <div className="relative aspect-[16/10] w-full bg-surface-variant/40 overflow-hidden">
              {art.cover_url ? (
                <img
                  src={art.cover_url}
                  alt={art.title}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-on-surface-variant/40">
                  <FiBookOpen size={36} />
                </div>
              )}
            </div>

            {/* Body */}
            <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-[11px] text-on-surface-variant mb-2">
                  <span className="inline-flex items-center gap-1">
                    <FiCalendar size={11} className="shrink-0" />
                    <span>{formatDateLocalized(art.published_at || art.created_at, locale)}</span>
                  </span>
                  <span className="opacity-40">•</span>
                  <span className="inline-flex items-center gap-1">
                    <FiClock size={11} className="shrink-0" />
                    <span>{t("minRead", { min: readingMin })}</span>
                  </span>
                </div>

                <h3 className="font-bold text-sm sm:text-base text-on-surface group-hover:text-primary transition-colors line-clamp-2 leading-snug mb-2 break-words [overflow-wrap:anywhere]">
                  {art.title}
                </h3>

                <p
                  dir="auto"
                  className="text-xs text-on-surface-variant line-clamp-2 leading-relaxed mb-4 break-words [overflow-wrap:anywhere] text-start"
                >
                  {excerpt}
                </p>
              </div>

              {/* Footer: Author + Views/Likes */}
              <div className="pt-3 border-t border-outline-variant/20 flex items-center justify-between gap-2 mt-auto">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center overflow-hidden text-[10px] shrink-0 ring-1 ring-outline-variant/20">
                    <UserAvatar
                      src={avatar}
                      alt={art.author?.full_name || "Author"}
                      size={28}
                      fit={avatar === "/images/logo2.webp" ? "contain" : "cover"}
                      imgClassName={avatar === "/images/logo2.webp" ? "p-1" : undefined}
                      fallback={<span>{art.author?.full_name?.charAt(0) || "M"}</span>}
                    />
                  </div>
                  <span className="text-xs text-on-surface font-semibold truncate">
                    {art.author?.full_name || t("defaultAuthor")}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 text-xs text-on-surface-variant shrink-0">
                  <span className="inline-flex items-center gap-1" title={t("views")}>
                    <FiEye size={12} />
                    <span>{art.views || 0}</span>
                  </span>
                  <span className="inline-flex items-center gap-1" title={t("likes")}>
                    <FiHeart size={12} className="text-rose-500" />
                    <span>{art.likes || 0}</span>
                  </span>
                </div>
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
