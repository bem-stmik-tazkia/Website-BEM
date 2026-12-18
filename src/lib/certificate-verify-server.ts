import "server-only";
import { headers } from "next/headers";
import { getServiceRoleClient } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import {
  isValidCertificateCodeFormat,
  safeDecodeURIComponent,
} from "@/lib/certificate-utils";
import {
  computeServerCertificateSeal,
  verifyCertificateSealMatch,
} from "@/lib/certificate-seal";
import { buildTemplateSnapshot } from "@/lib/certificate-utils";
import type { PublicCertificateVerification } from "@/types/certificate";

export async function verifyCertificateCode(
  rawCode: string,
  options?: { sig?: string | null; signer?: string | number | null }
): Promise<{
  schemaReady: boolean;
  rateLimited: boolean;
  result: PublicCertificateVerification;
}> {
  const clean = safeDecodeURIComponent(rawCode || "").trim().toUpperCase();
  if (!clean) {
    return { schemaReady: true, rateLimited: false, result: { found: false } };
  }

  if (!isValidCertificateCodeFormat(clean)) {
    return { schemaReady: true, rateLimited: false, result: { found: false } };
  }

  try {
    const reqHeaders = await headers();
    const clientIp = getClientIp({ headers: reqHeaders } as unknown as Request);
    const rateLimit = await checkRateLimit(`cert_verify_${clientIp}`, {
      limit: 30,
      windowMs: 5 * 60 * 1000,
    });

    if (!rateLimit.success) {
      return { schemaReady: true, rateLimited: true, result: { found: false } };
    }

    const service = getServiceRoleClient();
    const { data, error } = await service.rpc("verify_certificate", {
      p_code: clean,
    });

    if (error) {
      const msg = (error.message || "").toLowerCase();
      if (
        error.code === "42883" ||
        error.code === "PGRST202" ||
        msg.includes("verify_certificate")
      ) {
        return { schemaReady: false, rateLimited: false, result: { found: false } };
      }
      console.warn("[verifyCertificateCode] RPC error:", error.message);
      return { schemaReady: true, rateLimited: false, result: { found: false } };
    }

    if (!data || typeof data !== "object") {
      return { schemaReady: true, rateLimited: false, result: { found: false } };
    }

    const parsed = data as PublicCertificateVerification;
    if (parsed.found) {
      const expectedSeal = computeServerCertificateSeal({
        certificate_code: parsed.certificate_code || clean,
        certificate_number: parsed.certificate_number || "",
        recipient_name: parsed.recipient_name || "",
        role_title: parsed.role_title || "",
        activity_title: parsed.activity_title || "",
        issued_at: parsed.issued_at || null,
      });

      const rawSig = typeof options?.sig === "string" ? options.sig.trim() : "";
      const sealVerified = rawSig
        ? expectedSeal
          ? verifyCertificateSealMatch(expectedSeal, rawSig)
          : false
        : null;

      let verifiedSigner: PublicCertificateVerification["verified_signer"] = null;
      if (sealVerified === true && options?.signer !== null && options?.signer !== undefined) {
        const signerIdx = Number.parseInt(String(options.signer), 10);
        const signersList = Array.isArray(parsed.signers_summary) ? parsed.signers_summary : [];
        if (Number.isInteger(signerIdx) && signerIdx >= 1 && signerIdx <= signersList.length) {
          const target = signersList[signerIdx - 1];
          if (target) {
            verifiedSigner = {
              index: signerIdx,
              name: target.name,
              role: target.role,
            };
          }
        }
      }

      parsed.seal_fingerprint = expectedSeal;
      parsed.seal_verified = sealVerified;
      parsed.verified_signer = verifiedSigner;

      // Fetch sanitized visual-only render_snapshot without leaking recipient PII or drafts
      const certCode = parsed.certificate_code || clean;
      const { data: certVisualRow } = await service
        .from("certificates")
        .select("render_snapshot")
        .eq("certificate_code", certCode)
        .in("status", ["issued", "revoked"])
        .maybeSingle();

      if (certVisualRow && typeof certVisualRow === "object" && "render_snapshot" in certVisualRow) {
        const sanitizedSnapshot = buildTemplateSnapshot(
          (certVisualRow as { render_snapshot?: unknown }).render_snapshot as Parameters<typeof buildTemplateSnapshot>[0]
        );
        const { require_feedback: _omitFeedback, ...publicSnapshot } = sanitizedSnapshot;
        void _omitFeedback;
        parsed.render_snapshot = publicSnapshot;
        if (publicSnapshot.location) {
          parsed.location = publicSnapshot.location;
        }
      }
    }

    return {
      schemaReady: true,
      rateLimited: false,
      result: parsed,
    };
  } catch (err) {
    console.warn("[verifyCertificateCode] Unexpected error:", err);
    return { schemaReady: true, rateLimited: false, result: { found: false } };
  }
}
