-- ============================================================================
-- MIGRATION: 20261209090000_fix_revisions_and_grants.sql
-- DESKRIPSI:
--   1. Memperbaiki trigger enforce_revision_update_rules agar mengizinkan
--      service_role dan penutupan revisi resmi dari withdraw_article_submission.
--   2. Memperbaiki unique index one_open_revision agar status 'rejected' tidak
--      memblokir pengajuan revisi baru.
--   3. Memulihkan GRANT SELECT pada article_like_logs untuk authenticated (RLS
--      tetap membatasi hanya admin) serta GRANT EXECUTE RPC views/likes ke
--      service_role.
-- ============================================================================

-- 1. Trigger enforce_revision_update_rules
CREATE OR REPLACE FUNCTION public.enforce_revision_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Admin & service_role diizinkan
  IF public.is_admin() OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Penutupan revisi otomatis saat artikel induk ditarik ke draf
  IF pg_catalog.current_setting('app.allow_article_withdraw', true) = 'true' THEN
    IF NEW.author_id IS DISTINCT FROM OLD.author_id
       OR NEW.article_id IS DISTINCT FROM OLD.article_id
       OR NEW.status <> 'rejected'
    THEN
      RAISE EXCEPTION 'Pelanggaran keamanan: operasi penutupan revisi tidak valid.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.author_id <> OLD.author_id THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: author_id tidak boleh diubah.';
  END IF;

  IF NEW.article_id <> OLD.article_id THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: article_id tidak boleh diubah.';
  END IF;

  IF OLD.status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'Revisi berstatus % sedang terkunci dan tidak dapat diedit.', OLD.status;
  END IF;

  IF NEW.status NOT IN ('draft', 'pending') THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: Mahasiswa tidak diizinkan mengubah status revisi ke %.', NEW.status;
  END IF;

  IF NEW.reviewed_by IS NOT NULL AND NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: reviewed_by hanya dapat diisi oleh admin.';
  END IF;

  IF NEW.review_note IS NOT NULL AND NEW.review_note IS DISTINCT FROM OLD.review_note THEN
    RAISE EXCEPTION 'Pelanggaran keamanan: review_note revisi tidak boleh diubah oleh mahasiswa.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_revision_update_rules() FROM PUBLIC, anon, authenticated;

-- 2. Unique index revisi: hanya 'draft' dan 'pending' yang dihitung terbuka
DROP INDEX IF EXISTS public.one_open_revision;

CREATE UNIQUE INDEX one_open_revision
  ON public.article_revisions (article_id)
  WHERE status IN ('draft', 'pending');

-- 3. GRANT yang dibutuhkan
GRANT SELECT ON public.article_like_logs TO authenticated;

GRANT EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_berita_view(UUID, TEXT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.toggle_berita_like(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_berita_liked(UUID, TEXT, UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
