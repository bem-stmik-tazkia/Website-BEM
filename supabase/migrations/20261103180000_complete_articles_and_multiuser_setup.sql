-- ============================================================================
-- MIGRATION: 20261103180000_complete_articles_and_multiuser_setup.sql
-- DESKRIPSI: SKRIP LENGKAP & MANDIRI (ALL-IN-ONE & IDEMPOTENT)
--            Menyiapkan seluruh tabel, RLS, view, fungsi moderasi admin,
--            dan sistem anti-cheat views & likes multi-user.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PENYESUAIAN SKEMA PROFILES
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email') THEN
    ALTER TABLE public.profiles ADD COLUMN email TEXT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'avatar_url') THEN
    ALTER TABLE public.profiles ADD COLUMN avatar_url TEXT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'created_at') THEN
    ALTER TABLE public.profiles ADD COLUMN created_at TIMESTAMPTZ DEFAULT now();
  END IF;
END $$;

UPDATE public.profiles p
SET email = lower(u.email)
FROM auth.users u
WHERE p.id = u.id AND (p.email IS NULL OR p.email = '');

UPDATE public.profiles
SET role = 'mahasiswa'
WHERE role NOT IN ('mahasiswa', 'admin');

ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'mahasiswa';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'check_profiles_role' AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles DROP CONSTRAINT check_profiles_role;
  END IF;

  ALTER TABLE public.profiles 
    ADD CONSTRAINT check_profiles_role CHECK (role IN ('mahasiswa', 'admin'));
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_unique 
  ON public.profiles(lower(email)) 
  WHERE email IS NOT NULL;


-- ----------------------------------------------------------------------------
-- 2. TABEL PUBLIC.ARTICLES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  content TEXT NOT NULL,
  cover_url TEXT,
  category TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CONSTRAINT check_article_status CHECK (status IN ('draft', 'pending', 'published', 'rejected')),
  review_note TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  views INTEGER DEFAULT 0 NOT NULL,
  likes INTEGER DEFAULT 0 NOT NULL,
  submitted_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- Pastikan kolom views & likes ada jika tabel sudah pernah dibuat sebelumnya
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'views') THEN
    ALTER TABLE public.articles ADD COLUMN views INTEGER DEFAULT 0 NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'likes') THEN
    ALTER TABLE public.articles ADD COLUMN likes INTEGER DEFAULT 0 NOT NULL;
  END IF;
END $$;

