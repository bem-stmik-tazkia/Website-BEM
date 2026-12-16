-- ============================================================================
-- MIGRATION: 20261102200000_articles_rls_and_moderation_rpc.sql
-- DESKRIPSI: Langkah 2 Implementasi Fitur Artikel Mahasiswa dengan Moderasi Admin
--            - View publik aman public.author_profiles & public.published_articles
--            - Pembatasan SELECT kolom sensitif (review_note, reviewed_by, submitted_at)
--              dari anon dan authenticated pada public.articles
--            - View terisolasi public.my_articles (penulis) & public.admin_articles (admin)
--            - Row Level Security (RLS) lengkap untuk articles, revisions, dan audit log
--            - Trigger otomatis pencatatan audit log dengan snapshot article_title & author_id
--            - Fungsi Database Moderasi Admin (SECURITY DEFINER, SET search_path = '')
--            - Penanganan penutupan otomatis revisi terbuka saat artikel di-unpublish
-- TANGGAL: 2026-11-02
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. VIEW AMAN: AUTHOR PROFILES, PUBLISHED ARTICLES, MY ARTICLES, ADMIN ARTICLES
-- ----------------------------------------------------------------------------

-- A. author_profiles: Hanya menampilkan profil penulis yang memiliki minimal 1 artikel published
CREATE OR REPLACE VIEW public.author_profiles AS
SELECT DISTINCT
  p.id,
  p.full_name,
  p.avatar_url
FROM public.profiles p
JOIN public.articles a ON a.author_id = p.id
WHERE a.status = 'published';

REVOKE ALL ON public.author_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.author_profiles TO anon, authenticated;

-- B. published_articles: View publik aman tanpa kolom internal (review_note, reviewed_by, submitted_at)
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
  a.published_at,
  a.created_at,
  a.updated_at
FROM public.articles a
WHERE a.status = 'published';

REVOKE ALL ON public.published_articles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.published_articles TO anon, authenticated;

-- C. Cabut hak akses SELECT atas kolom sensitif tabel articles dari role anon DAN authenticated
REVOKE SELECT ON public.articles FROM anon, authenticated;
GRANT SELECT (id, author_id, title, slug, content, cover_url, category, status, published_at, created_at, updated_at) 
  ON public.articles TO anon, authenticated;

-- D. my_articles: View untuk penulis membaca seluruh artikel miliknya sendiri
--    lengkap beserta kolom review_note, reviewed_by, dan submitted_at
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

-- E. admin_articles: View untuk admin membaca seluruh artikel & seluruh kolom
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
-- 2. ROW LEVEL SECURITY (RLS): PUBLIC.ARTICLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN 
    SELECT policyname FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'articles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.articles', pol.policyname);
  END LOOP;
END $$;

-- A. SELECT
CREATE POLICY "Public can view published articles"
  ON public.articles FOR SELECT
  USING (status = 'published');

CREATE POLICY "Authors can view own articles"
  ON public.articles FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));

CREATE POLICY "Admins can view all articles"
  ON public.articles FOR SELECT TO authenticated
  USING (public.is_admin());

-- B. INSERT
CREATE POLICY "Authors can insert own draft or pending articles"
  ON public.articles FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = author_id 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
    AND published_at IS NULL
  );

CREATE POLICY "Admins can insert any articles"
  ON public.articles FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- C. UPDATE
CREATE POLICY "Authors can update own draft or rejected articles"
  ON public.articles FOR UPDATE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'))
  WITH CHECK (
    author_id = (SELECT auth.uid()) 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
    AND published_at IS NULL
  );

CREATE POLICY "Admins can update all articles"
  ON public.articles FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- D. DELETE
CREATE POLICY "Authors can delete own draft or rejected articles"
  ON public.articles FOR DELETE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'));

CREATE POLICY "Admins can delete all articles"
  ON public.articles FOR DELETE TO authenticated
  USING (public.is_admin());


-- ----------------------------------------------------------------------------
-- 3. TRIGGER PENEGAKAN KEAMANAN UPDATE ARTIKEL (DEFENSE-IN-DEPTH)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_article_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() THEN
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
-- 4. ROW LEVEL SECURITY (RLS): PUBLIC.ARTICLE_REVISIONS
-- ----------------------------------------------------------------------------
ALTER TABLE public.article_revisions ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN 
    SELECT policyname FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'article_revisions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.article_revisions', pol.policyname);
  END LOOP;
END $$;

-- A. SELECT
CREATE POLICY "Authors can view own revisions"
  ON public.article_revisions FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));

CREATE POLICY "Admins can view all revisions"
  ON public.article_revisions FOR SELECT TO authenticated
  USING (public.is_admin());

-- B. INSERT
CREATE POLICY "Authors can insert own draft or pending revisions"
  ON public.article_revisions FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = author_id 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.articles a
      WHERE a.id = article_id 
        AND a.author_id = (SELECT auth.uid()) 
        AND a.status = 'published'
    )
  );

