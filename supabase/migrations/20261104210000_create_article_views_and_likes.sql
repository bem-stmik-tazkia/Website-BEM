-- ============================================================================
-- Migrasi: Aktivasi Fitur Likes dan Views untuk Artikel Mahasiswa
-- ============================================================================

-- 1. Buat tabel pencatatan Like Artikel (Multi-User & Multi-Device Safe)
CREATE TABLE IF NOT EXISTS public.article_like_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_like_user ON public.article_like_logs (article_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_art_like_device ON public.article_like_logs (article_id, device_id) WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_art_like_article_id ON public.article_like_logs (article_id);

ALTER TABLE public.article_like_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read article_like_logs" ON public.article_like_logs;
CREATE POLICY "Allow public read article_like_logs" ON public.article_like_logs FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Allow public insert article_like_logs" ON public.article_like_logs;
CREATE POLICY "Allow public insert article_like_logs" ON public.article_like_logs FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete article_like_logs" ON public.article_like_logs;
CREATE POLICY "Allow public delete article_like_logs" ON public.article_like_logs FOR DELETE TO anon, authenticated USING (true);


-- 2. Fungsi Pengecekan Status Like Artikel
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
  v_device_id TEXT := trim(substring(CASE WHEN p_device_id IS NOT NULL THEN p_device_id ELSE '' END from 1 for 100));
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL THEN RETURN false; END IF;
  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.article_like_logs WHERE article_id = p_article_id AND user_id = v_user_id);
  END IF;
  IF length(v_device_id) >= 5 THEN
    RETURN EXISTS (SELECT 1 FROM public.article_like_logs WHERE article_id = p_article_id AND device_id = v_device_id AND user_id IS NULL);
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) TO anon, authenticated;


-- 3. Fungsi Toggle Like Artikel (Tambah / Kurang Atomik)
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
  v_device_id TEXT := trim(substring(CASE WHEN p_device_id IS NOT NULL THEN p_device_id ELSE '' END from 1 for 100));
  v_already_liked BOOLEAN;
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL OR to_regclass('public.articles') IS NULL THEN RETURN false; END IF;
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN RETURN false; END IF;

  v_already_liked := public.check_article_liked(p_article_id, v_device_id, v_user_id);

  IF v_already_liked THEN
    IF v_user_id IS NOT NULL THEN
      DELETE FROM public.article_like_logs WHERE article_id = p_article_id AND user_id = v_user_id;
    ELSE
      DELETE FROM public.article_like_logs WHERE article_id = p_article_id AND device_id = v_device_id AND user_id IS NULL;
    END IF;

    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.articles SET likes = GREATEST(0, COALESCE(likes, 0) - 1) WHERE id = p_article_id;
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

    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.articles SET likes = COALESCE(likes, 0) + 1 WHERE id = p_article_id;
    RETURN true;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO anon, authenticated;


-- 4. Fungsi Pencatatan View Artikel
CREATE OR REPLACE FUNCTION public.record_article_view(
  p_article_id UUID,
  p_device_id TEXT,
  p_cooldown_hours INT DEFAULT 12
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF to_regclass('public.articles') IS NULL THEN RETURN false; END IF;

  PERFORM set_config('app.allow_stats_update', 'true', true);
  UPDATE public.articles
  SET views = COALESCE(views, 0) + 1
  WHERE id = p_article_id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_article_view(UUID, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) TO anon, authenticated;


-- 5. Fungsi Pencatatan View Berita
CREATE OR REPLACE FUNCTION public.record_berita_view(
  p_berita_id UUID,
  p_device_id TEXT,
  p_cooldown_hours INT DEFAULT 12
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF to_regclass('public.berita') IS NULL THEN RETURN false; END IF;

  UPDATE public.berita
  SET views = COALESCE(views, 0) + 1
  WHERE id = p_berita_id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_berita_view(UUID, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_berita_view(UUID, TEXT, INT) TO anon, authenticated;

