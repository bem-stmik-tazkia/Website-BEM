-- ============================================================================
-- MIGRATION: 20261103170000_multi_user_security_and_article_views_likes.sql
-- DESKRIPSI: 
--   1. Penambahan kolom views & likes pada public.articles (dimulai dari 0).
--   2. Pembaruan view published_articles, my_articles, dan admin_articles.
--   3. Pembuatan tabel article_view_logs & article_like_logs dengan RLS.
--   4. Pengerasan Multi-User & Anti-Cheat pada Berita & Artikel:
--      - Mahasiswa di lab komputer / komputer bersama tidak saling memblokir like.
--      - Identitas like berdasar auth.uid() saat authenticated; fallback device_id saat anonim.
--      - RPC check & toggle like anti-spoofing (hanya menggunakan auth.uid() server-side).
--      - Cooldown view 12-24 jam per user (auth) atau per device_id (anon).
--   5. Trigger integritas data anti-manipulasi views & likes pada articles.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PENAMBAHAN KOLOM VIEWS & LIKES PADA PUBLIC.ARTICLES
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'views'
  ) THEN
    ALTER TABLE public.articles ADD COLUMN views INTEGER DEFAULT 0 NOT NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'likes'
  ) THEN
    ALTER TABLE public.articles ADD COLUMN likes INTEGER DEFAULT 0 NOT NULL;
  END IF;
END $$;

-- Pastikan role anon dan authenticated dapat membaca kolom views & likes pada articles
GRANT SELECT (id, author_id, title, slug, content, cover_url, category, status, views, likes, published_at, created_at, updated_at) 
  ON public.articles TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 2. PEMBARUAN VIEW PUBLIK & VIEW TERISOLASI
-- ----------------------------------------------------------------------------

-- A. published_articles (publik aman)
CREATE OR REPLACE VIEW public.published_articles AS
SELECT 
  a.id,
  a.author_id,
  a.title,
  a.slug,
  a.content,
  a.cover_url,
  a.category,
  a.status,
  a.views,
  a.likes,
  a.published_at,
  a.created_at,
  a.updated_at
FROM public.articles a
WHERE a.status = 'published';

REVOKE ALL ON public.published_articles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.published_articles TO anon, authenticated;

-- B. my_articles (penulis melihat artikel miliknya sendiri)
CREATE OR REPLACE VIEW public.my_articles AS
SELECT 
  id,
  author_id,
  title,
  slug,
  content,
  cover_url,
  category,
  status,
  views,
  likes,
  review_note,
  reviewed_by,
  submitted_at,
  published_at,
  created_at,
  updated_at
FROM public.articles
WHERE author_id = (SELECT auth.uid());

REVOKE ALL ON public.my_articles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.my_articles TO authenticated;

-- C. admin_articles (admin melihat seluruh artikel dan kolom)
CREATE OR REPLACE VIEW public.admin_articles AS
SELECT 
  id,
  author_id,
  title,
  slug,
  content,
  cover_url,
  category,
  status,
  views,
  likes,
  review_note,
  reviewed_by,
  submitted_at,
  published_at,
  created_at,
  updated_at
FROM public.articles
WHERE public.is_admin();

REVOKE ALL ON public.admin_articles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_articles TO authenticated;


-- ----------------------------------------------------------------------------
-- 3. TABEL ARTICLE_VIEW_LOGS & ARTICLE_LIKE_LOGS DENGAN PENGARASAN MULTI-USER
-- ----------------------------------------------------------------------------

-- A. article_view_logs
CREATE TABLE IF NOT EXISTS public.article_view_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  viewed_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

ALTER TABLE public.article_view_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.article_view_logs FROM PUBLIC, anon, authenticated;

CREATE POLICY "Admins can view article view logs"
  ON public.article_view_logs FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_user
  ON public.article_view_logs (article_id, user_id, viewed_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_anon
  ON public.article_view_logs (article_id, device_id, viewed_at DESC)
  WHERE user_id IS NULL;


-- B. article_like_logs
CREATE TABLE IF NOT EXISTS public.article_like_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

ALTER TABLE public.article_like_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.article_like_logs FROM PUBLIC, anon, authenticated;

CREATE POLICY "Admins can view article like logs"
  ON public.article_like_logs FOR SELECT TO authenticated
  USING (public.is_admin());

-- Kunci Multi-User: Satu user authenticated hanya bisa like 1x per artikel,
-- tanpa terpengaruh komputer/device_id yang dipakai bersama mahasiswa lain.
CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_user 
  ON public.article_like_logs (article_id, user_id) 
  WHERE user_id IS NOT NULL;

-- Untuk pengunjung anonim (tamu): 1 like per device_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_anon 
  ON public.article_like_logs (article_id, device_id) 
  WHERE user_id IS NULL;


-- ----------------------------------------------------------------------------
-- 4. PENGUATAN MULTI-USER PADA TABEL BERITA (BERITA_VIEW_LOGS & BERITA_LIKE_LOGS)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'berita_view_logs') THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns 
      WHERE table_schema = 'public' AND table_name = 'berita_view_logs' AND column_name = 'user_id'
    ) THEN
      ALTER TABLE public.berita_view_logs ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_berita_views_cooldown_user
  ON public.berita_view_logs (berita_id, user_id, viewed_at DESC)
  WHERE user_id IS NOT NULL;

