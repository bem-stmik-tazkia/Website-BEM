import { verifyAdminApi } from "@/lib/auth";
import { NextResponse } from "next/server";
import { sendDiscordBeritaNotification } from "@/lib/discord";
import { revalidateBeritaCaches } from "@/lib/cache-revalidation";
import { scheduleUnreferencedPublicImageCleanup } from "@/lib/storage-cleanup";

export async function POST(req: Request) {
  try {
    // Auth guard – only admin can create/update berita
    const auth = await verifyAdminApi();
    if (!auth.authorized) {
      return auth.response;
    }
    const { supabase } = auth;

    const body = await req.json();
    const {
      id,
      title,
      slug,
      category,
      excerpt,
      content,
      image_url,
      tags,
      is_published,
      send_discord,
      send_telegram,
    } = body;

    if (
      typeof title !== "string" || !title.trim() ||
      typeof slug !== "string" || !slug.trim() ||
      typeof excerpt !== "string" || !excerpt.trim() ||
      typeof content !== "string" || !content.trim()
    ) {
      return NextResponse.json(
        { error: "Field wajib tidak boleh kosong dan harus berupa teks" },
        { status: 400 }
      );
    }

    const data = {
      title: title.trim(),
      slug: slug.trim(),
      category: typeof category === "string" ? category.trim() : category,
      excerpt: excerpt.trim(),
      content: content.trim(),
      image_url: typeof image_url === "string" ? image_url.trim() || null : null,
      tags: Array.isArray(tags) ? tags : [],
      is_published: is_published ?? true,
    };

    let savedBerita = null;

    if (id) {
      const { data: oldBerita } = await supabase
        .from("berita")
        .select("image_url, content")
        .eq("id", id)
        .maybeSingle();

      const { data: updated, error } = await supabase
        .from("berita")
        .update(data)
        .eq("id", id)
        .select()
        .single();
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          return NextResponse.json(
            { error: "Slug berita sudah digunakan. Gunakan judul atau slug lain." },
            { status: 409 }
          );
        }
        throw error;
      }
      savedBerita = updated;
      if (oldBerita) {
        scheduleUnreferencedPublicImageCleanup(
          [oldBerita.image_url, oldBerita.content],
          "api/admin/berita:update"
        );
      }
    } else {
      const { data: inserted, error } = await supabase
        .from("berita")
        .insert(data)
        .select()
        .single();
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          return NextResponse.json(
            { error: "Slug berita sudah digunakan. Gunakan judul atau slug lain." },
            { status: 409 }
          );
        }
        throw error;
      }
      savedBerita = inserted;
    }

    revalidateBeritaCaches({ fromServerAction: false, slug: savedBerita?.slug });

    // Discord notification logic:
    // Hanya kirim otomatis untuk berita baru (!id) yang dipublikasikan.
    // Saat edit berita yang sudah ada (id ada), JANGAN kirim kecuali admin mengaktifkan kirim ulang secara eksplisit.
    const broadcastFlag = send_discord !== undefined ? send_discord : send_telegram;
    let discordResult: { ok: boolean; channel?: string; error?: string } | null = null;
    const shouldSendDiscord = id
      ? broadcastFlag === true && data.is_published
      : data.is_published && broadcastFlag !== false;

    if (shouldSendDiscord && savedBerita) {
      try {
        discordResult = await sendDiscordBeritaNotification(savedBerita);
      } catch (discordErr: unknown) {
        const msg = discordErr instanceof Error ? discordErr.message : "Error sending Discord";
        console.error("Gagal mengirim notifikasi Discord:", msg);
        discordResult = { ok: false, error: "Gagal mengirim notifikasi Discord" };
      }
    }

    return NextResponse.json({
      ok: true,
      data: savedBerita,
      discord: discordResult,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal Server Error";
    console.error("Save berita error:", msg);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
