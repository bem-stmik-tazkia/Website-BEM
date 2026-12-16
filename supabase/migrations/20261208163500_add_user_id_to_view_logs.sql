-- ============================================================================
-- MIGRATION: 20261208163500_add_user_id_to_view_logs.sql
-- DESKRIPSI:
--   Memperbaiki error 42703 ("column \"user_id\" does not exist") pada RPC
--   record_article_view dan record_berita_view dengan menambahkan kolom
--   user_id serta index cooldown pada tabel article_view_logs & berita_view_logs.
--   Migrasi ini idempotent (aman dijalankan berulang kali).
-- ============================================================================

-- 1. Pastikan kolom user_id ada pada public.article_view_logs
DO $$
BEGIN
  IF to_regclass('public.article_view_logs') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'article_view_logs'
        AND column_name = 'user_id'
    ) THEN
      ALTER TABLE public.article_view_logs
        ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_user
  ON public.article_view_logs (article_id, user_id, viewed_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_anon
  ON public.article_view_logs (article_id, device_id, viewed_at DESC)
  WHERE user_id IS NULL;

-- 2. Pastikan kolom user_id ada pada public.berita_view_logs
DO $$
BEGIN
  IF to_regclass('public.berita_view_logs') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'berita_view_logs'
        AND column_name = 'user_id'
    ) THEN
      ALTER TABLE public.berita_view_logs
        ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_berita_views_cooldown_user
  ON public.berita_view_logs (berita_id, user_id, viewed_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_berita_views_cooldown_anon
  ON public.berita_view_logs (berita_id, device_id, viewed_at DESC)
  WHERE user_id IS NULL;

-- 3. Segarkan cache skema PostgREST
NOTIFY pgrst, 'reload schema';
