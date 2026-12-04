"use server";

import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";

export interface UpdateProfileInput {
  full_name?: string;
  avatar_url?: string | null;
  bio?: string | null;
}

export async function updateMyProfile(input: UpdateProfileInput) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { error: "Sesi telah berakhir. Silakan login kembali." };
    }

    // 1. Sanitasi dan validasi keamanan
    const cleanName = input.full_name?.trim().slice(0, 80) || undefined;
    const cleanBio = input.bio !== undefined ? (input.bio ? input.bio.trim().slice(0, 250) : null) : undefined;
    const cleanAvatar = input.avatar_url !== undefined ? (input.avatar_url?.trim() || null) : undefined;

    if (cleanAvatar) {
      const isSafeProxyAvatar =
        cleanAvatar.length <= 500 &&
        cleanAvatar.startsWith("/storage/public_images/") &&
        !cleanAvatar.includes("..") &&
        !/[\s\x00-\x1F\x7F]/.test(cleanAvatar) &&
        !cleanAvatar.split(/[?#]/)[0].toLowerCase().endsWith(".svg");

      let validHttps = isSafeProxyAvatar;
      if (!isSafeProxyAvatar) {
        try {
        const parsed = new URL(cleanAvatar);
        const host = parsed.hostname.toLowerCase();
        const isPrivateOrLocal =
          host === "localhost" ||
          host.endsWith(".local") ||
          host.endsWith(".internal") ||
          /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
          host === "::1";
        validHttps = parsed.protocol === "https:" && !isPrivateOrLocal && !parsed.username && !parsed.password;
        } catch {
          validHttps = false;
        }
      }
      if (!validHttps) {
        return { error: "Format URL foto profil harus menggunakan https:// publik yang valid." };
      }
    }

    const service = getServiceRoleClient();

    let previousAvatarUrl: string | null = null;
    if (cleanAvatar !== undefined) {
      const { data: currentProfile } = await service
        .from("profiles")
        .select("avatar_url")
        .eq("id", user.id)
        .maybeSingle();
      previousAvatarUrl = currentProfile?.avatar_url || null;
    }

    // 2. Siapkan payload pembaruan (Role & Email TERKUNCI & TIDAK BISA DIUBAH)
    const updatePayload: Record<string, any> = {};
    if (cleanName) updatePayload.full_name = cleanName;
    if (cleanAvatar !== undefined) updatePayload.avatar_url = cleanAvatar;
    if (cleanBio !== undefined) updatePayload.bio = cleanBio;

    if (Object.keys(updatePayload).length === 0) {
      return { success: true, profile: { id: user.id } };
    }

    // 3. Eksekusi pembaruan ke public.profiles
    const { error: updateError } = await service
      .from("profiles")
      .update(updatePayload)
      .eq("id", user.id);

    if (updateError) {
      // Jika kolom 'bio' belum dibuat di DB Supabase, lakukan fallback tanpa bio
      if (updateError.message?.includes("bio") || updateError.code === "PGRST204") {
        delete updatePayload.bio;
        const { error: fallbackError } = await service
          .from("profiles")
          .update(updatePayload)
          .eq("id", user.id);

        if (fallbackError) {
          throw new Error(fallbackError.message);
        }
      } else {
        throw new Error(updateError.message);
      }
    }

    // 4. Bersihkan avatar lama dari storage bila terganti/dihapus
    if (
      cleanAvatar !== undefined &&
      previousAvatarUrl &&
      previousAvatarUrl !== cleanAvatar
    ) {
      scheduleUnreferencedPublicImageCleanup([previousAvatarUrl], "updateMyProfile");
    }

    // 5. Sinkronisasi metadata auth.users
    try {
      const metadataPayload: Record<string, any> = {
        full_name: cleanName || user.user_metadata?.full_name,
      };
      if (cleanAvatar !== undefined) {
        metadataPayload.avatar_url = cleanAvatar;
        metadataPayload.avatar_cleared = cleanAvatar === null;
      }
      await supabase.auth.updateUser({
        data: metadataPayload,
      });
    } catch (metaErr) {
      console.warn("[updateMyProfile] Warning saat update auth metadata:", metaErr);
    }

    return {
      success: true,
      profile: {
        id: user.id,
        full_name: cleanName,
        avatar_url: cleanAvatar,
        bio: cleanBio,
      },
    };
  } catch (err: any) {
    console.error("[actions:updateMyProfile] Error:", err);
    return { error: err.message || "Gagal memperbarui profil." };
  }
}

