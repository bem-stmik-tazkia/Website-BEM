import React from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { buildPageMetadata } from "@/utils/seo";
import { getCachedArtikel } from "@/app/(public)/actions/public-data";
import ArtikelClient, { PublishedArticleItem } from "./ArtikelClient";

export const revalidate = 60;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "ArticleList" });
  return buildPageMetadata({
    locale,
    path: "/artikel",
    title: `${t("pageTitle")} - BEM STMIK Tazkia`,
    description: t("pageSubtitle"),
  });
}

export default async function ArtikelPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const articles = (await getCachedArtikel()) as PublishedArticleItem[];

  return <ArtikelClient initialArticles={articles} />;
}
