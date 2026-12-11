import React from "react";
import { getTranslations } from "next-intl/server";
import { verifyCertificateCode } from "@/lib/certificate-verify-server";
import { safeDecodeURIComponent } from "@/lib/certificate-utils";
import CertificateVerifyClient from "@/components/certificates/CertificateVerifyClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const t = await getTranslations({ locale, namespace: "CertificateVerify" });
  const cleanCode = safeDecodeURIComponent(code || "").toUpperCase();
  return {
    title: `${t("pageTitle")} (${cleanCode}) - BEM STMIK Tazkia`,
    description: t("pageSubtitle"),
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function CertificateCodeVerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; code: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ code }, resolvedSearch] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);
  const cleanCode = safeDecodeURIComponent(code || "").trim();
  const sig = typeof resolvedSearch.sig === "string" ? resolvedSearch.sig : null;
  const signer = typeof resolvedSearch.signer === "string" ? resolvedSearch.signer : null;

  const { schemaReady, rateLimited, result } = await verifyCertificateCode(cleanCode, {
    sig,
    signer,
  });

  return (
    <CertificateVerifyClient
      initialCode={cleanCode}
      schemaReady={schemaReady}
      rateLimited={rateLimited}
      verification={result}
    />
  );
}
