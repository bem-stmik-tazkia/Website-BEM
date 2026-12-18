import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { getServiceRoleClient } from "@/lib/auth";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import {
  buildTemplateSnapshot,
  isValidCertificateCodeFormat,
  safeDecodeURIComponent,
} from "@/lib/certificate-utils";
import {
  computeServerCertificateSeal,
  verifyCertificateSealMatch,
} from "@/lib/certificate-seal";
import type { PublicCertificateVerification } from "@/types/certificate";

const lookupCertificateRecordCached = cache(async (clean: string): Promise<{
  schemaReady: boolean;
  rateLimited: boolean;
  baseResult: PublicCertificateVerification | null;
  expectedSeal: string | null;
}> => {
  try {
    const reqHeaders = await headers();
    const clientIp = getClientIp({ headers: reqHeaders } as unknown as Request);
    const rateLimit = await checkRateLimit(`cert_verify_${clientIp}`, {
      limit: 30,
      windowMs: 5 * 60 * 1000,
    });

    if (!rateLimit.success) {
      return { schemaReady: true, rateLimited: true, baseResult: null, expectedSeal: null };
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
        return { schemaReady: false, rateLimited: false, baseResult: null, expectedSeal: null };
      }
      console.warn("[verifyCertificateCode] RPC error:", error.message);
      return { schemaReady: true, rateLimited: false, baseResult: null, expectedSeal: null };
    }

    if (!data || typeof data !== "object") {
      return { schemaReady: true, rateLimited: false, baseResult: null, expectedSeal: null };
    }

    const parsed = data as PublicCertificateVerification;
    let expectedSeal: string | null = null;

    if (parsed.found) {
      expectedSeal = computeServerCertificateSeal({
        certificate_code: parsed.certificate_code || clean,
        certificate_number: parsed.certificate_number || "",
        recipient_name: parsed.recipient_name || "",
        role_title: parsed.role_title || "",
        activity_title: parsed.activity_title || "",
        issued_at: parsed.issued_at || null,
      });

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
      baseResult: parsed,
      expectedSeal,
    };
  } catch (err) {
    console.warn("[verifyCertificateCode] Unexpected error:", err);
    return { schemaReady: true, rateLimited: false, baseResult: null, expectedSeal: null };
  }
});

export async function verifyCertificateCode(
  rawCode: string,
  options?: { sig?: string | null; signer?: string | number | null }
): Promise<{
  schemaReady: boolean;
  rateLimited: boolean;
  result: PublicCertificateVerification;
}> {
  const clean = safeDecodeURIComponent(rawCode || "").trim().toUpperCase();
  if (!clean || !isValidCertificateCodeFormat(clean)) {
    return { schemaReady: true, rateLimited: false, result: { found: false } };
  }

  const cached = await lookupCertificateRecordCached(clean);
  if (!cached.schemaReady || cached.rateLimited || !cached.baseResult) {
    return {
      schemaReady: cached.schemaReady,
      rateLimited: cached.rateLimited,
      result: { found: false },
    };
  }

  // Shallow clone per call so synchronous `?sig` / `?signer` resolution never mutates cached baseResult
  const result: PublicCertificateVerification = { ...cached.baseResult };
  if (result.found) {
    const rawSig = typeof options?.sig === "string" ? options.sig.trim() : "";
    const sealVerified = rawSig
      ? cached.expectedSeal
        ? verifyCertificateSealMatch(cached.expectedSeal, rawSig)
        : false
      : null;

    let verifiedSigner: PublicCertificateVerification["verified_signer"] = null;
    if (sealVerified === true && options?.signer !== null && options?.signer !== undefined) {
      const signerIdx = Number.parseInt(String(options.signer), 10);
      const signersList = Array.isArray(result.signers_summary) ? result.signers_summary : [];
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

    result.seal_fingerprint = cached.expectedSeal;
    result.seal_verified = sealVerified;
    result.verified_signer = verifiedSigner;
  }

  return {
    schemaReady: true,
    rateLimited: false,
    result,
  };
}
