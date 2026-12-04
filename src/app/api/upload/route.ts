import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { detectImageFormat } from "@/lib/imageValidation";
import { checkRateLimit, createRateLimitResponse, getClientIp } from "@/lib/rateLimit";
import { toPublicStorageProxyUrl } from "@/lib/storage-paths";

const ADMIN_ALLOWED_FOLDERS = new Set([
  "artikel",
  "avatars",
  "berita",
  "kegiatan",
  "kabinet",
  "dokumentasi",
  "general",
]);
const USER_ALLOWED_FOLDERS = new Set(["artikel", "avatars"]);

export async function POST(request: NextRequest) {
  try {
    // 0. Rate limit per IP (cadangan longgar untuk Wi-Fi kampus)
    const clientIp = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`upload_ip_${clientIp}`, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
    });
    if (!ipRateLimit.success) {
      return createRateLimitResponse(
        "Terlalu banyak permintaan unggah gambar. Silakan tunggu beberapa menit.",
        ipRateLimit
      );
    }

    // 1. Verifikasi pengguna terautentikasi
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Akses ditolak: Anda harus login untuk mengunggah gambar." },
        { status: 401, headers: ipRateLimit.headers }
      );
    }

    // 1b. Rate limit per user (admin 60/10mnt, mahasiswa 15/10mnt)
    const { data: isRpcAdmin } = await supabase.rpc("is_admin");
    const isAdmin = Boolean(isRpcAdmin);
    const userRateLimit = await checkRateLimit(`upload_user_${user.id}`, {
      limit: isAdmin ? 60 : 15,
      windowMs: 10 * 60 * 1000,
    });
    if (!userRateLimit.success) {
      return createRateLimitResponse(
        "Batas unggah gambar sementara tercapai. Silakan tunggu beberapa menit sebelum mencoba lagi.",
        userRateLimit
      );
    }

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const rawFolder = ((formData.get("folder") as string | null) || "").trim().toLowerCase();

    if (!file) {
      return NextResponse.json(
        { error: "File gambar tidak ditemukan." },
        { status: 400, headers: userRateLimit.headers }
      );
    }

    // 2. Validasi tipe file MIME (hanya gambar, tolak SVG untuk mencegah serangan SVG-XSS)
    if (!file.type.startsWith("image/") || file.type.includes("svg")) {
      return NextResponse.json(
        { error: "Format file tidak didukung. Harap unggah file gambar raster (JPG, PNG, atau WebP)." },
        { status: 400, headers: userRateLimit.headers }
      );
    }

    // 3. Validasi ukuran (maks 2MB)
    if (file.size > 2 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Ukuran file terlalu besar. Maksimal 2MB." },
        { status: 400, headers: userRateLimit.headers }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // 4. Validasi Magic Bytes Biner (Mencegah Webshell, Polyglot, dan Skrip Berbahaya Tersembunyi)
    const detectedFormat = detectImageFormat(buffer);
    if (!detectedFormat) {
      return NextResponse.json(
        { error: "Pemeriksaan keamanan gagal: Berkas bukan gambar asli atau mengandung format yang tidak diizinkan." },
        { status: 400, headers: userRateLimit.headers }
      );
    }

    // 5. Validasi whitelist folder secara ketat (mencegah path traversal & salah folder diam-diam)
    const allowedFolders = isAdmin ? ADMIN_ALLOWED_FOLDERS : USER_ALLOWED_FOLDERS;
    const normalizedFolder = rawFolder || (isAdmin ? "general" : "");
    if (!normalizedFolder || !allowedFolders.has(normalizedFolder)) {
      return NextResponse.json(
        { error: "Folder tujuan unggahan tidak valid atau tidak diizinkan." },
        { status: 400, headers: userRateLimit.headers }
      );
    }
    const targetFolder = normalizedFolder;

    // 6. Generate nama file unik dengan ekstensi & Content-Type tepercaya dari magic bytes
    const fileName = `${Date.now()}_${randomUUID().replace(/-/g, "").slice(0, 12)}.${detectedFormat.ext}`;
    const filePath = `${targetFolder}/${fileName}`;

    // 7. Upload menggunakan Service Role Client agar aman & tidak terhalang RLS storage
    const serviceClient = getServiceRoleClient();
    const { error: uploadError } = await serviceClient.storage
      .from("public_images")
      .upload(filePath, buffer, {
        contentType: detectedFormat.mime,
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadError) {
      console.error("[api/upload] Storage upload error:", uploadError);
      return NextResponse.json(
        { error: "Gagal menyimpan gambar ke penyimpanan server." },
        { status: 500, headers: userRateLimit.headers }
      );
    }

    // 8. Kembalikan URL proxy domain sendiri agar link DB tetap portabel jika akun/storage berpindah
    const publicUrl = toPublicStorageProxyUrl(filePath);

    return NextResponse.json({ ok: true, publicUrl }, { headers: userRateLimit.headers });
  } catch (err: unknown) {
    console.error("[api/upload] Unexpected error:", err);
    return NextResponse.json(
      { error: "Terjadi kesalahan server saat mengunggah gambar." },
      { status: 500 }
    );
  }
}
