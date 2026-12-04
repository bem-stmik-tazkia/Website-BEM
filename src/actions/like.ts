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

  // 3. Gunakan RPC / Service Role
  if (table === 'berita') {
    const { data: isLiked, error } = await supabase.rpc('toggle_berita_like', {
      p_berita_id: id,
      p_device_id: cleanDeviceId,
      p_user_id: userId,
    });

    if (!error && typeof isLiked === 'boolean') {
      return isLiked;
    }

    try {
      const service = getServiceRoleClient();
      let logQuery = service.from('berita_like_logs').select('id').eq('berita_id', id);
      if (userId) {
        logQuery = logQuery.eq('user_id', userId);
      } else {
        logQuery = logQuery.eq('device_id', cleanDeviceId).is('user_id', null);
      }

      const { data: existingLog } = await logQuery.maybeSingle();
      const { data: bData } = await service.from('berita').select('likes').eq('id', id).single();
      const currentLikes = bData?.likes || 0;

      if (existingLog) {
        const { error: delErr } = await service.from('berita_like_logs').delete().eq('id', existingLog.id);
        if (!delErr) {
          await service.from('berita').update({ likes: Math.max(0, currentLikes - 1) }).eq('id', id);
        }
        return false;
      } else {
        const { error: insErr } = await service.from('berita_like_logs').insert({
          berita_id: id,
          device_id: cleanDeviceId,
          user_id: userId,
        });
        if (!insErr) {
          await service.from('berita').update({ likes: currentLikes + 1 }).eq('id', id);
          return true;
        }
        return false;
      }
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

    // 2. Fallback aman menggunakan Service Role Client
    try {
      const service = getServiceRoleClient();
      const { data: servLiked, error: servErr } = await service.rpc('toggle_article_like', {
        p_article_id: id,
        p_device_id: cleanDeviceId,
        p_user_id: userId,
      });

      if (!servErr && typeof servLiked === 'boolean') {
        return servLiked;
      }

      // Logika like manual dengan service role
      let logQuery = service.from('article_like_logs').select('id').eq('article_id', id);
      if (userId) {
        logQuery = logQuery.eq('user_id', userId);
      } else {
        logQuery = logQuery.eq('device_id', cleanDeviceId).is('user_id', null);
      }

      const { data: existingLog } = await logQuery.maybeSingle();
      const { data: currentArt } = await service.from('articles').select('likes').eq('id', id).single();
      const currentLikes = currentArt?.likes || 0;

      if (existingLog) {
        const { error: delErr } = await service.from('article_like_logs').delete().eq('id', existingLog.id);
        if (!delErr) {
          await service.from('articles').update({ likes: Math.max(0, currentLikes - 1) }).eq('id', id);
        }
        return false;
      } else {
        const { error: insErr } = await service.from('article_like_logs').insert({
          article_id: id,
          device_id: cleanDeviceId,
          user_id: userId,
        });
        if (!insErr) {
          await service.from('articles').update({ likes: currentLikes + 1 }).eq('id', id);
          return true;
        }
        return false;
      }
    } catch (fallbackErr) {
      console.error("[toggleLike] Article fallback error:", fallbackErr);
      return false;
    }
  }
}
