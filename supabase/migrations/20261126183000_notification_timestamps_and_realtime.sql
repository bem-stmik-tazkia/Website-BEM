-- ============================================================================
-- MIGRATION: 20261126183000_notification_timestamps_and_realtime.sql
-- PURPOSE:
--   1. Tambah kolom reviewed_at pada volunteer_applications agar notifikasi
--      Diterima/Ditolak mencatat waktu keputusan admin (bukan waktu daftar).
--   2. Perbarui set_volunteer_application_status agar mengisi reviewed_at
--      sambil mempertahankan guard & pengecekan kuota dari migrasi sebelumnya.
--   3. Daftarkan tabel notifikasi ke publikasi supabase_realtime secara idempoten.
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. Tambah kolom reviewed_at pada volunteer_applications
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'volunteer_applications'
        AND column_name  = 'reviewed_at'
    ) THEN
      ALTER TABLE public.volunteer_applications
        ADD COLUMN reviewed_at TIMESTAMPTZ;

      -- Backfill data lama yang sudah berstatus accepted / rejected
      UPDATE public.volunteer_applications
         SET reviewed_at = created_at
       WHERE reviewed_at IS NULL
         AND status IN ('accepted', 'rejected');

      RAISE NOTICE 'Kolom reviewed_at ditambahkan ke volunteer_applications.';
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_volunteer_applications_user_reviewed
  ON public.volunteer_applications (user_id, reviewed_at DESC);

-- -----------------------------------------------------------------------
-- 2. Perbarui set_volunteer_application_status agar set reviewed_at = now()
-- -----------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.set_volunteer_application_status(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.set_volunteer_application_status(
  p_application_id UUID,
  p_status         TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app    RECORD;
  v_item   RECORD;
  v_agenda RECORD;
  v_count  INT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_status NOT IN ('accepted', 'rejected', 'pending') THEN
    RAISE EXCEPTION 'STATUS_INVALID:%', p_status;
  END IF;

  SELECT id, agenda_id, item_id, item_name, status
    INTO v_app
    FROM public.volunteer_applications
   WHERE id = p_application_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND';
  END IF;

  IF p_status = 'accepted' THEN
    IF v_app.item_id IS NOT NULL THEN
      SELECT id, quota
        INTO v_item
        FROM public.agenda_items
       WHERE id = v_app.item_id
         FOR UPDATE;

      IF FOUND AND v_item.quota IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count
          FROM public.volunteer_applications
         WHERE agenda_id = v_app.agenda_id
           AND item_id   = v_app.item_id
           AND COALESCE(status, 'accepted') <> 'rejected'
           AND id       <> p_application_id;

        IF v_count >= v_item.quota THEN
          RAISE EXCEPTION 'QUOTA_FULL:%', COALESCE(v_app.item_name, v_app.item_id::TEXT);
        END IF;
      END IF;
    ELSE
      SELECT id, title, max_participants
        INTO v_agenda
        FROM public.agendas
       WHERE id = v_app.agenda_id
         FOR UPDATE;

      IF FOUND AND v_agenda.max_participants IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count
          FROM public.volunteer_applications
         WHERE agenda_id = v_app.agenda_id
           AND COALESCE(status, 'accepted') <> 'rejected'
           AND id       <> p_application_id;

        IF v_count >= v_agenda.max_participants THEN
          RAISE EXCEPTION 'QUOTA_FULL:%', COALESCE(v_agenda.title, v_agenda.id::TEXT);
        END IF;
      END IF;
    END IF;
  END IF;

  UPDATE public.volunteer_applications
     SET status      = p_status,
         reviewed_at = CASE
           WHEN p_status IN ('accepted', 'rejected') THEN now()
           ELSE NULL
         END
   WHERE id = p_application_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT)
  TO service_role;

-- -----------------------------------------------------------------------
-- 3. Pastikan tabel notifikasi terdaftar pada supabase_realtime
-- -----------------------------------------------------------------------
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'volunteer_applications',
    'article_audit_log',
    'articles',
    'article_revisions',
    'saran_aduan',
    'agendas',
    'berita'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY v_tables LOOP
      IF to_regclass('public.' || v_table) IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1
            FROM pg_publication_tables
           WHERE pubname   = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename  = v_table
        ) THEN
          BEGIN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
            RAISE NOTICE 'Tabel public.% ditambahkan ke supabase_realtime.', v_table;
          EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'Lewati penambahan supabase_realtime untuk %: %', v_table, SQLERRM;
          END;
        END IF;
      END IF;
    END LOOP;
  END IF;
END $$;
