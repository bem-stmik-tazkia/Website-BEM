import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractPublicImagePathsFromText,
  collectPublicImagePathsFromUnknown,
  collectLegacySupabasePublicImagePathsFromUnknown,
  normalizePublicImageUrlToProxy,
  replacePublicImagePathsInText,
  replacePublicImagePathsInUnknown,
  toPublicStorageProxyUrl,
} from "@/lib/storage-paths";
import { getSafeAgendaImageUrl } from "@/lib/registration-utils";
import { extractOwnCertificateStoragePath } from "@/lib/certificate-utils";
import { resolveNotificationImageUrl } from "@/lib/notification-utils";

const SUPABASE_HOST = "https://dfeokmrfwgrufruieunh.supabase.co";

test("extractPublicImagePathsFromText handles Supabase public URLs and same-origin proxy URLs", () => {
  assert.deepEqual(
    extractPublicImagePathsFromText(
      `${SUPABASE_HOST}/storage/v1/object/public/public_images/kabinet/cuzvqx7aoe_1789191470146.png?t=123`
    ),
    ["kabinet/cuzvqx7aoe_1789191470146.png"]
  );

  assert.deepEqual(
    extractPublicImagePathsFromText(
      "/storage/public_images/dokumentasi/foto%20kegiatan.webp"
    ),
    ["dokumentasi/foto kegiatan.webp"]
  );

  assert.deepEqual(
    extractPublicImagePathsFromText(
      "/storage/v1/object/public/public_images/berita/cover.jpg"
    ),
    ["berita/cover.jpg"]
  );
});

test("extractPublicImagePathsFromText extracts inline <img> URLs from HTML and deduplicates", () => {
  const html = `
    <p>Paragraf pembuka</p>
    <img src="${SUPABASE_HOST}/storage/v1/object/public/public_images/artikel/inline1.png" alt="satu" />
    <img src="/storage/public_images/berita/inline2.webp" alt="dua" />
    <img src="${SUPABASE_HOST}/storage/v1/object/public/public_images/artikel/inline1.png?width=800" />
    <img src="https://example.com/storage/v1/object/public/public_images/external/ignore.png" />
  `;

  assert.deepEqual(extractPublicImagePathsFromText(html), [
    "artikel/inline1.png",
    "berita/inline2.webp",
  ]);
});

test("extractPublicImagePathsFromText ignores third-party hosts, non-storage paths, and path traversal", () => {
  assert.deepEqual(extractPublicImagePathsFromText(""), []);
  assert.deepEqual(extractPublicImagePathsFromText(null), []);
  assert.deepEqual(extractPublicImagePathsFromText("/posters/default-lomba.svg"), []);
  assert.deepEqual(
    extractPublicImagePathsFromText(
      "https://evil.example.com/storage/v1/object/public/public_images/kabinet/test.png"
    ),
    []
  );
  assert.deepEqual(
    extractPublicImagePathsFromText("/storage/public_images/../private/secret.png"),
    []
  );
  assert.deepEqual(
    extractPublicImagePathsFromText(
      `${SUPABASE_HOST}/storage/v1/object/public/public_images/./kabinet/../secret.png`
    ),
    []
  );
});

test("collectPublicImagePathsFromUnknown recursively collects nested arrays, JSONB objects, and HTML", () => {
  const payload = {
    image_url: `${SUPABASE_HOST}/storage/v1/object/public/public_images/kegiatan/poster.png`,
    gallery: [
      `${SUPABASE_HOST}/storage/v1/object/public/public_images/dokumentasi/galeri1.jpg`,
      "/storage/public_images/dokumentasi/galeri2.jpg",
    ],
    kabinet: {
      pengurus_inti: [
        { nama: "Ketua", foto: `${SUPABASE_HOST}/storage/v1/object/public/public_images/kabinet/ketua.webp` },
      ],
      departemen: [
        {
          nama: "Kominfo",
          anggota: [
            { foto: "/storage/public_images/kabinet/staff1.png" },
          ],
        },
      ],
    },
    description: `<p>Detail: <img src="${SUPABASE_HOST}/storage/v1/object/public/public_images/kegiatan/inline.png"></p>`,
    count: 42,
    active: true,
  };

  assert.deepEqual(collectPublicImagePathsFromUnknown(payload), [
    "kegiatan/poster.png",
    "dokumentasi/galeri1.jpg",
    "dokumentasi/galeri2.jpg",
    "kabinet/ketua.webp",
    "kabinet/staff1.png",
    "kegiatan/inline.png",
  ]);
});

