-- ============================================================================
-- Migrasi: Izinkan Pembaruan Views & Likes pada Artikel Published
-- File: supabase/migrations/20261121210000_fix_article_views_and_likes_lock.sql
-- Keterangan: Memperbaiki kendala di mana artikel berstatus 'published' terkunci
--             sehingga aksi pembaca menambah view dan like tertolak oleh trigger.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_article_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- 1. Pengecualian Admin & Service Role
  IF public.is_admin() OR pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- 2. Izinkan pembaruan metrik views & likes (Anti-Cheat dilindungi via protect_article_stats_integrity)
  IF pg_catalog.current_setting('app.allow_stats_update', true) = 'true' OR (
    NEW.id = OLD.id AND
    NEW.author_id = OLD.author_id AND
    NEW.title = OLD.title AND
    NEW.slug = OLD.slug AND
    NEW.content = OLD.content AND
    NEW.status = OLD.status AND
    (NEW.views IS DISTINCT FROM OLD.views OR NEW.likes IS DISTINCT FROM OLD.likes)
  ) THEN
    RETURN NEW;
  END IF;

  -- 3. Izinkan penarikan pengajuan kembali ke draf (pending -> draft) oleh penulis aslinya
  IF OLD.status = 'pending' AND NEW.status = 'draft' THEN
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
