"use client";

import { useEffect, useRef } from "react";

interface UseVisibilityRefreshOptions {
  /** Jeda minimum antar refresh otomatis agar tidak membebani server/DB. */
  minGapMs?: number;
  /** Interval polling fallback opsional (hanya berjalan saat tab aktif/visible). */
  intervalMs?: number;
  enabled?: boolean;
}

/**
 * Menjalankan callback saat tab kembali aktif (visibilitychange / focus)
 * dan opsional pada interval ringan selama tab terlihat.
 */
export function useVisibilityRefresh(
  callback: () => void,
  { minGapMs = 15_000, intervalMs, enabled = true }: UseVisibilityRefreshOptions = {}
) {
  const callbackRef = useRef(callback);
  const lastTriggeredRef = useRef<number>(0);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const triggerIfDue = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastTriggeredRef.current < minGapMs) return;
      lastTriggeredRef.current = now;
      callbackRef.current();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerIfDue();
      }
    };

    window.addEventListener("focus", triggerIfDue);
    document.addEventListener("visibilitychange", handleVisibility);

    let timer: ReturnType<typeof setInterval> | null = null;
    if (intervalMs && intervalMs > 0) {
      timer = setInterval(triggerIfDue, intervalMs);
    }

    return () => {
      window.removeEventListener("focus", triggerIfDue);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (timer) clearInterval(timer);
    };
  }, [enabled, minGapMs, intervalMs]);
}
