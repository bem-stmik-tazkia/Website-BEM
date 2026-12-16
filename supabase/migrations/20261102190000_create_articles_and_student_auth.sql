-- ============================================================================
-- MIGRATION: 20261102190000_create_articles_and_student_auth.sql
-- DESKRIPSI: Langkah 1 Implementasi Fitur Artikel Mahasiswa dengan Moderasi Admin
--            - Penyesuaian skema public.profiles (email, avatar_url, role mahasiswa/admin)
--            - Trigger auto-provisioning Google OAuth & verifikasi domain @student.stmik.tazkia.ac.id
--            - Pembuatan tabel public.articles & check constraints batasan input (5.5)
--            - Pembuatan tabel public.article_revisions & unique index (6.1)
--            - Pembuatan tabel public.article_audit_log (ON DELETE SET NULL, snapshot title & author_id)
--            - Penegakan kuota: race-condition safe (pg_advisory_xact_lock), timezone Asia/Jakarta,
--              pengecualian admin dari kuota
--            - Trigger proteksi slug artikel published
--            - Pengamanan seluruh fungsi SECURITY DEFINER dengan SET search_path = ''
-- TANGGAL: 2026-11-02
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. PENYESUAIAN TABEL PUBLIC.PROFILES
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email'
  ) THEN
    ALTER TABLE public.profiles ADD COLUMN email TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'avatar_url'
  ) THEN
    ALTER TABLE public.profiles ADD COLUMN avatar_url TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'created_at'
  ) THEN
    ALTER TABLE public.profiles ADD COLUMN created_at TIMESTAMPTZ DEFAULT now();
  END IF;
END $$;

-- Sinkronisasi email yang kosong dari auth.users jika ada
UPDATE public.profiles p
SET email = lower(u.email)
FROM auth.users u
WHERE p.id = u.id AND (p.email IS NULL OR p.email = '');

-- Migrasi role lama yang bukan admin menjadi 'mahasiswa'
UPDATE public.profiles
SET role = 'mahasiswa'
WHERE role NOT IN ('mahasiswa', 'admin');

-- Ubah default role menjadi 'mahasiswa' dan terapkan CHECK constraint
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'mahasiswa';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint 
    WHERE conname = 'check_profiles_role' AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles DROP CONSTRAINT check_profiles_role;
  END IF;

  ALTER TABLE public.profiles 
    ADD CONSTRAINT check_profiles_role CHECK (role IN ('mahasiswa', 'admin'));
END $$;

-- Index unik untuk email di profiles
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_unique 
  ON public.profiles(lower(email)) 
  WHERE email IS NOT NULL;


-- ----------------------------------------------------------------------------
-- 2. TRIGGER AUTO-PROVISIONING & VALIDASI DOMAIN KAMPUS (HANDLE_NEW_USER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT := pg_catalog.lower(pg_catalog.btrim(coalesce(new.email, '')));
  v_full_name TEXT;
  v_avatar_url TEXT;
  v_role TEXT;
  v_email_verified BOOLEAN;
  v_domain TEXT;
BEGIN
  -- 1. Validasi format email
  IF v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN
    RAISE EXCEPTION 'Akses ditolak: Format email tidak valid.';
  END IF;

  -- 2. Verifikasi status email_verified:
  -- Dibaca dari new.email_confirmed_at ATAU new.raw_user_meta_data->>'email_verified'
  v_email_verified := (
    new.email_confirmed_at IS NOT NULL OR
    pg_catalog.lower(coalesce(new.raw_user_meta_data->>'email_verified', 'false')) IN ('true', '1', 't')
  );

  IF NOT v_email_verified THEN
    RAISE EXCEPTION 'Akses ditolak: Email belum diverifikasi oleh penyedia otentikasi.';
  END IF;

  -- Ekstrak domain persis setelah tanda '@' dalam format lower()
  v_domain := pg_catalog.lower(pg_catalog.split_part(v_email, '@', 2));

  -- 3. Tentukan hak akses: Admin via allowlist atau Mahasiswa via domain kampus
  IF EXISTS (SELECT 1 FROM public.admins WHERE email = v_email) THEN
    v_role := 'admin';
  ELSIF v_domain = 'student.stmik.tazkia.ac.id' THEN
    v_role := 'mahasiswa';
  ELSE
    RAISE EXCEPTION 'Akses ditolak: Hanya akun @student.stmik.tazkia.ac.id yang diizinkan untuk mahasiswa.';
  END IF;

  -- 4. Ambil metadata profil dari akun Google
  v_full_name := coalesce(
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    pg_catalog.split_part(v_email, '@', 1)
  );

  v_avatar_url := coalesce(
    new.raw_user_meta_data->>'avatar_url',
    new.raw_user_meta_data->>'picture',
    null
  );

  -- 5. Auto-provisioning ke public.profiles
  -- ON CONFLICT tidak memperbarui role untuk mencegah privilege escalation
  INSERT INTO public.profiles (id, email, full_name, avatar_url, role, created_at)
  VALUES (new.id, v_email, v_full_name, v_avatar_url, v_role, pg_catalog.now())
  ON CONFLICT (id) DO UPDATE
  SET email = coalesce(public.profiles.email, EXCLUDED.email),
      full_name = coalesce(public.profiles.full_name, EXCLUDED.full_name),
      avatar_url = coalesce(public.profiles.avatar_url, EXCLUDED.avatar_url);

  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. TABEL PUBLIC.ARTICLES & BATASAN INPUT (SECTION 5.5)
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
  submitted_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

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
-- 4. TABEL PUBLIC.ARTICLE_REVISIONS (SECTION 6.1)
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

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_note_len' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_note_len CHECK (review_note IS NULL OR char_length(review_note) BETWEEN 10 AND 500);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rev_note_required_on_reject' AND conrelid = 'public.article_revisions'::regclass) THEN
    ALTER TABLE public.article_revisions ADD CONSTRAINT rev_note_required_on_reject CHECK (status <> 'rejected' OR (review_note IS NOT NULL AND char_length(btrim(review_note)) >= 10));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS one_open_revision
  ON public.article_revisions(article_id)
  WHERE status IN ('draft', 'pending', 'rejected');

