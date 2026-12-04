const BYPASS_TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours, matching cookie maxAge
const TOKEN_CONTEXT = "maintenance_bypass_v1";

/**
 * Constant-time string equality check (does not early-return on length mismatch).
 */
export function isTimingSafeMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const maxLen = Math.max(a.length, b.length);
  let mismatch = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= ca ^ cb;
  }
  return mismatch === 0;
}

async function computeHmacHex(message: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${TOKEN_CONTEXT}:${message}`)
  );
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Generates an expiring HMAC-SHA256 signed cookie token so the raw
 * MAINTENANCE_BYPASS_SECRET is never transmitted in Set-Cookie headers.
 */
export async function createBypassCookieToken(secret: string): Promise<string> {
  const expiresAt = (Date.now() + BYPASS_TOKEN_TTL_MS).toString(36);
  const signature = await computeHmacHex(expiresAt, secret);
  return `${expiresAt}.${signature}`;
}

/**
 * Verifies a maintenance_bypass cookie value. Accepts signed `<exp>.<hmac>`
 * tokens (non-expired) and falls back to timing-safe raw secret matching
 * for automated integration tests that inject the secret cookie directly.
 */
export async function verifyBypassCookieToken(
  cookieValue: string | undefined,
  expectedSecret: string | undefined
): Promise<boolean> {
  if (!cookieValue || !expectedSecret) return false;

  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx > 0) {
    const expiresAtStr = cookieValue.slice(0, dotIdx);
    const sigHex = cookieValue.slice(dotIdx + 1);
    const expiresAt = Number.parseInt(expiresAtStr, 36);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      return false;
    }
    const expectedSig = await computeHmacHex(expiresAtStr, expectedSecret);
    return isTimingSafeMatch(sigHex, expectedSig);
  }

  return isTimingSafeMatch(cookieValue, expectedSecret);
}
