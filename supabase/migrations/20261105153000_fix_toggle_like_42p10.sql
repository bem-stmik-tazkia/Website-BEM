-- ============================================================================
-- Migrasi: Perbaikan Error 42P10 pada toggle_berita_like & toggle_article_like
-- ============================================================================

-- 1. Index Unik pada berita_like_logs
CREATE TABLE IF NOT EXISTS public.berita_like_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  berita_id UUID NOT NULL REFERENCES public.berita(id) ON DELETE CASCADE,
  device_id TEXT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_like_user ON public.berita_like_logs (berita_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_like_device ON public.berita_like_logs (berita_id, device_id) WHERE user_id IS NULL;

-- 2. Index Unik pada article_like_logs
CREATE TABLE IF NOT EXISTS public.article_like_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_like_user ON public.article_like_logs (article_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_art_like_device ON public.article_like_logs (article_id, device_id) WHERE user_id IS NULL;

-- 3. Fungsi toggle_berita_like Bebas Error 42P10
CREATE OR REPLACE FUNCTION public.toggle_berita_like(
  p_berita_id uuid,
  p_device_id text,
  p_user_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  already_liked boolean;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN RETURN false; END IF;
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN RETURN false; END IF;

  already_liked := public.check_berita_liked(p_berita_id, v_device_id, v_user_id);

  IF already_liked THEN
    IF v_user_id IS NOT NULL THEN
      DELETE FROM public.berita_like_logs WHERE berita_id = p_berita_id AND user_id = v_user_id;
    ELSE
      DELETE FROM public.berita_like_logs WHERE berita_id = p_berita_id AND device_id = v_device_id;
    END IF;

    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.berita SET likes = GREATEST(0, COALESCE(likes, 0) - 1) WHERE id = p_berita_id;
    RETURN false;
  ELSE
    -- Gunakan pengecekan aman tanpa klausa ON CONFLICT yang memicu error 42P10
    IF NOT EXISTS (
      SELECT 1 FROM public.berita_like_logs
      WHERE berita_id = p_berita_id
        AND (
          (v_user_id IS NOT NULL AND user_id = v_user_id)
          OR (v_user_id IS NULL AND device_id = v_device_id)
        )
    ) THEN
      INSERT INTO public.berita_like_logs (berita_id, device_id, user_id)
      VALUES (p_berita_id, v_device_id, v_user_id);

      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.berita SET likes = COALESCE(likes, 0) + 1 WHERE id = p_berita_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.toggle_berita_like(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_berita_like(uuid, text, uuid) TO anon, authenticated;


-- 4. Fungsi toggle_article_like Bebas Error 42P10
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
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  already_liked boolean;
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL OR to_regclass('public.articles') IS NULL THEN RETURN false; END IF;
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN RETURN false; END IF;

  already_liked := public.check_article_liked(p_article_id, v_device_id, v_user_id);

  IF already_liked THEN
    IF v_user_id IS NOT NULL THEN
      DELETE FROM public.article_like_logs WHERE article_id = p_article_id AND user_id = v_user_id;
    ELSE
      DELETE FROM public.article_like_logs WHERE article_id = p_article_id AND device_id = v_device_id;
    END IF;

    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.articles SET likes = GREATEST(0, COALESCE(likes, 0) - 1) WHERE id = p_article_id;
    RETURN false;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.article_like_logs
      WHERE article_id = p_article_id
        AND (
          (v_user_id IS NOT NULL AND user_id = v_user_id)
          OR (v_user_id IS NULL AND device_id = v_device_id)
        )
    ) THEN
      INSERT INTO public.article_like_logs (article_id, device_id, user_id)
      VALUES (p_article_id, v_device_id, v_user_id);

      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.articles SET likes = COALESCE(likes, 0) + 1 WHERE id = p_article_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO anon, authenticated;