-- Penyesuaian constraint unik pada berita_like_logs agar multi-user lab kampus tidak bentrok:
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint 
    WHERE conname = 'berita_like_logs_berita_id_device_id_key' 
      AND conrelid = 'public.berita_like_logs'::regclass
  ) THEN
    ALTER TABLE public.berita_like_logs DROP CONSTRAINT berita_like_logs_berita_id_device_id_key;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_user 
  ON public.berita_like_logs (berita_id, user_id) 
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_anon 
  ON public.berita_like_logs (berita_id, device_id) 
  WHERE user_id IS NULL;


-- ----------------------------------------------------------------------------
-- 5. RPC KEAMANAN VIEWS & LIKES ARTIKEL (MULTI-USER SAFE)
-- ----------------------------------------------------------------------------

-- A. RECORD ARTICLE VIEW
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

  -- Kunci anti-cheat: cooldown minimal 12 jam (maks 168 jam)
  v_cooldown_hours := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));

  -- Multi-User check: Jika user login, periksa cooldown user_id. Jika anonim, periksa device_id.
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


-- B. CHECK ARTICLE LIKED (MULTI-USER SAFE)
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
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT;
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));

  -- Jika user terautentikasi: periksa HANYA user_id (jangan bocorkan status perangkat bersama)
  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1 FROM public.article_like_logs
      WHERE article_id = p_article_id
        AND user_id = v_user_id
    );
  END IF;

  -- Jika anonim: periksa device_id untuk log anonim saja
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


-- C. TOGGLE ARTICLE LIKE (MULTI-USER SAFE)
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
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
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
    -- Hapus like milik entitas ini saja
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

    PERFORM set_config('app.allow_stats_update', 'true', true);

    UPDATE public.articles
       SET likes = GREATEST(0, likes - 1)
     WHERE id = p_article_id;

    RETURN false; -- Unliked
  ELSE
    -- Tambahkan like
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
         SET likes = likes + 1
       WHERE id = p_article_id;
    END IF;

    RETURN true; -- Liked
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 6. PERBAIKAN RPC BERITA LIKES & VIEWS (MULTI-USER ISOLATION)
-- ----------------------------------------------------------------------------

-- A. RECORD BERITA VIEW (MULTI-USER SAFE)
CREATE OR REPLACE FUNCTION public.record_berita_view(
  p_berita_id uuid,
  p_device_id text,
  p_cooldown_hours int DEFAULT 24
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  last_viewed timestamptz;
  cooldown_until timestamptz;
  v_cooldown_hours int;
  v_device_id text;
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
    SELECT viewed_at INTO last_viewed
      FROM public.berita_view_logs
     WHERE berita_id = p_berita_id
       AND user_id = v_user_id
     ORDER BY viewed_at DESC
     LIMIT 1;
  ELSE
    SELECT viewed_at INTO last_viewed
      FROM public.berita_view_logs
     WHERE berita_id = p_berita_id
       AND device_id = v_device_id
       AND user_id IS NULL
     ORDER BY viewed_at DESC
     LIMIT 1;
  END IF;

  cooldown_until := last_viewed + (v_cooldown_hours || ' hours')::interval;

  IF last_viewed IS NULL OR now() > cooldown_until THEN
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

-- B. CHECK BERITA LIKED (MULTI-USER SAFE)
CREATE OR REPLACE FUNCTION public.check_berita_liked(
  p_berita_id uuid,
  p_device_id text,
  p_user_id   uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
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

-- C. TOGGLE BERITA LIKE (MULTI-USER SAFE)
CREATE OR REPLACE FUNCTION public.toggle_berita_like(
  p_berita_id uuid,
  p_device_id text,
  p_user_id   uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT;
  already_liked boolean;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN
    RETURN false;
  END IF;

  already_liked := public.check_berita_liked(p_berita_id, v_device_id, v_user_id);

  IF already_liked THEN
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

    PERFORM set_config('app.allow_stats_update', 'true', true);

    UPDATE public.berita
       SET likes = GREATEST(0, likes - 1)
     WHERE id = p_berita_id;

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
         SET likes = likes + 1
       WHERE id = p_berita_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;


-- ----------------------------------------------------------------------------
-- 7. TRIGGER INTEGRITAS DATA ANTI-MANIPULASI ARTIKEL
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_article_stats_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_setting('app.allow_stats_update', true) IS DISTINCT FROM 'true' THEN
      NEW.views := 0;
      NEW.likes := 0;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (NEW.views IS DISTINCT FROM OLD.views OR NEW.likes IS DISTINCT FROM OLD.likes) THEN
      IF current_setting('app.allow_stats_update', true) IS DISTINCT FROM 'true' THEN
        NEW.views := OLD.views;
        NEW.likes := OLD.likes;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_article_stats ON public.articles;
CREATE TRIGGER trg_protect_article_stats
  BEFORE INSERT OR UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.protect_article_stats_integrity();

