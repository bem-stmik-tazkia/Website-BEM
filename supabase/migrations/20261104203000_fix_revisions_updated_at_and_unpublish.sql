-- ============================================================================
-- Migrasi: Perbaikan Kolom updated_at pada article_revisions & admin_unpublish_article
-- ============================================================================

-- 1. Tambahkan kolom updated_at ke public.article_revisions jika belum ada
ALTER TABLE public.article_revisions 
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

-- 2. Perbarui fungsi admin_unpublish_article dengan blok aman EXCEPTION
CREATE OR REPLACE FUNCTION public.admin_unpublish_article(p_article_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menurunkan artikel.';
  END IF;

  -- Tutup draf / pending revisi jika ada tanpa menggagalkan unpublish
  BEGIN
    UPDATE public.article_revisions
    SET status = 'rejected',
        review_note = 'Revisi ditutup otomatis oleh sistem karena artikel induk diturunkan (unpublish) oleh admin.',
        reviewed_by = v_admin_id,
        reviewed_at = now(),
        updated_at = now()
    WHERE article_id = p_article_id AND status IN ('draft', 'pending');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Turunkan status artikel menjadi draft
  UPDATE public.articles
  SET status = 'draft',
      updated_at = now()
  WHERE id = p_article_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_unpublish_article(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unpublish_article(UUID) TO authenticated;