CREATE POLICY "Admins can insert any revisions"
  ON public.article_revisions FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- C. UPDATE
CREATE POLICY "Authors can update own draft or rejected revisions"
  ON public.article_revisions FOR UPDATE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'))
  WITH CHECK (
    author_id = (SELECT auth.uid()) 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
  );

CREATE POLICY "Admins can update all revisions"
  ON public.article_revisions FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- D. DELETE
CREATE POLICY "Authors can delete own draft or rejected revisions"
  ON public.article_revisions FOR DELETE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'));

CREATE POLICY "Admins can delete all revisions"
  ON public.article_revisions FOR DELETE TO authenticated
  USING (public.is_admin());


-- ----------------------------------------------------------------------------
-- 5. TRIGGER PENEGAKAN KEAMANAN UPDATE REVISI (DEFENSE-IN-DEPTH)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_revision_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.is_admin() THEN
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

DROP TRIGGER IF EXISTS trg_enforce_revision_update_rules ON public.article_revisions;
CREATE TRIGGER trg_enforce_revision_update_rules
  BEFORE UPDATE ON public.article_revisions
  FOR EACH ROW EXECUTE PROCEDURE public.enforce_revision_update_rules();

REVOKE ALL ON FUNCTION public.enforce_revision_update_rules() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 6. AUDIT LOG OTOMATIS: TRIGGER PENCATATAN SETIAP PERUBAHAN STATUS
-- ----------------------------------------------------------------------------
ALTER TABLE public.article_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN 
    SELECT policyname FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'article_audit_log'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.article_audit_log', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Admins can view all audit logs"
  ON public.article_audit_log FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "Authors can view audit logs for own articles"
  ON public.article_audit_log FOR SELECT TO authenticated
  USING (
    author_id = (SELECT auth.uid()) 
    OR EXISTS (
      SELECT 1 FROM public.articles a 
      WHERE a.id = article_audit_log.article_id AND a.author_id = (SELECT auth.uid())
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.article_audit_log FROM anon, authenticated;

-- A. Trigger pencatatan audit log untuk tabel articles (merekam snapshot title & author_id)
CREATE OR REPLACE FUNCTION public.log_article_status_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_action TEXT;
  v_note TEXT;
  v_final_actor_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'created_' || NEW.status;
    v_note := 'Artikel dibuat dengan status ' || NEW.status;
    v_final_actor_id := CASE WHEN v_actor_id IS NOT NULL THEN v_actor_id ELSE NEW.author_id END;

    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, pg_catalog.now());
  ELSIF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status) THEN
    v_action := 'status_' || NEW.status;
    v_note := CASE WHEN NEW.review_note IS NOT NULL THEN NEW.review_note ELSE ('Perubahan status dari ' || OLD.status || ' ke ' || NEW.status) END;
    v_final_actor_id := CASE 
      WHEN v_actor_id IS NOT NULL THEN v_actor_id 
      WHEN NEW.reviewed_by IS NOT NULL THEN NEW.reviewed_by 
      ELSE NEW.author_id 
    END;

    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, pg_catalog.now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_article_status ON public.articles;
CREATE TRIGGER trg_log_article_status
  AFTER INSERT OR UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.log_article_status_changes();

REVOKE ALL ON FUNCTION public.log_article_status_changes() FROM PUBLIC, anon, authenticated;

-- B. Trigger pencatatan audit log untuk tabel article_revisions (merekam snapshot title & author_id)
CREATE OR REPLACE FUNCTION public.log_revision_status_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id UUID := auth.uid();
  v_action TEXT;
  v_note TEXT;
  v_final_actor_id UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'revision_created_' || NEW.status;
    v_note := 'Revisi dibuat dengan status ' || NEW.status;
    v_final_actor_id := CASE WHEN v_actor_id IS NOT NULL THEN v_actor_id ELSE NEW.author_id END;

    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.article_id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, pg_catalog.now());
  ELSIF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status) THEN
    v_action := 'revision_' || NEW.status;
    v_note := CASE WHEN NEW.review_note IS NOT NULL THEN NEW.review_note ELSE ('Perubahan status revisi dari ' || OLD.status || ' ke ' || NEW.status) END;
    v_final_actor_id := CASE 
      WHEN v_actor_id IS NOT NULL THEN v_actor_id 
      WHEN NEW.reviewed_by IS NOT NULL THEN NEW.reviewed_by 
      ELSE NEW.author_id 
    END;

    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.article_id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, pg_catalog.now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_revision_status ON public.article_revisions;
CREATE TRIGGER trg_log_revision_status
  AFTER INSERT OR UPDATE ON public.article_revisions
  FOR EACH ROW EXECUTE PROCEDURE public.log_revision_status_changes();

REVOKE ALL ON FUNCTION public.log_revision_status_changes() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 7. FUNGSI MODERASI ADMIN (SECURITY DEFINER, SET search_path = '')
-- ----------------------------------------------------------------------------