test("replacePublicImagePathsInText rewrites moved paths in Supabase, proxy, and HTML URLs safely", () => {
  const pathMap = new Map<string, string>([
    ["artikel/avatar lama.jpg", "avatars/avatar lama.jpg"],
    ["kabinet/galeri_01.png", "dokumentasi/galeri_01.png"],
  ]);

  const directRes = replacePublicImagePathsInText(
    `${SUPABASE_HOST}/storage/v1/object/public/public_images/artikel/avatar%20lama.jpg?t=99`,
    pathMap
  );
  assert.equal(directRes.changed, true);
  assert.equal(
    directRes.value,
    `${SUPABASE_HOST}/storage/v1/object/public/public_images/avatars/avatar%20lama.jpg?t=99`
  );

  const htmlRes = replacePublicImagePathsInText(
    `<p><img src="/storage/public_images/kabinet/galeri_01.png" /><img src="https://evil.com/storage/v1/object/public/public_images/artikel/avatar%20lama.jpg" /></p>`,
    pathMap
  );
  assert.equal(htmlRes.changed, true);
  assert.equal(
    htmlRes.value,
    `<p><img src="/storage/public_images/dokumentasi/galeri_01.png" /><img src="https://evil.com/storage/v1/object/public/public_images/artikel/avatar%20lama.jpg" /></p>`
  );

  const traversalRes = replacePublicImagePathsInText(
    `${SUPABASE_HOST}/storage/v1/object/public/public_images/./artikel/../artikel/avatar%20lama.jpg`,
    pathMap
  );
  assert.equal(traversalRes.changed, false);
});

test("replacePublicImagePathsInUnknown updates nested objects and arrays without touching unrelated fields", () => {
  const pathMap = new Map<string, string>([
    ["kabinet/speaker1.png", "kegiatan/speaker1.png"],
    ["kabinet/gal1.jpg", "dokumentasi/gal1.jpg"],
  ]);

  const input = {
    speakers: [{ name: "Pemateri", photo: `${SUPABASE_HOST}/storage/v1/object/public/public_images/kabinet/speaker1.png` }],
    gallery: ["/storage/public_images/kabinet/gal1.jpg", "https://cdn.example.com/keep.jpg"],
    unchangedNum: 123,
  };

  const res = replacePublicImagePathsInUnknown(input, pathMap);
  assert.equal(res.changed, true);
  assert.deepEqual(res.value, {
    speakers: [{ name: "Pemateri", photo: `${SUPABASE_HOST}/storage/v1/object/public/public_images/kegiatan/speaker1.png` }],
    gallery: ["/storage/public_images/dokumentasi/gal1.jpg", "https://cdn.example.com/keep.jpg"],
    unchangedNum: 123,
  });

  const noMatchRes = replacePublicImagePathsInUnknown({ ok: true, count: 1 }, pathMap);
  assert.equal(noMatchRes.changed, false);
});

test("toPublicStorageProxyUrl and normalizePublicImageUrlToProxy create clean domain-independent proxy URLs", () => {
  assert.equal(
    toPublicStorageProxyUrl("avatars/foto saya.png"),
    "/storage/public_images/avatars/foto%20saya.png"
  );
  assert.throws(() => toPublicStorageProxyUrl("../secret.png"));

  assert.equal(
    normalizePublicImageUrlToProxy(
      `${SUPABASE_HOST}/storage/v1/object/public/public_images/berita/cover.webp?t=12345`
    ),
    "/storage/public_images/berita/cover.webp"
  );
  assert.equal(
    normalizePublicImageUrlToProxy("https://images.unsplash.com/photo-123"),
    "https://images.unsplash.com/photo-123"
  );
});

test("collectLegacySupabasePublicImagePathsFromUnknown and preferProxy rewrite normalize legacy DB links cleanly", () => {
  const legacyRecord = {
    avatar_url: `${SUPABASE_HOST}/storage/v1/object/public/public_images/avatars/u1.png?t=99`,
    already_proxy: "/storage/public_images/berita/b1.jpg",
    html: `<p><img src="${SUPABASE_HOST}/storage/v1/object/public/public_images/berita/b2.webp?v=2"></p>`,
  };

  assert.deepEqual(collectLegacySupabasePublicImagePathsFromUnknown(legacyRecord), [
    "avatars/u1.png",
    "berita/b2.webp",
  ]);

  const rewriteMap = new Map<string, string>([
    ["avatars/u1.png", "avatars/u1.png"],
    ["berita/b2.webp", "berita/b2.webp"],
  ]);
  const res = replacePublicImagePathsInUnknown(legacyRecord, rewriteMap, { preferProxy: true });
  assert.equal(res.changed, true);
  assert.deepEqual(res.value, {
    avatar_url: "/storage/public_images/avatars/u1.png",
    already_proxy: "/storage/public_images/berita/b1.jpg",
    html: '<p><img src="/storage/public_images/berita/b2.webp"></p>',
  });
});

test("validators and notification helpers support /storage/public_images/ proxy URLs cleanly", () => {
  assert.deepEqual(getSafeAgendaImageUrl("/storage/public_images/kegiatan/soal1.png"), {
    href: "/storage/public_images/kegiatan/soal1.png",
  });
  assert.equal(getSafeAgendaImageUrl("/storage/public_images/../secret.png"), null);
  assert.equal(getSafeAgendaImageUrl("/storage/public_images/kegiatan/xss.svg"), null);

  assert.equal(
    extractOwnCertificateStoragePath("/storage/public_images/certificates/background/bg.png"),
    "certificates/background/bg.png"
  );
  assert.equal(extractOwnCertificateStoragePath("/storage/public_images/certificates/../hack.png"), null);

  const absNotifUrl = resolveNotificationImageUrl("/storage/public_images/berita/cover.jpg");
  assert.ok(absNotifUrl && absNotifUrl.startsWith("https://") && absNotifUrl.endsWith("/storage/public_images/berita/cover.jpg"));
});
