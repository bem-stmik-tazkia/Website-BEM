"use client";

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { useVisibilityRefresh } from "@/hooks/useVisibilityRefresh";

interface RealtimeRefresherProps {
  table?: string;
  tables?: string[];
  debounceMs?: number;
  refreshOnFocus?: boolean;
}

export default function RealtimeRefresher({
  table,
  tables,
  debounceMs = 350,
  refreshOnFocus = true,
}: RealtimeRefresherProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tableKey = tables?.length ? tables.join(",") : table || "";

  useEffect(() => {
    const tableList = tableKey ? tableKey.split(",").filter(Boolean) : [];
    if (tableList.length === 0) return;

    const scheduleRefresh = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        router.refresh();
      }, debounceMs);
    };

    const channel = supabase.channel(`realtime_${tableList.join("_")}_${Date.now()}`);
    for (const tbl of tableList) {
      channel.on("postgres_changes", { event: "*", schema: "public", table: tbl }, scheduleRefresh);
    }
    channel.subscribe();

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      supabase.removeChannel(channel);
    };
  }, [supabase, router, tableKey, debounceMs]);

  useVisibilityRefresh(
    () => {
      router.refresh();
    },
    { minGapMs: 15_000, enabled: refreshOnFocus }
  );

  return null;
}
