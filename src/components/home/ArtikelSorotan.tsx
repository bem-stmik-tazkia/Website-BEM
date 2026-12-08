import React from "react";
import { Link } from "@/i18n/routing";
import { getTranslations } from "next-intl/server";
import { FiArrowRight, FiEdit3 } from "react-icons/fi";
import { getCachedArtikel } from "@/app/(public)/actions/public-data";
import type { PublishedArticleItem } from "@/app/[locale]/artikel/ArtikelClient";
import ArtikelSorotanClient from "./ArtikelSorotanClient";

export default async function ArtikelSorotan() {
  const t = await getTranslations("HomeArticles");

  let latestArticles: PublishedArticleItem[] = [];
  try {
    const allArticles = (await getCachedArtikel()) as PublishedArticleItem[];
    latestArticles = allArticles.slice(0, 3);
  } catch (err: unknown) {
    console.error("[ArtikelSorotan] Error fetching articles:", err instanceof Error ? err.message : err);
  }

  if (latestArticles.length === 0) {
    return null;
  }

  return (
    <section className="px-4 sm:px-6 md:px-10 max-w-7xl mx-auto py-12 md:py-20 bg-background overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 mb-8">
        <div>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-primary mb-2 uppercase tracking-wide">
            {t("title")}
          </h2>
          <p className="text-on-surface-variant text-base md:text-lg max-w-2xl">
            {t("subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4 shrink-0">
          <Link
            href="/dashboard/artikel/baru"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary/10 hover:bg-primary text-primary hover:text-white text-xs sm:text-sm font-bold transition-colors duration-300 border border-primary/20 whitespace-nowrap"
          >
            <FiEdit3 size={14} />
            <span>{t("writeArticle")}</span>
          </Link>
          <Link
            href="/artikel"
            className="group inline-flex items-center gap-1.5 text-primary hover:text-secondary font-semibold text-sm transition-colors duration-300 whitespace-nowrap"
          >
            <span>{t("seeAll")}</span>
            <FiArrowRight className="group-hover:translate-x-1 transition-transform" />
          </Link>
        </div>
      </div>

      <ArtikelSorotanClient articles={latestArticles} />
    </section>
  );
}
