"use server";

import { createClient } from "@/utils/supabase/server";
import { headers } from "next/headers";
import { checkPostgresRateLimit, getClientIp } from "@/lib/rateLimit";
import { getServiceRoleClient } from "@/lib/auth";

export async function toggleLike(
  table: 'berita' | 'articles',
  id: string,
  _increment?: boolean,
  deviceId?: string
): Promise<boolean> {
  void _increment;
  if (!id || (table !== 'berita' && table !== 'articles')) {
    return false;
  }

  let clientIp = "unknown-ip";
  try {
    const headersList = await headers();
    clientIp = getClientIp({ headers: headersList });
    const rateLimit = await checkPostgresRateLimit(`like:${clientIp}`, 25, 60);
    if (!rateLimit.allowed) {
      console.warn(`[toggleLike] Rate limit like terlampaui untuk IP: ${clientIp}`);
      return false;
    }
  } catch (err) {
    console.error("[toggleLike] Rate limit check error (fail closed):", err);
    return false;
  }

  // 1. Anti-Cheat: Validasi deviceId (dengan fallback berbasis IP tepercaya jika kosong)
  let cleanDeviceId = (deviceId || '').trim();
  if (cleanDeviceId.length < 5 || cleanDeviceId.length > 100) {
    cleanDeviceId = `ip_${clientIp.replace(/[^a-zA-Z0-9]/g, '_')}`;
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const userId = user?.id || null;

  // 3. Gunakan RPC / Service Role RPC (hindari direct table update yang ditolak trigger protect_*_stats)
  if (table === 'berita') {
    const { data: isLiked, error } = await supabase.rpc('toggle_berita_like', {
      p_berita_id: id,
      p_device_id: cleanDeviceId,
      p_user_id: userId,
    });

    if (!error && typeof isLiked === 'boolean') {
      return isLiked;
    }

    if (error) {
      console.error('[toggleLike] Berita RPC error:', error.code, error.message);
    }

    try {
      const service = getServiceRoleClient();
      const { data: servLiked, error: servErr } = await service.rpc('toggle_berita_like', {
        p_berita_id: id,
        p_device_id: cleanDeviceId,
        p_user_id: userId,
      });

      if (servErr) {
        console.error('[toggleLike] Berita service RPC error:', servErr.code, servErr.message);
      }
      if (!servErr && typeof servLiked === 'boolean') {
        return servLiked;
      }
      return false;
    } catch (fErr) {
      console.error('[toggleLike] Berita fallback error:', fErr);
      return false;
    }
  } else {
    // 1. Coba panggil RPC toggle_article_like
    const { data: isLiked, error } = await supabase.rpc('toggle_article_like', {
      p_article_id: id,
      p_device_id: cleanDeviceId,
      p_user_id: userId,
    });

    if (!error && typeof isLiked === 'boolean') {
      return isLiked;
    }

    if (error) {
      console.error('[toggleLike] Article RPC error:', error.code, error.message);
    }

    // 2. Fallback aman menggunakan Service Role RPC
    try {
      const service = getServiceRoleClient();
      const { data: servLiked, error: servErr } = await service.rpc('toggle_article_like', {
        p_article_id: id,
        p_device_id: cleanDeviceId,
        p_user_id: userId,
      });

      if (servErr) {
        console.error('[toggleLike] Article service RPC error:', servErr.code, servErr.message);
      }
      if (!servErr && typeof servLiked === 'boolean') {
        return servLiked;
      }
      return false;
    } catch (fallbackErr) {
      console.error("[toggleLike] Article fallback error:", fallbackErr);
      return false;
    }
  }
}
