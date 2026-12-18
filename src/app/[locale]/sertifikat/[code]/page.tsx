import React from "react";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { verifyCertificateCode } from "@/lib/certificate-verify-server";
import {
  formatRecipientInlineSummary,
  safeDecodeURIComponent,
  stripCertificateDecorativeEmojis,
} from "@/lib/certificate-utils";
import { SITE_NAME, SITE_URL, getOgLocale } from "@/utils/seo";
import CertificateVerifyClient from "@/components/certificates/CertificateVerifyClient";

export const dynamic = "force-dynamic";

async function resolvePublicMetadataOrigin(): Promise<string> {
  try {
    const reqHeaders = await headers();
    const rawHost =
      reqHeaders.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      reqHeaders.get("host")?.trim() ||
      "";
    const hostname = rawHost.split(":")[0]?.toLowerCase() || "";
    if (
      hostname &&
      hostname !== "localhost" &&
      hostname !== "127.0.0.1" &&
      hostname !== "0.0.0.0" &&
      !hostname.endsWith(".local")
    ) {
      const proto = reqHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
      return `${proto}://${rawHost}`;
    }
  } catch {
    // Fallback to canonical SITE_URL
  }
  return SITE_URL;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const t = await getTranslations({ locale, namespace: "CertificateVerify" });
  const cleanCode = safeDecodeURIComponent(code || "").trim().toUpperCase();

  let title = `${t("pageTitle")} (${cleanCode}) - ${SITE_NAME}`;
  let description = t("pageSubtitle");

  try {
    const { rateLimited, result } = await verifyCertificateCode(cleanCode);
    if (!rateLimited && result?.found) {
      const recipientSummary = stripCertificateDecorativeEmojis(
        formatRecipientInlineSummary(result.recipient_name, { maxNames: 2 }) ||
          result.recipient_name ||
          "-",
        100
      );
      const activityClean = stripCertificateDecorativeEmojis(
        result.activity_title || "",
        120
      );
      const roleClean = stripCertificateDecorativeEmojis(result.role_title || "-", 60);
      const numberClean = stripCertificateDecorativeEmojis(
        result.certificate_number || "-",
        60
      );

      if (result.status === "revoked") {
        title = `${t("statusRevoked")} (${cleanCode}) - ${SITE_NAME}`;
        description = t("statusRevokedDesc");
      } else {
        title = `${t("badgeStatusValid")} • ${recipientSummary} — ${activityClean} | ${SITE_NAME}`;
        description = t("ogValidDesc", {
          recipient: recipientSummary,
          role: roleClean,
          activity: activityClean,
          number: numberClean,
          code: cleanCode,
        });
      }
    }
  } catch {
    // Fallback cleanly to default title & description
  }

  const activeOrigin = await resolvePublicMetadataOrigin();
  const encodedCode = encodeURIComponent(cleanCode);
  const pageUrl = `${activeOrigin}/${locale}/sertifikat/${encodedCode}`;
  const ogImageUrl = `${activeOrigin}/${locale}/sertifikat/${encodedCode}/opengraph-image`;

  return {
    title,
    description,
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      title,
      description,
      url: pageUrl,
      siteName: SITE_NAME,
      locale: getOgLocale(locale),
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image" as const,
      title,
      description,
      images: [ogImageUrl],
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
