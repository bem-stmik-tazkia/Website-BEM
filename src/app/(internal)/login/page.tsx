"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { createClient } from "@/utils/supabase/client";
import { useRouter, usePathname } from "next/navigation";
import { sanitizeNextPath, STUDENT_ALLOWED_NEXT_PREFIXES } from "@/utils/auth-url";
import { FiAlertCircle, FiArrowLeft, FiLoader, FiShield } from "react-icons/fi";

const KNOWN_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "Akses ditolak. Akun Google Anda tidak terdaftar sebagai administrator BEM.",
  auth_failed: "Gagal memproses autentikasi. Silakan coba masuk kembali.",
  session_expired: "Sesi login Anda telah berakhir. Silakan masuk kembali.",
  access_denied: "Permintaan login dibatalkan atau ditolak.",
  rate_limited: "Terlalu banyak percobaan masuk. Silakan tunggu beberapa saat.",
};

export default function LoginPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // Verifikasi proteksi Konami Code:
    // Halaman login TIDAK boleh diakses dengan mengetik URL secara langsung.
    // Pengguna harus sudah memasukkan Konami Code (sessionStorage '_bk' === '1' atau cookie flag 'maintenance_bypass_ui')
    const hasSessionPass = typeof window !== "undefined" && sessionStorage.getItem("_bk") === "1";
    const hasCookiePass =
      typeof document !== "undefined" &&
      document.cookie
        .split(";")
        .some((c) => c.trim() === "maintenance_bypass_ui=1" || c.trim().startsWith("maintenance_bypass="));

    if (!hasSessionPass && !hasCookiePass) {
      // Jika tidak lolos verifikasi Konami, kembalikan langsung ke halaman utama
      router.replace("/");
    } else {
      setIsUnlocked(true);
    }
  }, [router]);

  useEffect(() => {
    // Sanitasi dan pemetaan parameter error untuk mencegah Information Disclosure & Content Spoofing
    const params = new URLSearchParams(window.location.search);
    const errorKey = params.get('error') || params.get('error_code');

    if (errorKey) {
      const normalizedKey = errorKey.toLowerCase().trim();
      const message = KNOWN_ERROR_MESSAGES[normalizedKey] || "Terjadi kendala saat proses login. Pastikan Anda menggunakan akun yang berwenang.";
      setError(message);
    }
  }, []);

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setError(null);

    const params = new URLSearchParams(window.location.search);
    const safeNext = sanitizeNextPath(params.get("next"), window.location.origin, [
      "/admin",
      ...STUDENT_ALLOWED_NEXT_PREFIXES,
    ]);
    const nextPath = safeNext || "/admin";

    // Simpan tujuan redirect di cookie (bukan query param redirectTo) agar selalu lolos allowlist Redirect URL Supabase
    document.cookie = `auth_next=${encodeURIComponent(nextPath)}; path=/; max-age=600; SameSite=Lax`;
    document.cookie = `auth_flow=admin; path=/; max-age=600; SameSite=Lax`;

    const supabase = createClient();

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: {
          prompt: 'select_account',
        },
      }
    });

    if (error) {
      console.error("Google sign in error:", error.message);
      setError("Gagal menghubungkan ke layanan Google. Silakan coba lagi.");
      setIsLoading(false);
    }
  };

  if (!isUnlocked) return null;

  return (
    <div className="min-h-dvh bg-surface-variant/30 flex items-center justify-center px-3.5 py-6 sm:p-6 pb-20 sm:pb-6 relative overflow-x-clip">

      {/* Background Decor */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        <div className="absolute top-0 right-0 w-72 h-72 sm:w-[500px] sm:h-[500px] bg-primary/5 rounded-full blur-[90px] sm:blur-[100px] -translate-y-1/2 translate-x-1/3" />
        <div className="absolute bottom-0 left-0 w-64 h-64 sm:w-[400px] sm:h-[400px] bg-secondary/5 rounded-full blur-[70px] sm:blur-[80px] translate-y-1/3 -translate-x-1/4" />
      </div>

      {/* Login Card */}
      <div className="w-full max-w-md bg-surface rounded-3xl sm:rounded-[2rem] shadow-xl p-5 sm:p-9 relative z-10 border border-outline-variant/20 animate-fade-up">

        {/* Back Button */}
        <Link href="/" className="inline-flex items-center gap-2 min-h-10 pr-2 -ml-1 px-1 rounded-lg text-on-surface-variant hover:text-primary transition-colors text-xs sm:text-sm font-semibold mb-3 sm:mb-5">
          <FiArrowLeft size={17} aria-hidden="true" />
          <span>Kembali</span>
        </Link>

        {/* Header */}
        <div className="flex flex-col items-center text-center mb-5 sm:mb-7">
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-primary/5 rounded-2xl flex items-center justify-center p-2.5 sm:p-3 mb-3.5 sm:mb-5 shadow-inner">
            <Image
              src="/images/logo2.webp"
              alt="Logo BEM"
              width={80}
              height={80}
              className="w-full h-full object-contain hover:scale-105 transition-transform"
              priority
            />
          </div>
          <h1 className="text-xl sm:text-2xl font-display-md text-on-background mb-1.5 font-bold text-balance">Portal Admin BEM</h1>
          <p className="text-xs sm:text-sm text-on-surface-variant text-pretty leading-relaxed">Masuk menggunakan akun Google pengurus BEM.</p>
        </div>

        {/* Error Message */}
        {error && (
          <div className="p-3 bg-red-500/10 border border-red-500/50 rounded-xl text-red-600 text-xs sm:text-sm flex items-start gap-2 animate-fade-in mb-4 sm:mb-6">
            <FiAlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-snug text-pretty">{error}</p>
          </div>
        )}

        {/* Admin Only Info Box */}
        <div className="p-3 sm:p-3.5 bg-primary/5 border border-primary/20 rounded-xl text-xs text-on-surface-variant flex items-start gap-2.5 mb-4 sm:mb-6">
          <FiShield size={17} className="text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-bold text-primary mb-0.5">Khusus Pengurus BEM</p>
            <p className="leading-snug text-pretty">Halaman login ini hanya untuk administrator BEM STMIK Tazkia yang terdaftar.</p>
          </div>
        </div>

        {/* Google OAuth Button */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={isLoading}
          className="w-full min-h-12 bg-surface border border-outline-variant/40 text-on-background font-bold py-3 px-4 sm:py-3.5 sm:px-5 rounded-xl hover:bg-surface-variant/30 hover:border-outline-variant transition-all duration-300 flex items-center justify-center gap-2.5 sm:gap-3 text-[13px] sm:text-sm leading-snug text-center cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed shadow-sm"
        >
          {isLoading ? (
            <FiLoader size={18} className="animate-spin text-primary shrink-0" aria-hidden="true" />
          ) : (
            <svg className="shrink-0" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
          )}
          <span>Lanjutkan dengan Akun Google</span>
        </button>

      </div>
    </div>
  );
}
