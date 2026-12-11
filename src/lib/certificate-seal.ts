import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface CertificateSealPayload {
  certificate_code: string;
  certificate_number: string;
  recipient_name: string;
  role_title: string;
  activity_title: string;
  issued_at?: string | null;
}

const SEAL_DOMAIN_CONTEXT = "bem-tazkia:certificate-seal:v1";
const SEAL_HEX_REGEX = /^[0-9A-F]{16}$/;

function normalizeIssuedTimestamp(raw?: string | null): string {
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw.trim();
  return new Date(ms).toISOString();
}

export function buildCertificateCanonicalPayload(
  input: CertificateSealPayload
): string {
  return [
    "v1",
    (input.certificate_code || "").trim().toUpperCase(),
    (input.certificate_number || "").trim(),
    (input.recipient_name || "").trim(),
    (input.role_title || "").trim(),
    (input.activity_title || "").trim(),
    normalizeIssuedTimestamp(input.issued_at),
  ].join("|");
}

function deriveSigningKey(rawSecret: string | Buffer): Buffer {
  return createHash("sha256")
    .update(SEAL_DOMAIN_CONTEXT)
    .update(":")
    .update(rawSecret)
    .digest();
}

export function formatSealFingerprint(rawHex16: string): string {
  const clean = rawHex16.toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 16);
  return clean.replace(/(.{4})(?=.)/g, "$1-");
}

export function computeCertificateSealWithSecret(
  input: CertificateSealPayload,
  secret: string | Buffer
): string {
  const key = Buffer.isBuffer(secret) ? secret : deriveSigningKey(secret);
  const payload = buildCertificateCanonicalPayload(input);
  const digestHex = createHmac("sha256", key)
    .update(payload)
    .digest("hex")
    .slice(0, 16)
    .toUpperCase();
  return formatSealFingerprint(digestHex);
}

export function verifyCertificateSealMatch(
  expectedSeal: string | null | undefined,
  candidateSig: string | null | undefined
): boolean {
  if (!expectedSeal || !candidateSig) return false;
  const cleanExpected = expectedSeal.trim().toUpperCase().replace(/-/g, "");
  const cleanCandidate = candidateSig.trim().toUpperCase().replace(/-/g, "");

  if (!SEAL_HEX_REGEX.test(cleanExpected) || !SEAL_HEX_REGEX.test(cleanCandidate)) {
    return false;
  }

  return timingSafeEqual(
    Buffer.from(cleanExpected, "utf8"),
    Buffer.from(cleanCandidate, "utf8")
  );
}

function getServerSigningKey(): Buffer | null {
  const explicit = process.env.CERTIFICATE_SIGNING_SECRET?.trim();
  if (explicit) {
    return deriveSigningKey(explicit);
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return deriveSigningKey(serviceKey);
  }
  return null;
}

export function computeServerCertificateSeal(
  input: CertificateSealPayload
): string | null {
  const key = getServerSigningKey();
  if (!key) return null;
  return computeCertificateSealWithSecret(input, key);
}

export function attachDigitalSeals<T extends CertificateSealPayload>(
  records: T[]
): Array<T & { digital_seal: string | null }> {
  const key = getServerSigningKey();
  return records.map((rec) => ({
    ...rec,
    digital_seal: key ? computeCertificateSealWithSecret(rec, key) : null,
  }));
}
