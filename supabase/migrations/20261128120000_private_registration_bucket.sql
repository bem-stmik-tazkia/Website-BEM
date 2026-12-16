-- Private bucket untuk bukti pembayaran pendaftaran kegiatan/lomba.
-- File lama di bucket public_images tidak disentuh.

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'registration_private',
      'registration_private',
      false,
      2097152,
      ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    )
    ON CONFLICT (id) DO UPDATE SET
      public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Admin read registration_private" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin delete registration_private" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin write registration_private" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin update registration_private" ON storage.objects';

    -- Hanya admin terverifikasi (atau service_role yang bypass RLS) yang dapat membaca/menghapus file di bucket private.
    -- Upload peserta dilakukan lewat endpoint server (/api/volunteer/upload) dengan service_role setelah cek login & rate limit.
    EXECUTE 'CREATE POLICY "Admin read registration_private" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = ''registration_private'' AND public.is_admin())';
    EXECUTE 'CREATE POLICY "Admin delete registration_private" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = ''registration_private'' AND public.is_admin())';
  END IF;

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'POLICY STORAGE registration_private TIDAK TERPASANG - pasang manual: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
END $$;
