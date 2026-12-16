import { NextRequest, NextResponse } from "next/server";
import { getClientIp, checkRateLimit, createRateLimitResponse } from "@/lib/rateLimit";
import { isRandomAdminPathActive, generateAdminToken } from "@/lib/admin-token";
import { createHash, timingSafeEqual } from "crypto";
import { createBypassCookieToken } from "@/lib/bypass-token";

// POST /api/maintenance/bypass
// Dipanggil setelah Konami code diinput di halaman publik atau maintenance.
function isPinValid(input: unknown): boolean {
  const expected = process.env.MAINTENANCE_BYPASS_PIN?.trim();
  if (!expected) return false; // pin blm diatur = tolak semua
  if (typeof input !== "string") return false;

  const trimmedInput = input.trim();
  if (trimmedInput.length === 0 || trimmedInput.length > 100) return false;

  const a = createHash("sha256").update(trimmedInput).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const secret = process.env.MAINTENANCE_BYPASS_SECRET;

  // Fail closed: jika secret belum dikonfigurasi di env, tolak request
  if (!secret) {
    console.error("[bypass] MAINTENANCE_BYPASS_SECRET tidak dikonfigurasi di environment. Menolak request (fail closed).");
    return NextResponse.json(
      { error: "Service unavailable" },
      { status: 503 }
    );
  }

  // 0. Validasi Same-Origin (mencegah CSRF lintas-situs memicu cookie bypass)
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") {
    return NextResponse.json({ error: "Forbidden: cross-site request rejected" }, { status: 403 });
  }
  const reqHost = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (!reqHost || originHost !== reqHost) {
        return NextResponse.json({ error: "Forbidden: invalid origin" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Forbidden: invalid origin" }, { status: 403 });
    }
  } else {
    const referer = req.headers.get("referer");
    if (referer) {
      try {
        const refererHost = new URL(referer).host;
        if (!reqHost || refererHost !== reqHost) {
          return NextResponse.json({ error: "Forbidden: invalid referer" }, { status: 403 });
        }
      } catch {
        return NextResponse.json({ error: "Forbidden: invalid referer" }, { status: 403 });
      }
    }
  }

  const isRandomActive = isRandomAdminPathActive();

  // 1. Terapkan Rate Limiting selalu (mencegah penyalahgunaan / brute-force endpoint bypass)
  const clientIp = getClientIp(req);
  const rateLimitRes = await checkRateLimit(`bypass_${clientIp}`, {
    limit: 5,
    windowMs: 60 * 1000, // 5 request per menit
  });

  if (!rateLimitRes.success) {
    return createRateLimitResponse(
      "Terlalu banyak permintaan bypass. Silakan tunggu beberapa saat.",
      rateLimitRes
    );
  }
  
  let body: { pin?: unknown } ={};
    try {
      body = await req.json();
    } catch {
      body = {};
    }if (!isPinValid(body.pin)) {
      return NextResponse.json({ error: "PIN salah" }, { status: 401 });
    }

  // 2. Tentukan target path dan token
  let adminPath = '/login';
  let token: string | undefined;

  if (isRandomActive) {
    try {
      token = await generateAdminToken();
      adminPath = `/${token}`;
    } catch (err) {
      console.error("[bypass] Gagal men-generate admin token:", err);
      return NextResponse.json(
        { error: "Internal server error: gagal men-generate token akses" },
        { status: 500 }
      );
    }
  }

  const response = NextResponse.json({
    success: true,
    path: adminPath,
    token,
  });

  // Cookie bypass berlaku 8 jam:
  // - maintenance_bypass: httpOnly: true agar nilai MAINTENANCE_BYPASS_SECRET tidak pernah terekspos ke JS/document.cookie
  // - maintenance_bypass_ui: flag UI non-sensitif ("1") agar client-side JS dapat mendeteksi status bypass
  const isProd = process.env.NODE_ENV === "production";
  const bypassToken = await createBypassCookieToken(secret);
  response.cookies.set("maintenance_bypass", bypassToken, {
    path: "/",
    maxAge: 60 * 60 * 8,
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
  });
  response.cookies.set("maintenance_bypass_ui", "1", {
    path: "/",
    maxAge: 60 * 60 * 8,
    httpOnly: false,
    sameSite: "lax",
    secure: isProd,
  });

  return response;
}

// DELETE /api/maintenance/bypass
// Hapus bypass cookie (logout dari bypass)
export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.cookies.delete("maintenance_bypass");
  response.cookies.delete("maintenance_bypass_ui");
  return response;
}