-- A. Menyetujui Artikel Baru (Status 'pending' -> 'published')
CREATE OR REPLACE FUNCTION public.admin_approve_article(p_article_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_title TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menyetujui artikel.';
  END IF;

  SELECT title INTO v_title FROM public.articles WHERE id = p_article_id;
  IF v_title IS NULL THEN
    RAISE EXCEPTION 'Artikel tidak ditemukan.';
  END IF;

  UPDATE public.articles
  SET status = 'published',
      published_at = coalesce(published_at, pg_catalog.now()),
      reviewed_by = v_admin_id,
      review_note = null,
      updated_at = pg_catalog.now()
  WHERE id = p_article_id;
END;
$$;

-- B. Menolak Artikel Baru (Status 'pending' -> 'rejected')
CREATE OR REPLACE FUNCTION public.admin_reject_article(p_article_id UUID, p_note TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_trimmed_note TEXT := pg_catalog.btrim(coalesce(p_note, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menolak artikel.';
  END IF;

  IF pg_catalog.char_length(v_trimmed_note) < 10 OR pg_catalog.char_length(v_trimmed_note) > 500 THEN
    RAISE EXCEPTION 'Catatan penolakan wajib diisi antara 10 hingga 500 karakter.';
  END IF;

  UPDATE public.articles
  SET status = 'rejected',
      review_note = v_trimmed_note,
      reviewed_by = v_admin_id,
      updated_at = pg_catalog.now()
  WHERE id = p_article_id;
END;
$$;

-- C. Menyetujui Revisi Artikel Tayang (Status 'pending' -> 'approved' & Update Atomik)
CREATE OR REPLACE FUNCTION public.admin_approve_revision(p_revision_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_rev RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menyetujui revisi.';
  END IF;

  SELECT * INTO v_rev FROM public.article_revisions WHERE id = p_revision_id;
  IF v_rev.id IS NULL THEN
    RAISE EXCEPTION 'Revisi tidak ditemukan.';
  END IF;

  IF v_rev.status <> 'pending' THEN
    RAISE EXCEPTION 'Hanya revisi berstatus pending yang dapat disetujui.';
  END IF;

  -- 1. Update tabel articles dengan konten baru hasil revisi dalam transaksi atomik
  UPDATE public.articles
  SET title = v_rev.title,
      content = v_rev.content,
      cover_url = v_rev.cover_url,
      category = v_rev.category,
      updated_at = pg_catalog.now()
  WHERE id = v_rev.article_id;

  -- 2. Tandai revisi menjadi approved
  UPDATE public.article_revisions
  SET status = 'approved',
      reviewed_by = v_admin_id,
      reviewed_at = pg_catalog.now(),
      review_note = null
  WHERE id = p_revision_id;
END;
$$;

-- D. Menolak Revisi Artikel Tayang (Status 'pending' -> 'rejected')
CREATE OR REPLACE FUNCTION public.admin_reject_revision(p_revision_id UUID, p_note TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_trimmed_note TEXT := pg_catalog.btrim(coalesce(p_note, ''));
  v_article_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menolak revisi.';
  END IF;

  IF pg_catalog.char_length(v_trimmed_note) < 10 OR pg_catalog.char_length(v_trimmed_note) > 500 THEN
    RAISE EXCEPTION 'Catatan penolakan revisi wajib diisi antara 10 hingga 500 karakter.';
  END IF;

  SELECT article_id INTO v_article_id FROM public.article_revisions WHERE id = p_revision_id;
  IF v_article_id IS NULL THEN
    RAISE EXCEPTION 'Revisi tidak ditemukan.';
  END IF;

  UPDATE public.article_revisions
  SET status = 'rejected',
      review_note = v_trimmed_note,
      reviewed_by = v_admin_id,
      reviewed_at = pg_catalog.now()
  WHERE id = p_revision_id;
END;
$$;

-- E. Unpublish Artikel (Status 'published' -> 'draft')
CREATE OR REPLACE FUNCTION public.admin_unpublish_article(p_article_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menurunkan artikel.';
  END IF;

  -- 1. Tutup otomatis revisi terbuka jika ada
  UPDATE public.article_revisions
  SET status = 'rejected',
      review_note = 'Revisi ditutup otomatis oleh sistem karena artikel induk diturunkan (unpublish) oleh admin.',
      reviewed_by = v_admin_id,
      reviewed_at = pg_catalog.now()
  WHERE article_id = p_article_id AND status IN ('draft', 'pending');

  -- 2. Turunkan status artikel menjadi draft
  UPDATE public.articles
  SET status = 'draft',
      updated_at = pg_catalog.now()
  WHERE id = p_article_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_approve_article(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_article(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reject_article(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_article(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_approve_revision(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_revision(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reject_revision(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_revision(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_unpublish_article(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unpublish_article(UUID) TO authenticated;
