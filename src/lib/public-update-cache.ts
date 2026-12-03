"use client";

export const PUBLIC_NEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const PUBLIC_LATEST_DATES_CACHE_KEY = "pub_latest_dates_cache";
export const PUBLIC_DATES_INVALIDATED_EVENT = "public_latest_dates_invalidated";

export const PUB_SEEN_KEYS = {
  agenda: "pub_last_seen_agenda_at",
  berita: "pub_last_seen_berita_at",
  artikel: "pub_last_seen_artikel_at",
} as const;

export interface PublicLatestDates {
  agenda: string | null;
  berita: string | null;
  artikel: string | null;
}

interface CachedPublicDates extends PublicLatestDates {
  ts: number;
}

/**
 * Menghapus cache tanggal publik di sessionStorage dan memberi tahu Navbar
 * agar langsung mengecek pembaruan terbaru setelah admin menyimpan konten.
 */
export function clearPublicLatestDatesCache(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(PUBLIC_LATEST_DATES_CACHE_KEY);
    window.dispatchEvent(new Event(PUBLIC_DATES_INVALIDATED_EVENT));
  } catch {
    // Abaikan jika storage dibatasi browser
  }
}

export function readPublicLatestDatesCache(): CachedPublicDates | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PUBLIC_LATEST_DATES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPublicDates>;
    if (typeof parsed.ts !== "number") return null;
    return {
      ts: parsed.ts,
      agenda: parsed.agenda ?? null,
      berita: parsed.berita ?? null,
      artikel: parsed.artikel ?? null,
    };
  } catch {
    return null;
  }
}

export function writePublicLatestDatesCache(dates: PublicLatestDates): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(
      PUBLIC_LATEST_DATES_CACHE_KEY,
      JSON.stringify({ ts: Date.now(), ...dates })
    );
  } catch {
    // Abaikan error quota storage
  }
}

export function isFreshUnseenTimestamp(
  latestIso: string | null | undefined,
  seenKey: string
): boolean {
  if (!latestIso || typeof window === "undefined") return false;
  const latestMs = new Date(latestIso).getTime();
  if (Number.isNaN(latestMs) || Date.now() - latestMs > PUBLIC_NEW_WINDOW_MS) {
    return false;
  }
  const seenRaw = localStorage.getItem(seenKey);
  if (!seenRaw) return true;
  const seenMs = new Date(seenRaw).getTime();
  return Number.isNaN(seenMs) ? true : latestMs > seenMs;
}

/**
 * Menyimpan timestamp item terbaru dari server sebagai batas "sudah dilihat"
 * agar kebal terhadap selisih jam antara perangkat pengguna dan server.
 */
export function markPublicCategorySeen(
  seenKey: string,
  latestServerIso: string | null | undefined
): void {
  if (typeof window === "undefined" || !latestServerIso) return;
  const latestMs = new Date(latestServerIso).getTime();
  if (Number.isNaN(latestMs)) return;

  try {
    const existingRaw = localStorage.getItem(seenKey);
    const existingMs = existingRaw ? new Date(existingRaw).getTime() : NaN;
    if (Number.isNaN(existingMs) || latestMs > existingMs) {
      localStorage.setItem(seenKey, latestServerIso);
    }
  } catch {
    // Abaikan error storage
  }
}
