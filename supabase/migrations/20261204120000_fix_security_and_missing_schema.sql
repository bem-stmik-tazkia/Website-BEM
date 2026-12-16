-- ============================================================================
-- MIGRATION: 20261204120000_fix_security_and_missing_schema.sql
-- DESKRIPSI:
--   Migrasi korektif idempotent untuk menambal celah RLS/RPC historis dan
--   menyelaraskan skema database dengan kode aplikasi saat ini:
--     1. Mengunci ulang RLS article_like_logs (hanya admin SELECT, tanpa tulis langsung)
--     2. Mengeraskan check/toggle like (anti-spoof auth.uid() & isolasi user_id IS NULL)
--     3. Memulihkan cooldown view + app.allow_stats_update pada record_*_view
--     4. Mengeraskan trigger enforce_article_update_rules
--     5. Menyediakan RPC withdraw_article_submission(p_article_id UUID)
--     6. Menambahkan kolom agendas.registration_open_at, agenda_items.quota_rules,
--        dan volunteer_applications.slot_bucket bila belum ada
--     7. Memperbarui check_app_secrets_allowed_keys agar mencakup webhook Discord
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. KUNCI ULANG RLS & INDEX UNIK: article_like_logs / berita_like_logs
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  pol RECORD;
BEGIN
  IF to_regclass('public.article_like_logs') IS NOT NULL THEN
    ALTER TABLE public.article_like_logs ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.article_like_logs FROM PUBLIC, anon, authenticated;

    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'article_like_logs'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.article_like_logs', pol.policyname);
    END LOOP;

    CREATE POLICY "Admins can view article like logs"
      ON public.article_like_logs FOR SELECT TO authenticated
      USING (public.is_admin());
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.article_like_logs') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'article_like_logs_article_id_device_id_key'
        AND conrelid = 'public.article_like_logs'::regclass
    ) THEN
      ALTER TABLE public.article_like_logs
        DROP CONSTRAINT article_like_logs_article_id_device_id_key;
    END IF;
  END IF;

  IF to_regclass('public.berita_like_logs') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'berita_like_logs_berita_id_device_id_key'
        AND conrelid = 'public.berita_like_logs'::regclass
    ) THEN
      ALTER TABLE public.berita_like_logs
        DROP CONSTRAINT berita_like_logs_berita_id_device_id_key;
    END IF;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_user
  ON public.article_like_logs (article_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_anon
  ON public.article_like_logs (article_id, device_id)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_user
  ON public.berita_like_logs (berita_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_anon
  ON public.berita_like_logs (berita_id, device_id)
  WHERE user_id IS NULL;


-- ----------------------------------------------------------------------------
-- 2. KERASKAN RPC CHECK & TOGGLE LIKE (ANTI-SPOOF & MULTI-USER ISOLATED)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_article_liked(
  p_article_id UUID,
  p_device_id TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := COALESCE(
    auth.uid(),
    CASE WHEN current_setting('role', true) = 'service_role' THEN p_user_id ELSE NULL END
  );
  v_device_id TEXT;
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));

  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1 FROM public.article_like_logs
      WHERE article_id = p_article_id
        AND user_id = v_user_id
    );
  END IF;

  IF length(v_device_id) >= 5 THEN
    RETURN EXISTS (
      SELECT 1 FROM public.article_like_logs
      WHERE article_id = p_article_id
        AND device_id = v_device_id
        AND user_id IS NULL
    );
  END IF;

  RETURN false;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.toggle_article_like(
  p_article_id UUID,
  p_device_id TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := COALESCE(
    auth.uid(),
    CASE WHEN current_setting('role', true) = 'service_role' THEN p_user_id ELSE NULL END
  );
  v_device_id TEXT;
  v_already_liked BOOLEAN;
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL OR to_regclass('public.articles') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_already_liked := public.check_article_liked(p_article_id, v_device_id, v_user_id);

  IF v_already_liked THEN
    IF v_user_id IS NOT NULL THEN
      DELETE FROM public.article_like_logs
       WHERE article_id = p_article_id
         AND user_id = v_user_id;
    ELSE
      DELETE FROM public.article_like_logs
       WHERE article_id = p_article_id
         AND device_id = v_device_id
         AND user_id IS NULL;
    END IF;

    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.articles
         SET likes = GREATEST(0, COALESCE(likes, 0) - 1)
       WHERE id = p_article_id;
    END IF;

    RETURN false;
  ELSE
    IF v_user_id IS NOT NULL THEN
      INSERT INTO public.article_like_logs (article_id, device_id, user_id)
        VALUES (p_article_id, v_device_id, v_user_id)
        ON CONFLICT (article_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    ELSE
      INSERT INTO public.article_like_logs (article_id, device_id, user_id)
        VALUES (p_article_id, v_device_id, NULL)
        ON CONFLICT (article_id, device_id) WHERE user_id IS NULL DO NOTHING;
    END IF;

    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.articles
         SET likes = COALESCE(likes, 0) + 1
       WHERE id = p_article_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_berita_liked(
  p_berita_id UUID,
  p_device_id TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := COALESCE(
    auth.uid(),
    CASE WHEN current_setting('role', true) = 'service_role' THEN p_user_id ELSE NULL END
  );
  v_device_id TEXT;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));

  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1 FROM public.berita_like_logs
      WHERE berita_id = p_berita_id
        AND user_id = v_user_id
    );
  END IF;

  IF length(v_device_id) >= 5 THEN
    RETURN EXISTS (
      SELECT 1 FROM public.berita_like_logs
      WHERE berita_id = p_berita_id
        AND device_id = v_device_id
        AND user_id IS NULL
    );
  END IF;

  RETURN false;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.check_berita_liked(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_berita_liked(UUID, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.toggle_berita_like(
  p_berita_id UUID,
  p_device_id TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := COALESCE(
    auth.uid(),
    CASE WHEN current_setting('role', true) = 'service_role' THEN p_user_id ELSE NULL END
  );
  v_device_id TEXT;
  v_already_liked BOOLEAN;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_already_liked := public.check_berita_liked(p_berita_id, v_device_id, v_user_id);

  IF v_already_liked THEN
    IF v_user_id IS NOT NULL THEN
      DELETE FROM public.berita_like_logs
       WHERE berita_id = p_berita_id
         AND user_id = v_user_id;
    ELSE
      DELETE FROM public.berita_like_logs
       WHERE berita_id = p_berita_id
         AND device_id = v_device_id
         AND user_id IS NULL;
    END IF;

    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.berita
         SET likes = GREATEST(0, COALESCE(likes, 0) - 1)
       WHERE id = p_berita_id;
    END IF;

    RETURN false;
  ELSE
    IF v_user_id IS NOT NULL THEN
      INSERT INTO public.berita_like_logs (berita_id, device_id, user_id)
        VALUES (p_berita_id, v_device_id, v_user_id)
        ON CONFLICT (berita_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    ELSE
      INSERT INTO public.berita_like_logs (berita_id, device_id, user_id)
        VALUES (p_berita_id, v_device_id, NULL)
        ON CONFLICT (berita_id, device_id) WHERE user_id IS NULL DO NOTHING;
    END IF;

    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.berita
         SET likes = COALESCE(likes, 0) + 1
       WHERE id = p_berita_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.toggle_berita_like(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_berita_like(UUID, TEXT, UUID) TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. PULIHKAN COOLDOWN & STATS INTEGRITY FLAG PADA record_*_view
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_article_view(
  p_article_id UUID,
  p_device_id TEXT,
  p_cooldown_hours INT DEFAULT 24
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_last_viewed TIMESTAMPTZ;
  v_cooldown_until TIMESTAMPTZ;
  v_cooldown_hours INT;
  v_device_id TEXT;
BEGIN
  IF to_regclass('public.article_view_logs') IS NULL OR to_regclass('public.articles') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_cooldown_hours := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));

  IF v_user_id IS NOT NULL THEN
    SELECT viewed_at INTO v_last_viewed
      FROM public.article_view_logs
     WHERE article_id = p_article_id
       AND user_id = v_user_id
     ORDER BY viewed_at DESC
     LIMIT 1;
  ELSE
    SELECT viewed_at INTO v_last_viewed
      FROM public.article_view_logs
     WHERE article_id = p_article_id
       AND device_id = v_device_id
       AND user_id IS NULL
     ORDER BY viewed_at DESC
     LIMIT 1;
  END IF;

  v_cooldown_until := v_last_viewed + (v_cooldown_hours || ' hours')::interval;

  IF v_last_viewed IS NULL OR now() > v_cooldown_until THEN
    INSERT INTO public.article_view_logs (article_id, device_id, user_id)
      VALUES (p_article_id, v_device_id, v_user_id);

    PERFORM set_config('app.allow_stats_update', 'true', true);

    UPDATE public.articles
       SET views = COALESCE(views, 0) + 1
     WHERE id = p_article_id;

    RETURN true;
  ELSE
    RETURN false;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_berita_view(
  p_berita_id UUID,
  p_device_id TEXT,
  p_cooldown_hours INT DEFAULT 24
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_last_viewed TIMESTAMPTZ;
  v_cooldown_until TIMESTAMPTZ;
  v_cooldown_hours INT;
  v_device_id TEXT;
BEGIN
  IF to_regclass('public.berita_view_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_cooldown_hours := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));

  IF v_user_id IS NOT NULL THEN
    SELECT viewed_at INTO v_last_viewed
      FROM public.berita_view_logs
     WHERE berita_id = p_berita_id
       AND user_id = v_user_id
     ORDER BY viewed_at DESC
     LIMIT 1;
  ELSE
    SELECT viewed_at INTO v_last_viewed
      FROM public.berita_view_logs
     WHERE berita_id = p_berita_id
       AND device_id = v_device_id
       AND user_id IS NULL
     ORDER BY viewed_at DESC
     LIMIT 1;
  END IF;

  v_cooldown_until := v_last_viewed + (v_cooldown_hours || ' hours')::interval;

  IF v_last_viewed IS NULL OR now() > v_cooldown_until THEN
    INSERT INTO public.berita_view_logs (berita_id, device_id, user_id)
      VALUES (p_berita_id, v_device_id, v_user_id);

    PERFORM set_config('app.allow_stats_update', 'true', true);

    UPDATE public.berita
       SET views = COALESCE(views, 0) + 1
     WHERE id = p_berita_id;

    RETURN true;
  ELSE
    RETURN false;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_berita_view(UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_berita_view(UUID, TEXT, INT) TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 4. KERASKAN TRIGGER enforce_article_update_rules
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_article_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() OR current_setting('role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Pembaruan counters views/likes dari RPC resmi: pastikan kolom editorial tidak tersentuh
  IF current_setting('app.allow_stats_update', true) = 'true' THEN
    IF NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.slug IS DISTINCT FROM OLD.slug
       OR NEW.content IS DISTINCT FROM OLD.content
       OR NEW.cover_url IS DISTINCT FROM OLD.cover_url
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.review_note IS DISTINCT FROM OLD.review_note
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
       OR NEW.published_at IS DISTINCT FROM OLD.published_at
    THEN
      RAISE EXCEPTION 'Pelanggaran keamanan: pembaruan statistik tidak boleh mengubah isi artikel.';
    END IF;
    RETURN NEW;
  END IF;

  -- Penarikan artikel ke draf oleh penulis lewat RPC withdraw_article_submission
  IF current_setting('app.allow_article_withdraw', true) = 'true' THEN
    IF NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.status <> 'draft'
       OR OLD.status NOT IN ('pending', 'published')
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.review_note IS DISTINCT FROM OLD.review_note
    THEN
      RAISE EXCEPTION 'Pelanggaran keamanan: operasi penarikan artikel tidak valid.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.author_id <> OLD.author_id THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: author_id tidak boleh diubah.';
  END IF;

  IF OLD.status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'Artikel berstatus % terkunci dan tidak dapat diedit langsung.', OLD.status;
  END IF;

  IF NEW.status NOT IN ('draft', 'pending') THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: Mahasiswa tidak diizinkan mengubah status ke %.', NEW.status;
  END IF;

  IF NEW.published_at IS NOT NULL AND OLD.published_at IS NULL THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: Hanya admin yang dapat mempublikasikan artikel.';
  END IF;

  IF NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: reviewed_by hanya dapat diisi oleh admin.';
  END IF;

  IF NEW.review_note IS NOT NULL AND NEW.review_note IS DISTINCT FROM OLD.review_note THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: review_note tidak boleh diubah oleh mahasiswa.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_article_update_rules ON public.articles;
CREATE TRIGGER trg_enforce_article_update_rules
  BEFORE UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.enforce_article_update_rules();

REVOKE ALL ON FUNCTION public.enforce_article_update_rules() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 5. RPC PENARIKAN ARTIKEL OLEH PENULIS: withdraw_article_submission(UUID)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.withdraw_article_submission(
  p_article_id UUID
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_article RECORD;
  v_was_published BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT id, author_id, status
    INTO v_article
    FROM public.articles
   WHERE id = p_article_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Artikel tidak ditemukan.';
  END IF;

  IF v_article.author_id <> v_uid THEN
    RAISE EXCEPTION 'Forbidden: Anda tidak memiliki izin untuk artikel ini.';
  END IF;

  IF v_article.status NOT IN ('pending', 'published') THEN
    RAISE EXCEPTION 'Hanya artikel berstatus pending atau published yang dapat ditarik ke draf.';
  END IF;

  v_was_published := (v_article.status = 'published');

  PERFORM set_config('app.allow_article_withdraw', 'true', true);

  UPDATE public.articles
     SET status = 'draft',
         submitted_at = CASE WHEN status = 'pending' THEN NULL ELSE submitted_at END,
         updated_at = now()
   WHERE id = p_article_id;

  IF v_was_published AND to_regclass('public.article_revisions') IS NOT NULL THEN
    UPDATE public.article_revisions
       SET status = 'rejected',
           review_note = 'Revisi ditutup otomatis karena artikel induk ditarik kembali ke draf oleh penulis.',
           updated_at = now()
     WHERE article_id = p_article_id
       AND status IN ('draft', 'pending');
  END IF;

  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.withdraw_article_submission(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_article_submission(UUID) TO authenticated;


-- ----------------------------------------------------------------------------
-- 6. KOLOM AGENDA & PENDAFTARAN YANG BELUM TERCATAT DI MIGRASI LOKAL
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.agendas') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'agendas' AND column_name = 'registration_open_at'
  ) THEN
    ALTER TABLE public.agendas ADD COLUMN registration_open_at TIMESTAMPTZ;
  END IF;

  IF to_regclass('public.agenda_items') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'agenda_items' AND column_name = 'quota_rules'
  ) THEN
    ALTER TABLE public.agenda_items ADD COLUMN quota_rules JSONB;
  END IF;

  IF to_regclass('public.volunteer_applications') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'volunteer_applications' AND column_name = 'slot_bucket'
  ) THEN
    ALTER TABLE public.volunteer_applications ADD COLUMN slot_bucket TEXT;
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- 7. PERBARUI CHECK CONSTRAINT app_secrets AGAR MENCAKUP DISCORD WEBHOOKS
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    ALTER TABLE public.app_secrets
      DROP CONSTRAINT IF EXISTS check_app_secrets_allowed_keys;

    ALTER TABLE public.app_secrets
      ADD CONSTRAINT check_app_secrets_allowed_keys
      CHECK (
        key IN (
          'telegram_bot_token',
          'telegram_chat_id',
          'google_sheets_webhook_url',
          'excel_view_url',
          'discord_berita_webhook_url',
          'discord_pengumuman_webhook_url'
        )
      ) NOT VALID;

    ALTER TABLE public.app_secrets
      VALIDATE CONSTRAINT check_app_secrets_allowed_keys;
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- 8. HARDENING POLICY STORAGE.OBJECTS PADA BUCKET public_images
-- ----------------------------------------------------------------------------
-- Menghapus policy "Public read public_images" (broad SELECT) agar anon/publik
-- tidak dapat me-list seluruh file di bucket via API, sambil tetap mengizinkan
-- akses langsung URL file CDN karena public_images adalah public bucket.
-- Admin tetap dapat melakukan listing lewat policy "Admin read public_images".
DO $$
BEGIN
  DROP POLICY IF EXISTS "Public read public_images" ON storage.objects;
  DROP POLICY IF EXISTS "Admin read public_images" ON storage.objects;

  CREATE POLICY "Admin read public_images"
    ON storage.objects
    FOR SELECT
    TO authenticated
    USING (
      bucket_id = 'public_images'
      AND public.is_admin()
    );
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Lewati pembaruan policy storage.objects public_images: %', SQLERRM;
END $$;