CREATE INDEX IF NOT EXISTS idx_article_revisions_article_id ON public.article_revisions(article_id);
CREATE INDEX IF NOT EXISTS idx_article_revisions_author_id ON public.article_revisions(author_id);


-- ----------------------------------------------------------------------------
-- 5. TABEL PUBLIC.ARTICLE_AUDIT_LOG (SECTION 6.0)
-- ----------------------------------------------------------------------------
-- article_id ON DELETE SET NULL agar jejak audit tetap utuh saat artikel dihapus.
-- Kolom snapshot article_title dan author_id merekam konteks artikel secara permanen.
CREATE TABLE IF NOT EXISTS public.article_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id UUID REFERENCES public.articles(id) ON DELETE SET NULL,
  article_title TEXT,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

DO $$
DECLARE
  v_fk_name TEXT;
BEGIN
  -- Tambah kolom snapshot jika belum ada
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'article_audit_log' AND column_name = 'article_title') THEN
    ALTER TABLE public.article_audit_log ADD COLUMN article_title TEXT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'article_audit_log' AND column_name = 'author_id') THEN
    ALTER TABLE public.article_audit_log ADD COLUMN author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;

  -- Pastikan foreign key article_id diset ke ON DELETE SET NULL (bukan CASCADE)
  SELECT conname INTO v_fk_name
  FROM pg_constraint
  WHERE conrelid = 'public.article_audit_log'::regclass
    AND contype = 'f'
    AND confrelid = 'public.articles'::regclass;

  IF v_fk_name IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.article_audit_log DROP CONSTRAINT ' || quote_ident(v_fk_name);
  END IF;

  ALTER TABLE public.article_audit_log
    ADD CONSTRAINT article_audit_log_article_id_fkey
    FOREIGN KEY (article_id) REFERENCES public.articles(id) ON DELETE SET NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_article_audit_log_article_id ON public.article_audit_log(article_id);
CREATE INDEX IF NOT EXISTS idx_article_audit_log_author_id ON public.article_audit_log(author_id);


-- ----------------------------------------------------------------------------
-- 6. PENEGAKAN KUOTA & PROTEKSI SLUG DI DATABASE (SECTION 5.5 & 8.1)
-- ----------------------------------------------------------------------------

-- A. Trigger update otomatis kolom updated_at pada articles
CREATE OR REPLACE FUNCTION public.set_articles_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_articles_updated_at ON public.articles;
CREATE TRIGGER trg_articles_updated_at
  BEFORE UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.set_articles_updated_at();

REVOKE ALL ON FUNCTION public.set_articles_updated_at() FROM PUBLIC, anon, authenticated;

-- B. Trigger proteksi keabadian slug setelah pertama kali artikel dipublikasikan
CREATE OR REPLACE FUNCTION public.protect_published_slug()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (OLD.published_at IS NOT NULL OR OLD.status = 'published') AND NEW.slug <> OLD.slug THEN
    RAISE EXCEPTION 'Slug artikel yang sudah pernah dipublikasikan tidak boleh diubah agar tautan tetap valid.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_published_slug ON public.articles;
CREATE TRIGGER trg_protect_published_slug
  BEFORE UPDATE OF slug ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.protect_published_slug();

REVOKE ALL ON FUNCTION public.protect_published_slug() FROM PUBLIC, anon, authenticated;

