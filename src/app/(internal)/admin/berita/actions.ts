"use server";

import { requireAdmin } from "@/lib/auth";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { sendDiscordBeritaNotification } from "@/lib/discord";
import { revalidateBeritaCaches } from "@/lib/cache-revalidation";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";

export async function saveBerita(formData: FormData) {
  const { supabase } = await requireAdmin();

  const id = formData.get("id") as string | null;
  const title = formData.get("title") as string;
  const slug = formData.get("slug") as string;
  const category = formData.get("category") as string;
  const excerpt = formData.get("excerpt") as string;
  const content = formData.get("content") as string;
  const image_url = formData.get("image_url") as string;
  const tagsString = formData.get("tags") as string;
  const sendDiscord = formData.get("send_discord") !== "false" && formData.get("send_telegram") !== "false";

  const tags = tagsString ? tagsString.split(",").map((t) => t.trim()) : [];

  const data = {
    title,
    slug,
    category,
    excerpt,
    content,
    image_url,
    tags,
    is_published: true,
  };

  if (id) {
    // Update existing
    const { data: oldBerita } = await supabase
      .from("berita")
      .select("image_url, content")
      .eq("id", id)
      .maybeSingle();

    const { error: updateErr } = await supabase.from("berita").update(data).eq("id", id);
    if (updateErr) {
      throw new Error(updateErr.message || "Gagal memperbarui berita.");
    }
    if (oldBerita) {
      scheduleUnreferencedPublicImageCleanup(
        [oldBerita.image_url, oldBerita.content],
        "admin/berita:save"
      );
    }
  } else {
    // Insert new
    const { data: inserted, error: insertErr } = await supabase
      .from("berita")
      .insert(data)
      .select()
      .single();

    if (insertErr) {
      throw new Error(insertErr.message || "Gagal membuat berita baru.");
    }

    if (sendDiscord && inserted) {
      after(async () => {
        try {
          await sendDiscordBeritaNotification(inserted);
        } catch (e) {
          console.error("Gagal mengirim notif Discord saat saveBerita:", e);
        }
      });
    }
  }

  revalidateBeritaCaches({ fromServerAction: true, slug });
  redirect("/admin/berita");
}