-- Check Constraints Articles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'title_max' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT title_max CHECK (char_length(btrim(title)) <= 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'title_min' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT title_min CHECK (status = 'draft' OR char_length(btrim(title)) >= 10);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'content_max' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT content_max CHECK (char_length(content) <= 20000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'content_min' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT content_min CHECK (status = 'draft' OR char_length(content) >= 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slug_fmt' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT slug_fmt CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slug_reserved' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT slug_reserved CHECK (slug NOT IN ('baru', 'edit', 'admin', 'api'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'note_len' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT note_len CHECK (review_note IS NULL OR char_length(review_note) BETWEEN 10 AND 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'note_required_on_reject' AND conrelid = 'public.articles'::regclass) THEN
    ALTER TABLE public.articles ADD CONSTRAINT note_required_on_reject CHECK (status <> 'rejected' OR (review_note IS NOT NULL AND char_length(btrim(review_note)) >= 10));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_articles_author_id ON public.articles(author_id);
CREATE INDEX IF NOT EXISTS idx_articles_status_published ON public.articles(status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_slug ON public.articles(slug);


-- ----------------------------------------------------------------------------
-- 3. TABEL PUBLIC.ARTICLE_REVISIONS (PRD 6.1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.article_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  cover_url TEXT,
  category TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CONSTRAINT check_revision_status CHECK (status IN ('draft', 'pending', 'rejected', 'approved')),
  review_note TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_title_max' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_title_max CHECK (char_length(btrim(title)) <= 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_title_min' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_title_min CHECK (status = 'draft' OR char_length(btrim(title)) >= 10);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_content_max' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_content_max CHECK (char_length(content) <= 20000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_content_min' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_content_min CHECK (status = 'draft' OR char_length(content) >= 300);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_revisions_article_id ON public.article_revisions(article_id);
CREATE INDEX IF NOT EXISTS idx_revisions_author_id ON public.article_revisions(author_id);
CREATE INDEX IF NOT EXISTS idx_revisions_status_pending ON public.article_revisions(status) WHERE status = 'pending';


-- ----------------------------------------------------------------------------
-- 4. TABEL AUDIT LOG & LOGS VIEWS / LIKES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.article_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID REFERENCES public.articles(id) ON DELETE SET NULL,
  article_title TEXT,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_article_id ON public.article_audit_log(article_id);
CREATE INDEX IF NOT EXISTS idx_audit_author_id ON public.article_audit_log(author_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON public.article_audit_log(created_at DESC);

-- Log Views Artikel
CREATE TABLE IF NOT EXISTS public.article_view_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  viewed_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_user
  ON public.article_view_logs (article_id, user_id, viewed_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_art_views_cooldown_anon
  ON public.article_view_logs (article_id, device_id, viewed_at DESC)
  WHERE user_id IS NULL;

-- Log Likes Artikel
CREATE TABLE IF NOT EXISTS public.article_like_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_user 
  ON public.article_like_logs (article_id, user_id) 
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_art_likes_anon 
  ON public.article_like_logs (article_id, device_id) 
  WHERE user_id IS NULL;

-- Penyesuaian Berita Logs
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'berita_view_logs') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'berita_view_logs' AND column_name = 'user_id') THEN
      ALTER TABLE public.berita_view_logs ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'berita_like_logs_berita_id_device_id_key' AND conrelid = 'public.berita_like_logs'::regclass) THEN
    ALTER TABLE public.berita_like_logs DROP CONSTRAINT berita_like_logs_berita_id_device_id_key;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_user ON public.berita_like_logs (berita_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_berita_likes_anon ON public.berita_like_logs (berita_id, device_id) WHERE user_id IS NULL;


-- ----------------------------------------------------------------------------
-- 5. VIEWS PUBLIK & TERISOLASI
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.published_articles CASCADE;
DROP VIEW IF EXISTS public.my_articles CASCADE;
DROP VIEW IF EXISTS public.admin_articles CASCADE;
DROP VIEW IF EXISTS public.author_profiles CASCADE;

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

-- Hak akses SELECT kolom publik articles
GRANT SELECT (id, author_id, title, slug, content, cover_url, category, status, views, likes, published_at, created_at, updated_at) 
  ON public.articles TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_view_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_like_logs ENABLE ROW LEVEL SECURITY;

-- Reset policies untuk articles
DO $$
DECLARE pol RECORD;
BEGIN
  FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'articles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.articles', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Anyone can view published articles"
  ON public.articles FOR SELECT TO anon, authenticated
  USING (status = 'published');

CREATE POLICY "Authors can view own articles"
  ON public.articles FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));

CREATE POLICY "Admins can select all articles"
  ON public.articles FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "Authors can insert own articles"
  ON public.articles FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = author_id 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
  );

CREATE POLICY "Admins can insert any articles"
  ON public.articles FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "Authors can update own draft or rejected articles"
  ON public.articles FOR UPDATE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'))
  WITH CHECK (
    author_id = (SELECT auth.uid()) 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
  );

CREATE POLICY "Admins can update all articles"
  ON public.articles FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Authors can delete own draft or rejected articles"
  ON public.articles FOR DELETE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'));

CREATE POLICY "Admins can delete any articles"
  ON public.articles FOR DELETE TO authenticated
  USING (public.is_admin());

-- Reset policies untuk revisions
DO $$
DECLARE pol RECORD;
BEGIN
  FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'article_revisions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.article_revisions', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Authors can view own revisions"
  ON public.article_revisions FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));

CREATE POLICY "Admins can select all revisions"
  ON public.article_revisions FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "Authors can insert own draft or pending revisions"
  ON public.article_revisions FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = author_id 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
  );

CREATE POLICY "Admins can insert any revisions"
  ON public.article_revisions FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "Authors can update own draft or rejected revisions"
  ON public.article_revisions FOR UPDATE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'))
  WITH CHECK (
    author_id = (SELECT auth.uid()) 
    AND status IN ('draft', 'pending')
    AND review_note IS NULL
    AND reviewed_by IS NULL
  );

CREATE POLICY "Admins can update all revisions"
  ON public.article_revisions FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "Authors can delete own draft or rejected revisions"
  ON public.article_revisions FOR DELETE TO authenticated
  USING (author_id = (SELECT auth.uid()) AND status IN ('draft', 'rejected'));

CREATE POLICY "Admins can delete all revisions"
  ON public.article_revisions FOR DELETE TO authenticated
  USING (public.is_admin());

-- Audit log policies
DO $$
DECLARE pol RECORD;
BEGIN
  FOR pol IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'article_audit_log'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.article_audit_log', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "Admins can view all audit logs"
  ON public.article_audit_log FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "Authors can view audit logs for own articles"
  ON public.article_audit_log FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.article_audit_log FROM anon, authenticated;

-- View & Like log policies
REVOKE ALL ON public.article_view_logs FROM PUBLIC, anon, authenticated;
CREATE POLICY "Admins can view article view logs" ON public.article_view_logs FOR SELECT TO authenticated USING (public.is_admin());

REVOKE ALL ON public.article_like_logs FROM PUBLIC, anon, authenticated;
CREATE POLICY "Admins can view article like logs" ON public.article_like_logs FOR SELECT TO authenticated USING (public.is_admin());


-- ----------------------------------------------------------------------------
-- 7. FUNGSI & TRIGGER SISTEM (DENGAN SEARCH_PATH AMAN)
-- ----------------------------------------------------------------------------

-- A. Auto Update updated_at
CREATE OR REPLACE FUNCTION public.set_articles_updated_at()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_articles_updated_at ON public.articles;
CREATE TRIGGER trg_articles_updated_at
  BEFORE UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.set_articles_updated_at();

-- B. Audit Log Trigger (Articles)
CREATE OR REPLACE FUNCTION public.log_article_status_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
    VALUES (NEW.id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, now());
  ELSIF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status) THEN
    v_action := 'status_' || NEW.status;
    v_note := CASE WHEN NEW.review_note IS NOT NULL THEN NEW.review_note ELSE ('Perubahan status dari ' || OLD.status || ' ke ' || NEW.status) END;
    v_final_actor_id := CASE 
      WHEN v_actor_id IS NOT NULL THEN v_actor_id 
      WHEN NEW.reviewed_by IS NOT NULL THEN NEW.reviewed_by 
      ELSE NEW.author_id 
    END;
    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_article_status ON public.articles;