-- C. Trigger validasi kuota mahasiswa: 10 draft aktif, 3 pending serentak, 5 pengajuan/hari
CREATE OR REPLACE FUNCTION public.check_article_quotas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_draft_count INT;
  v_pending_count INT;
  v_daily_submit_count INT;
BEGIN
  -- 1. Pengecualian Admin
  IF EXISTS (
    SELECT 1 FROM public.admins a 
    JOIN public.profiles p ON a.email = pg_catalog.lower(p.email) 
    WHERE p.id = NEW.author_id
  ) OR EXISTS (
    SELECT 1 FROM public.profiles 
    WHERE id = NEW.author_id AND role = 'admin'
  ) THEN
    IF NEW.status = 'pending' AND NEW.submitted_at IS NULL THEN
      NEW.submitted_at = pg_catalog.now();
    END IF;
    RETURN NEW;
  END IF;

  -- 2. Advisory lock per author
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('article_quota'), pg_catalog.hashtext(NEW.author_id::text));

  -- 3. Validasi kuota draft (maksimal 10 draft aktif)
  IF NEW.status = 'draft' AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status <> 'draft')) THEN
    SELECT COUNT(*) INTO v_draft_count
    FROM public.articles
    WHERE author_id = NEW.author_id AND status = 'draft';

    IF v_draft_count >= 10 THEN
      RAISE EXCEPTION 'Batas kuota tercapai: Maksimal 10 draft artikel aktif per mahasiswa.';
    END IF;
  END IF;

  -- 4. Validasi kuota pending (maksimal 3 artikel/revisi pending bersamaan)
  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status <> 'pending')) THEN
    SELECT (
      (SELECT COUNT(*) FROM public.articles WHERE author_id = NEW.author_id AND status = 'pending') +
      (SELECT COUNT(*) FROM public.article_revisions WHERE author_id = NEW.author_id AND status = 'pending')
    ) INTO v_pending_count;

    IF v_pending_count >= 3 THEN
      RAISE EXCEPTION 'Batas kuota tercapai: Maksimal 3 pengajuan berstatus pending secara bersamaan.';
    END IF;

    -- Validasi kuota harian (maksimal 5 pengajuan dalam 1 hari kalender Asia/Jakarta)
    SELECT COUNT(*) INTO v_daily_submit_count
    FROM public.articles
    WHERE author_id = NEW.author_id 
      AND submitted_at >= (pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta');

    IF v_daily_submit_count >= 5 THEN
      RAISE EXCEPTION 'Batas kuota harian tercapai: Maksimal 5 pengajuan artikel per hari.';
    END IF;

    IF NEW.submitted_at IS NULL THEN
      NEW.submitted_at = pg_catalog.now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_article_quotas ON public.articles;
CREATE TRIGGER trg_check_article_quotas
  BEFORE INSERT OR UPDATE ON public.articles
  FOR EACH ROW EXECUTE PROCEDURE public.check_article_quotas();

REVOKE ALL ON FUNCTION public.check_article_quotas() FROM PUBLIC, anon, authenticated;

-- D. Trigger validasi kuota pending pada revisi
CREATE OR REPLACE FUNCTION public.check_revision_quotas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_pending_count INT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.admins a 
    JOIN public.profiles p ON a.email = pg_catalog.lower(p.email) 
    WHERE p.id = NEW.author_id
  ) OR EXISTS (
    SELECT 1 FROM public.profiles 
    WHERE id = NEW.author_id AND role = 'admin'
  ) THEN
    IF NEW.status = 'pending' AND NEW.submitted_at IS NULL THEN
      NEW.submitted_at = pg_catalog.now();
    END IF;
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('article_quota'), pg_catalog.hashtext(NEW.author_id::text));

  IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND OLD.status <> 'pending')) THEN
    SELECT (
      (SELECT COUNT(*) FROM public.articles WHERE author_id = NEW.author_id AND status = 'pending') +
      (SELECT COUNT(*) FROM public.article_revisions WHERE author_id = NEW.author_id AND status = 'pending')
    ) INTO v_pending_count;

    IF v_pending_count >= 3 THEN
      RAISE EXCEPTION 'Batas kuota tercapai: Maksimal 3 pengajuan berstatus pending secara bersamaan.';
    END IF;

    IF NEW.submitted_at IS NULL THEN
      NEW.submitted_at = pg_catalog.now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_revision_quotas ON public.article_revisions;
CREATE TRIGGER trg_check_revision_quotas
  BEFORE INSERT OR UPDATE ON public.article_revisions
  FOR EACH ROW EXECUTE PROCEDURE public.check_revision_quotas();

REVOKE ALL ON FUNCTION public.check_revision_quotas() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 7. DEFAULT DENY / ROW LEVEL SECURITY (RLS) ACTIVATION
-- ----------------------------------------------------------------------------
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.article_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.articles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.article_revisions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.article_audit_log FROM anon;
