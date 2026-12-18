import { ImageResponse } from "next/og";
import { verifyCertificateCode } from "@/lib/certificate-verify-server";
import {
  formatRecipientInlineSummary,
  safeDecodeURIComponent,
  stripCertificateDecorativeEmojis,
} from "@/lib/certificate-utils";

export const dynamic = "force-dynamic";
export const alt = "Verifikasi E-Sertifikat Resmi BEM STMIK Tazkia";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function CertificateVerifyOgImage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const cleanCode = safeDecodeURIComponent(code || "").trim().toUpperCase();

  let statusMode: "valid" | "revoked" | "generic" = "generic";
  let recipient = "";
  let roleTitle = "";
  let activityTitle = "";
  let certNumber = "";

  try {
    const { rateLimited, result } = await verifyCertificateCode(cleanCode);
    if (!rateLimited && result?.found) {
      statusMode = result.status === "revoked" ? "revoked" : "valid";
      recipient = stripCertificateDecorativeEmojis(
        formatRecipientInlineSummary(result.recipient_name, { maxNames: 3 }) ||
          result.recipient_name ||
          "-",
        100
      );
      roleTitle = stripCertificateDecorativeEmojis(result.role_title || "-", 60);
      activityTitle = stripCertificateDecorativeEmojis(
        result.activity_title || "Kegiatan BEM STMIK Tazkia",
        120
      );
      certNumber = stripCertificateDecorativeEmojis(result.certificate_number || "", 60);
    }
  } catch {
    statusMode = "generic";
  }

  const isRevoked = statusMode === "revoked";
  const isValid = statusMode === "valid";
  const isEnglish = locale === "en";

  const statusPillText = isRevoked
    ? isEnglish
      ? "INVALID • REVOKED"
      : "TIDAK VALID • DICABUT"
    : isValid
      ? isEnglish
        ? "VERIFIED VALID"
        : "TERVERIFIKASI SAH"
      : isEnglish
        ? "OFFICIAL VERIFICATION PORTAL"
        : "PORTAL VERIFIKASI RESMI";

  const headline = isValid || isRevoked
    ? activityTitle
    : isEnglish
      ? "E-Certificate Authenticity Verification"
      : "Verifikasi Keaslian E-Sertifikat Resmi";

  const bgGradient = isRevoked
    ? "linear-gradient(135deg, #2a0a16 0%, #881337 100%)"
    : "linear-gradient(135deg, #0b1630 0%, #1b4086 65%, #065f46 100%)";

  const accentBadgeBg = isRevoked ? "#e11d48" : isValid ? "#059669" : "#1d4ed8";

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "46px 54px",
          background: bgGradient,
          fontFamily: "sans-serif",
          color: "#0f172a",
        }}
      >
        {/* Top Organization Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div
              style={{
                width: "44px",
                height: "44px",
                borderRadius: "12px",
                background: "rgba(255,255,255,0.16)",
                border: "1px solid rgba(255,255,255,0.28)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#ffffff",
                fontSize: "20px",
                fontWeight: 800,
              }}
            >
              ✓
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span
                style={{
                  color: "#ffffff",
                  fontSize: "20px",
                  fontWeight: 800,
                  letterSpacing: "0.02em",
                }}
              >
                BEM STMIK Tazkia
              </span>
              <span
                style={{
                  color: "rgba(255,255,255,0.75)",
                  fontSize: "13px",
                  fontWeight: 600,
                  letterSpacing: "0.08em",
                }}
              >
                OFFICIAL E-CERTIFICATE REGISTRY
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "10px 22px",
              borderRadius: "999px",
              background: accentBadgeBg,
              color: "#ffffff",
              fontSize: "15px",
              fontWeight: 800,
              letterSpacing: "0.1em",
            }}
          >
            {statusPillText}
          </div>
        </div>

        {/* Central White Certificate Verification Card Cover */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            background: "#ffffff",
            borderRadius: "28px",
            padding: "36px 42px",
            border: isRevoked ? "3px solid #fda4af" : "2px solid rgba(255,255,255,0.9)",
            minHeight: "340px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            {roleTitle && (
              <div style={{ display: "flex" }}>
                <span
                  style={{
                    background: isRevoked ? "#fff1f2" : "#eff6ff",
                    color: isRevoked ? "#be123c" : "#1d4ed8",
                    border: isRevoked ? "1px solid #fecdd3" : "1px solid #bfdbfe",
                    borderRadius: "999px",
                    padding: "6px 16px",
                    fontSize: "16px",
                    fontWeight: 700,
                  }}
                >
                  {roleTitle}
                </span>
              </div>
            )}

            <div
              style={{
                fontSize: headline.length > 52 ? "30px" : "36px",
                fontWeight: 800,
                color: "#0f172a",
                lineHeight: 1.2,
                marginTop: "6px",
              }}
            >
              {headline}
            </div>

            {recipient ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  marginTop: "10px",
                  gap: "4px",
                }}
              >
                <span
                  style={{
                    fontSize: "13px",
                    fontWeight: 700,
                    color: "#64748b",
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                  }}
                >
                  {isEnglish ? "Recipient" : "Diberikan Kepada"}
                </span>
                <span
                  style={{
                    fontSize: "28px",
                    fontWeight: 800,
                    color: isRevoked ? "#be123c" : "#1b4086",
                  }}
                >
                  {recipient}
                </span>
              </div>
            ) : (
              <span style={{ fontSize: "19px", color: "#475569", marginTop: "8px" }}>
                {isEnglish
                  ? "Verify certificate authenticity, signer status, and HMAC-SHA256 seal."
                  : "Periksa keabsahan e-sertifikat, penandatangan, serta segel kriptografis HMAC-SHA256."}
              </span>
            )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingTop: "18px",
              borderTop: "1px solid #e2e8f0",
              marginTop: "16px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "18px" }}>
              {certNumber ? (
                <span style={{ fontSize: "16px", fontWeight: 700, color: "#334155" }}>
                  No. {certNumber}
                </span>
              ) : null}
              <span
                style={{
                  background: "#f1f5f9",
                  color: "#0f172a",
                  border: "1px solid #cbd5e1",
                  padding: "6px 14px",
                  borderRadius: "10px",
                  fontSize: "15px",
                  fontWeight: 700,
                }}
              >
                {cleanCode || "VERIFICATION"}
              </span>
            </div>

            <span
              style={{
                fontSize: "14px",
                fontWeight: 700,
                color: isRevoked ? "#be123c" : "#059669",
                letterSpacing: "0.04em",
              }}
            >
              {isRevoked
                ? "REVOKED REGISTRY RECORD"
                : "HMAC-SHA256 DIGITAL SEAL PROTECTED"}
            </span>
          </div>
        </div>

        {/* Footer Strip */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "rgba(255,255,255,0.8)",
            fontSize: "14px",
            fontWeight: 600,
          }}
        >
          <span>bem.stmik.tazkia.ac.id/sertifikat</span>
          <span>
            {isEnglish
              ? "Click link to inspect watermarked verification preview"
              : "Klik tautan untuk membuka pratinjau verifikasi resmi"}
          </span>
        </div>
      </div>
    ),
    size
  );
}
