import React from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import CertificateVerifyClient from "@/components/certificates/CertificateVerifyClient";
import { buildPageMetadata } from "@/utils/seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "CertificateVerify" });
  return buildPageMetadata({
    locale,
    path: "/sertifikat",
    title: `${t("pageTitle")} - BEM STMIK Tazkia`,
    description: t("pageSubtitle"),
  });
}

export default async function CertificateLookupPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <CertificateVerifyClient initialCode="" schemaReady={true} verification={null} />;
}
