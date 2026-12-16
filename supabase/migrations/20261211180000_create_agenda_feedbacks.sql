-- ============================================================================
-- MIGRATION: 20261211180000_create_agenda_feedbacks.sql
-- PURPOSE:
--   1. Tambah opsi require_feedback per template sertifikat (default TRUE)
--   2. Buat tabel agenda_feedbacks terpadu untuk:
--      - Feedback pra-klaim E-Sertifikat (termasuk template tanpa agenda)
--      - Feedback pendaftar lomba/kegiatan (dapat sertifikat atau tidak)
--      - Feedback publik semua akun login pada halaman detail acara (/agenda/[slug])
--   3. RLS ketat:
--      - Teks pendapat & saran HANYA dapat dibaca pemilik sendiri atau Admin
--      - Publik hanya memperoleh ringkasan rating (total & rata-rata) via RPC
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. Tambah kolom require_feedback di certificate_templates
-- -----------------------------------------------------------------------
ALTER TABLE public.certificate_templates
  ADD COLUMN IF NOT EXISTS require_feedback BOOLEAN NOT NULL DEFAULT true;

-- -----------------------------------------------------------------------
-- 2. Buat tabel agenda_feedbacks
-- -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agenda_feedbacks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_id       UUID REFERENCES public.agendas(id) ON DELETE CASCADE,
  template_id     UUID REFERENCES public.certificate_templates(id) ON DELETE SET NULL,
  certificate_id  UUID REFERENCES public.certificates(id) ON DELETE SET NULL,
  application_id  UUID REFERENCES public.volunteer_applications(id) ON DELETE SET NULL,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating          SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment         TEXT NOT NULL CHECK (char_length(comment) BETWEEN 5 AND 1000),
  suggestion      TEXT CHECK (suggestion IS NULL OR char_length(suggestion) <= 1000),
  is_anonymous    BOOLEAN NOT NULL DEFAULT false,
  reviewer_name   TEXT CHECK (reviewer_name IS NULL OR char_length(reviewer_name) <= 120),
  role_label      TEXT CHECK (role_label IS NULL OR char_length(role_label) <= 120),
  source          TEXT NOT NULL DEFAULT 'agenda'
                  CHECK (source IN ('agenda', 'registration', 'certificate')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_agenda_feedback_target CHECK (
    agenda_id IS NOT NULL OR template_id IS NOT NULL OR certificate_id IS NOT NULL
  )
);

-- 1 feedback per user per agenda (jika tertaut ke agenda)
CREATE UNIQUE INDEX IF NOT EXISTS idx_agenda_feedbacks_user_agenda
  ON public.agenda_feedbacks (agenda_id, user_id)
  WHERE agenda_id IS NOT NULL;

-- 1 feedback per user per sertifikat mandiri (jika template sertifikat tanpa agenda_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_agenda_feedbacks_user_cert
  ON public.agenda_feedbacks (certificate_id, user_id)
  WHERE agenda_id IS NULL AND certificate_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_agenda_feedbacks_agenda_created
  ON public.agenda_feedbacks (agenda_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agenda_feedbacks_template_created
  ON public.agenda_feedbacks (template_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_agenda_feedbacks_user_created
  ON public.agenda_feedbacks (user_id, created_at DESC);

-- -----------------------------------------------------------------------
-- 3. Trigger normalisasi & timestamp
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sanitize_agenda_feedback_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.comment := trim(regexp_replace(COALESCE(NEW.comment, ''), '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'));
  IF NEW.suggestion IS NOT NULL THEN
    NEW.suggestion := NULLIF(trim(regexp_replace(NEW.suggestion, '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  END IF;
  IF NEW.is_anonymous THEN
    NEW.reviewer_name := NULL;
  ELSIF NEW.reviewer_name IS NOT NULL THEN
    NEW.reviewer_name := NULLIF(trim(regexp_replace(NEW.reviewer_name, '[\x01-\x1F\x7F]', '', 'g')), '');
  END IF;
  IF NEW.role_label IS NOT NULL THEN
    NEW.role_label := NULLIF(trim(regexp_replace(NEW.role_label, '[\x01-\x1F\x7F]', '', 'g')), '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sanitize_agenda_feedback_row ON public.agenda_feedbacks;
CREATE TRIGGER trg_sanitize_agenda_feedback_row
  BEFORE INSERT OR UPDATE ON public.agenda_feedbacks
  FOR EACH ROW
  EXECUTE FUNCTION public.sanitize_agenda_feedback_row();

-- -----------------------------------------------------------------------
-- 4. Row Level Security (Privasi ketat: komentar & saran hanya untuk pemilik & Admin)
-- -----------------------------------------------------------------------
ALTER TABLE public.agenda_feedbacks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "agenda_feedbacks_select_own_or_admin" ON public.agenda_feedbacks;
CREATE POLICY "agenda_feedbacks_select_own_or_admin"
  ON public.agenda_feedbacks
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "agenda_feedbacks_insert_own" ON public.agenda_feedbacks;
CREATE POLICY "agenda_feedbacks_insert_own"
  ON public.agenda_feedbacks
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Pembaruan ditolak untuk pengguna biasa (1 akun = 1 feedback permanen, tidak bisa diedit); hanya admin yang dapat memperbarui jika diperlukan.
DROP POLICY IF EXISTS "agenda_feedbacks_update_own" ON public.agenda_feedbacks;
DROP POLICY IF EXISTS "agenda_feedbacks_update_admin" ON public.agenda_feedbacks;
CREATE POLICY "agenda_feedbacks_update_admin"
  ON public.agenda_feedbacks
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "agenda_feedbacks_delete_admin" ON public.agenda_feedbacks;
CREATE POLICY "agenda_feedbacks_delete_admin"
  ON public.agenda_feedbacks
  FOR DELETE
  USING (public.is_admin());

-- -----------------------------------------------------------------------
-- 5. RPC Ringkasan Rating Publik (Hanya total & rata-rata, tanpa teks saran/PII)
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_agenda_feedback_summary(p_agenda_id UUID)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'total_count', COUNT(*)::INTEGER,
    'average_rating', COALESCE(ROUND(AVG(rating)::NUMERIC, 2), 0)::FLOAT8
  )
  FROM public.agenda_feedbacks
  WHERE agenda_id = p_agenda_id;
$$;

REVOKE EXECUTE ON FUNCTION public.get_agenda_feedback_summary(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_agenda_feedback_summary(UUID) TO anon, authenticated, service_role;

-- -----------------------------------------------------------------------
-- 6. Aktifkan Supabase Realtime agar Lonceng Admin menerima notif langsung
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'agenda_feedbacks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.agenda_feedbacks;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;