CREATE TRIGGER trg_log_article_status
  AFTER INSERT OR UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.log_article_status_changes();

-- C. Audit Log Trigger (Revisions)
CREATE OR REPLACE FUNCTION public.log_revision_status_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
    VALUES (NEW.article_id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, now());
  ELSIF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status) THEN
    v_action := 'revision_' || NEW.status;
    v_note := CASE WHEN NEW.review_note IS NOT NULL THEN NEW.review_note ELSE ('Perubahan status revisi dari ' || OLD.status || ' ke ' || NEW.status) END;
    v_final_actor_id := CASE 
      WHEN v_actor_id IS NOT NULL THEN v_actor_id 
      WHEN NEW.reviewed_by IS NOT NULL THEN NEW.reviewed_by 
      ELSE NEW.author_id 
    END;
    INSERT INTO public.article_audit_log (article_id, article_title, author_id, actor_id, action, note, created_at)
    VALUES (NEW.article_id, NEW.title, NEW.author_id, v_final_actor_id, v_action, v_note, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_revision_status ON public.article_revisions;
CREATE TRIGGER trg_log_revision_status
  AFTER INSERT OR UPDATE ON public.article_revisions
  FOR EACH ROW EXECUTE PROCEDURE public.log_revision_status_changes();

-- D. Anti-Manipulasi Stats Integrity
CREATE OR REPLACE FUNCTION public.protect_article_stats_integrity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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


-- ----------------------------------------------------------------------------
-- 8. FUNGSI MODERASI ADMIN
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_approve_article(p_article_id UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
      published_at = coalesce(published_at, now()),
      reviewed_by = v_admin_id,
      review_note = null,
      updated_at = now()
  WHERE id = p_article_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reject_article(p_article_id UUID, p_note TEXT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_trimmed_note TEXT := btrim(coalesce(p_note, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menolak artikel.';
  END IF;

  IF char_length(v_trimmed_note) < 10 OR char_length(v_trimmed_note) > 500 THEN
    RAISE EXCEPTION 'Catatan penolakan wajib diisi antara 10 hingga 500 karakter.';
  END IF;

  UPDATE public.articles
  SET status = 'rejected',
      review_note = v_trimmed_note,
      reviewed_by = v_admin_id,
      updated_at = now()
  WHERE id = p_article_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_approve_revision(p_revision_id UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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

  UPDATE public.articles
  SET title = v_rev.title,
      content = v_rev.content,
      cover_url = v_rev.cover_url,
      category = v_rev.category,
      updated_at = now()
  WHERE id = v_rev.article_id;

  UPDATE public.article_revisions
  SET status = 'approved',
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_revision_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reject_revision(p_revision_id UUID, p_note TEXT)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_admin_id UUID := auth.uid();
  v_trimmed_note TEXT := btrim(coalesce(p_note, ''));
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menolak revisi.';
  END IF;

  IF char_length(v_trimmed_note) < 10 OR char_length(v_trimmed_note) > 500 THEN
    RAISE EXCEPTION 'Catatan penolakan revisi wajib diisi antara 10 hingga 500 karakter.';
  END IF;

  UPDATE public.article_revisions
  SET status = 'rejected',
      review_note = v_trimmed_note,
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE id = p_revision_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_unpublish_article(p_article_id UUID)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_admin_id UUID := auth.uid();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya administrator yang dapat menurunkan artikel.';
  END IF;

  UPDATE public.articles
  SET status = 'draft',
      updated_at = now()
  WHERE id = p_article_id;

  UPDATE public.article_revisions
  SET status = 'rejected',
      review_note = 'Artikel diturunkan ke status draf oleh administrator.',
      reviewed_by = v_admin_id,
      reviewed_at = now()
  WHERE article_id = p_article_id AND status = 'pending';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_approve_article(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_reject_article(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_approve_revision(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_reject_revision(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_unpublish_article(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_approve_article(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reject_article(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_approve_revision(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reject_revision(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unpublish_article(UUID) TO authenticated;


-- ----------------------------------------------------------------------------
-- 9. RPC VIEWS & LIKES (MULTI-USER SAFE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_article_view(p_article_id UUID, p_device_id TEXT, p_cooldown_hours INT DEFAULT 24)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_last_viewed TIMESTAMPTZ;
  v_cooldown_until TIMESTAMPTZ;
  v_cooldown_hours INT := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
BEGIN
  IF to_regclass('public.article_view_logs') IS NULL OR to_regclass('public.articles') IS NULL THEN RETURN false; END IF;
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN RETURN false; END IF;
  IF v_user_id IS NOT NULL THEN
    SELECT viewed_at INTO v_last_viewed FROM public.article_view_logs WHERE article_id = p_article_id AND user_id = v_user_id ORDER BY viewed_at DESC LIMIT 1;
  ELSE
    SELECT viewed_at INTO v_last_viewed FROM public.article_view_logs WHERE article_id = p_article_id AND device_id = v_device_id AND user_id IS NULL ORDER BY viewed_at DESC LIMIT 1;
  END IF;
  v_cooldown_until := v_last_viewed + (v_cooldown_hours || ' hours')::interval;
  IF v_last_viewed IS NULL OR now() > v_cooldown_until THEN
    INSERT INTO public.article_view_logs (article_id, device_id, user_id) VALUES (p_article_id, v_device_id, v_user_id);
    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.articles SET views = COALESCE(views, 0) + 1 WHERE id = p_article_id;
    RETURN true;
  ELSE RETURN false; END IF;
END; $$;
REVOKE EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_article_view(UUID, TEXT, INT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_article_liked(p_article_id UUID, p_device_id TEXT, p_user_id UUID DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
BEGIN
  IF to_regclass('public.article_like_logs') IS NULL THEN RETURN false; END IF;
  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.article_like_logs WHERE article_id = p_article_id AND user_id = v_user_id);
  END IF;
  IF length(v_device_id) >= 5 THEN
    RETURN EXISTS (SELECT 1 FROM public.article_like_logs WHERE article_id = p_article_id AND device_id = v_device_id AND user_id IS NULL);
  END IF;
  RETURN false;
END; $$;
REVOKE EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_article_liked(UUID, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.toggle_article_like(p_article_id UUID, p_device_id TEXT, p_user_id UUID DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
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
    UPDATE public.articles SET likes = GREATEST(0, likes - 1) WHERE id = p_article_id;
    RETURN false;
  ELSE
    IF v_user_id IS NOT NULL THEN
      INSERT INTO public.article_like_logs (article_id, device_id, user_id) VALUES (p_article_id, v_device_id, v_user_id)
      ON CONFLICT (article_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    ELSE
      INSERT INTO public.article_like_logs (article_id, device_id, user_id) VALUES (p_article_id, v_device_id, NULL)
      ON CONFLICT (article_id, device_id) WHERE user_id IS NULL DO NOTHING;
    END IF;
    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.articles SET likes = likes + 1 WHERE id = p_article_id;
    END IF;
    RETURN true;
  END IF;
END; $$;
REVOKE EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_article_like(UUID, TEXT, UUID) TO anon, authenticated;

-- Hardening Berita Views & Likes (Multi-User Safe)
CREATE OR REPLACE FUNCTION public.record_berita_view(p_berita_id uuid, p_device_id text, p_cooldown_hours int DEFAULT 24)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id UUID := auth.uid();
  last_viewed timestamptz;
  cooldown_until timestamptz;
  v_cooldown_hours int := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));
  v_device_id text := trim(substring(coalesce(p_device_id, '') from 1 for 100));
BEGIN
  IF to_regclass('public.berita_view_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN RETURN false; END IF;
  IF length(v_device_id) < 5 AND v_user_id IS NULL THEN RETURN false; END IF;
  IF v_user_id IS NOT NULL THEN
    SELECT viewed_at INTO last_viewed FROM public.berita_view_logs WHERE berita_id = p_berita_id AND user_id = v_user_id ORDER BY viewed_at DESC LIMIT 1;
  ELSE
    SELECT viewed_at INTO last_viewed FROM public.berita_view_logs WHERE berita_id = p_berita_id AND device_id = v_device_id AND user_id IS NULL ORDER BY viewed_at DESC LIMIT 1;
  END IF;
  cooldown_until := last_viewed + (v_cooldown_hours || ' hours')::interval;
  IF last_viewed IS NULL OR now() > cooldown_until THEN
    INSERT INTO public.berita_view_logs (berita_id, device_id, user_id) VALUES (p_berita_id, v_device_id, v_user_id);
    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.berita SET views = COALESCE(views, 0) + 1 WHERE id = p_berita_id;
    RETURN true;
  ELSE RETURN false; END IF;
END; $$;

CREATE OR REPLACE FUNCTION public.check_berita_liked(p_berita_id uuid, p_device_id text, p_user_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id UUID := CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE p_user_id END;
  v_device_id TEXT := trim(substring(coalesce(p_device_id, '') from 1 for 100));
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL THEN RETURN false; END IF;
  IF v_user_id IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.berita_like_logs WHERE berita_id = p_berita_id AND user_id = v_user_id);
  END IF;
  IF length(v_device_id) >= 5 THEN
    RETURN EXISTS (SELECT 1 FROM public.berita_like_logs WHERE berita_id = p_berita_id AND device_id = v_device_id AND user_id IS NULL);
  END IF;
  RETURN false;
END; $$;

CREATE OR REPLACE FUNCTION public.toggle_berita_like(p_berita_id uuid, p_device_id text, p_user_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
      DELETE FROM public.berita_like_logs WHERE berita_id = p_berita_id AND device_id = v_device_id AND user_id IS NULL;
    END IF;
    PERFORM set_config('app.allow_stats_update', 'true', true);
    UPDATE public.berita SET likes = GREATEST(0, likes - 1) WHERE id = p_berita_id;
    RETURN false;
  ELSE
    IF v_user_id IS NOT NULL THEN
      INSERT INTO public.berita_like_logs (berita_id, device_id, user_id) VALUES (p_berita_id, v_device_id, v_user_id)
      ON CONFLICT (berita_id, user_id) WHERE user_id IS NOT NULL DO NOTHING;
    ELSE
      INSERT INTO public.berita_like_logs (berita_id, device_id, user_id) VALUES (p_berita_id, v_device_id, NULL)
      ON CONFLICT (berita_id, device_id) WHERE user_id IS NULL DO NOTHING;
    END IF;
    IF FOUND THEN
      PERFORM set_config('app.allow_stats_update', 'true', true);
      UPDATE public.berita SET likes = likes + 1 WHERE id = p_berita_id;
    END IF;
    RETURN true;
  END IF;
END; $$;

