"use server";

import { requireAdmin } from "@/lib/auth";
import { KabinetProfile } from "@/types/kabinet";
import { revalidateKabinetCaches } from "@/lib/cache-revalidation";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";

export async function saveKabinetProfile(
  profile: KabinetProfile
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const { supabase } = await requireAdmin();

    if (profile.id) {
      const { data: oldKabinet } = await supabase
        .from("kabinet_profiles")
        .select("pengurus_inti, proker_utama, departemen")
        .eq("id", profile.id)
        .maybeSingle();

      const { error } = await supabase
        .from("kabinet_profiles")
        .update({
          periode: profile.periode,
          nama_kabinet: profile.nama_kabinet,
          visi: profile.visi,
          misi: profile.misi,
          pengurus_inti: profile.pengurus_inti,
          proker_utama: profile.proker_utama,
          departemen: profile.departemen,
          updated_at: new Date().toISOString(),
        })
        .eq("id", profile.id);

      if (error) throw new Error(error.message);

      if (oldKabinet) {
        scheduleUnreferencedPublicImageCleanup([oldKabinet], "saveKabinetProfile");
      }
    } else {
      const { error: resetError } = await supabase
        .from("kabinet_profiles")
        .update({ is_active: false })
        .neq("id", "00000000-0000-0000-0000-000000000000");

      if (resetError) throw new Error(resetError.message);

      const { error } = await supabase
        .from("kabinet_profiles")
        .insert({
          ...profile,
          is_active: true,
        });

      if (error) throw new Error(error.message);
    }

    revalidateKabinetCaches();

    return { success: true };
  } catch (err) {
    console.error("[saveKabinetProfile] Error:", err);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Gagal menyimpan profil kabinet.",
    };
  }
}
