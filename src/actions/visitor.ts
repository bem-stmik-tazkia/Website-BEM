"use server";

import { createClient } from "@/utils/supabase/server";
import { headers } from "next/headers";
import { checkPostgresRateLimit, getClientIp } from "@/lib/rateLimit";

const MAX_SESSION_ID_LENGTH = 100;
const MAX_PATH_LENGTH = 300;
const MAX_USER_AGENT_LENGTH = 300;

export async function recordSiteVisitor(sessionId: string, path: string) {
  try {
    if (typeof sessionId !== "string" || typeof path !== "string") return;

    const cleanSessionId = sessionId.trim();
    const cleanPath = path.trim();

    if (!cleanSessionId || cleanSessionId.length > MAX_SESSION_ID_LENGTH) return;
    if (!cleanPath.startsWith("/") || cleanPath.length > MAX_PATH_LENGTH) return;

    const headersList = await headers();
    const clientIp = getClientIp({ headers: headersList });
    const rateLimit = await checkPostgresRateLimit(`visitor:${clientIp}`, 60, 60);
    if (!rateLimit.allowed) return;

    const userAgent = (headersList.get("user-agent") || "Unknown").slice(0, MAX_USER_AGENT_LENGTH);

    const supabase = await createClient();
    const { error } = await supabase.rpc("record_site_visitor", {
      p_session_id: cleanSessionId,
      p_path: cleanPath,
      p_user_agent: userAgent,
    });

    if (error) {
      console.error("[recordSiteVisitor] RPC error:", error.code, error.message);
    }
  } catch (error) {
    console.error("[recordSiteVisitor] Error:", error);
  }
}