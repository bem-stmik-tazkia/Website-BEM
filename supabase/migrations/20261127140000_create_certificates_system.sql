-- ============================================================================
-- MIGRATION: 20261127140000_create_certificates_system.sql
-- PURPOSE:
--   1. Tambah tabel certificate_templates dan certificates untuk sistem E-Sertifikat
--      (tanpa menyimpan NIM atau Email/Gmail — hanya nama, peran, & kode verifikasi)
--   2. Trigger normalisasi, sanitasi karakter kontrol, dan timestamp
--   3. RLS ketat: admin kelola via service_role / is_admin(), mahasiswa baca miliknya (user_id)
--   4. RPC SECURITY DEFINER verify_certificate(TEXT) terkunci ke service_role
--   5. Aktifkan supabase_realtime untuk public.certificates
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. Tabel certificate_templates
-- -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.certificate_templates (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_id             UUID REFERENCES public.agendas(id) ON DELETE SET NULL,
  title                 TEXT NOT NULL CHECK (char_length(title) <= 200),
  subtitle              TEXT NOT NULL DEFAULT 'SERTIFIKAT PENGHARGAAN' CHECK (char_length(subtitle) <= 120),
  description           TEXT CHECK (description IS NULL OR char_length(description) <= 600),
  event_date_label      TEXT CHECK (event_date_label IS NULL OR char_length(event_date_label) <= 120),
  location              TEXT CHECK (location IS NULL OR char_length(location) <= 200),
  number_prefix         TEXT NOT NULL DEFAULT 'SERT/BEM-TAZKIA' CHECK (char_length(number_prefix) <= 80),
  design_preset         TEXT NOT NULL DEFAULT 'classic-navy'
                        CHECK (design_preset IN ('classic-navy', 'emerald-gold', 'modern-royal', 'custom-bg')),
  background_image_url  TEXT CHECK (background_image_url IS NULL OR char_length(background_image_url) <= 1000),
  layout_config         JSONB NOT NULL DEFAULT '{}'::jsonb,
  signers               JSONB NOT NULL DEFAULT '[]'::jsonb,
  issued_city           TEXT NOT NULL DEFAULT 'Bogor' CHECK (char_length(issued_city) <= 80),
  issued_date_label     TEXT CHECK (issued_date_label IS NULL OR char_length(issued_date_label) <= 120),
  created_by            UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cert_templates_agenda
  ON public.certificate_templates (agenda_id, created_at DESC);

-- -----------------------------------------------------------------------
-- 2. Tabel certificates
-- -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.certificates (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  certificate_code      TEXT NOT NULL UNIQUE CHECK (char_length(certificate_code) BETWEEN 6 AND 40),
  certificate_number    TEXT NOT NULL CHECK (char_length(certificate_number) <= 100),
  template_id           UUID REFERENCES public.certificate_templates(id) ON DELETE SET NULL,
  agenda_id             UUID REFERENCES public.agendas(id) ON DELETE SET NULL,
  application_id        UUID REFERENCES public.volunteer_applications(id) ON DELETE SET NULL,
  user_id               UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  recipient_name        TEXT NOT NULL CHECK (char_length(recipient_name) BETWEEN 1 AND 800),
  role_title            TEXT NOT NULL DEFAULT 'Peserta' CHECK (char_length(role_title) <= 120),
  activity_title        TEXT NOT NULL CHECK (char_length(activity_title) <= 200),
  activity_date_label   TEXT CHECK (activity_date_label IS NULL OR char_length(activity_date_label) <= 120),
  description_override  TEXT CHECK (description_override IS NULL OR char_length(description_override) <= 400),
  issued_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  issued_date_label     TEXT CHECK (issued_date_label IS NULL OR char_length(issued_date_label) <= 120),
  custom_file_url       TEXT CHECK (custom_file_url IS NULL OR char_length(custom_file_url) <= 1000),
  render_snapshot       JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                TEXT NOT NULL DEFAULT 'issued'
                        CHECK (status IN ('draft', 'issued', 'revoked')),
  revoked_reason        TEXT CHECK (revoked_reason IS NULL OR char_length(revoked_reason) <= 300),
  revoked_at            TIMESTAMPTZ,
  created_by            UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP INDEX IF EXISTS public.idx_certificates_app_unique;
CREATE INDEX IF NOT EXISTS idx_certificates_application_id
  ON public.certificates (application_id)
  WHERE application_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_certificates_code_upper
  ON public.certificates (upper(certificate_code));

CREATE INDEX IF NOT EXISTS idx_certificates_user_id
  ON public.certificates (user_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS idx_certificates_agenda_id
  ON public.certificates (agenda_id, issued_at DESC);

CREATE INDEX IF NOT EXISTS idx_certificates_template_id
  ON public.certificates (template_id, created_at DESC);

-- Bersihkan kolom/fungsi NIM & email bila tabel sertifikat pernah dibuat dengan skema lama
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_link_certificates_on_profile_upsert ON public.profiles';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.link_certificates_on_profile_upsert();
DROP FUNCTION IF EXISTS public.is_verified_student_email_match(TEXT);
DROP FUNCTION IF EXISTS public.mask_certificate_nim(TEXT);
DROP INDEX IF EXISTS public.idx_certificates_email_lower;
DROP INDEX IF EXISTS public.idx_certificates_number_upper;

ALTER TABLE public.certificates
  DROP COLUMN IF EXISTS recipient_email,
  DROP COLUMN IF EXISTS recipient_nim;

-- -----------------------------------------------------------------------
-- 3. Trigger normalisasi, sanitasi, & timestamp
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_certificate_template_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_certificate_template_updated_at ON public.certificate_templates;
CREATE TRIGGER trg_touch_certificate_template_updated_at
  BEFORE UPDATE ON public.certificate_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_certificate_template_updated_at();

CREATE OR REPLACE FUNCTION public.sync_certificate_user_and_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.certificate_code := upper(trim(regexp_replace(COALESCE(NEW.certificate_code, ''), '[\x01-\x1F\x7F]', '', 'g')));
  NEW.certificate_number := trim(regexp_replace(COALESCE(NEW.certificate_number, ''), '[\x01-\x1F\x7F]', '', 'g'));
  NEW.recipient_name := btrim(
    regexp_replace(
      regexp_replace(
        regexp_replace(COALESCE(NEW.recipient_name, ''), E'\\r\\n?', chr(10), 'g'),
        E'[\\x00-\\x09\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        '',
        'g'
      ),
      E'\\n{2,}',
      chr(10),
      'g'
    ),
    E' \t\r\n'
  );

  IF TG_OP = 'UPDATE' AND OLD.status = 'draft' AND NEW.status = 'issued' THEN
    NEW.issued_at := now();
  END IF;

  IF NEW.status = 'revoked' AND NEW.revoked_at IS NULL THEN
    NEW.revoked_at := now();
  ELSIF NEW.status IN ('draft', 'issued') THEN
    NEW.revoked_at := NULL;
    NEW.revoked_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_certificate_user_and_timestamps ON public.certificates;
CREATE TRIGGER trg_sync_certificate_user_and_timestamps
  BEFORE INSERT OR UPDATE ON public.certificates
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_certificate_user_and_timestamps();

REVOKE EXECUTE ON FUNCTION public.touch_certificate_template_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_certificate_user_and_timestamps() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------
-- 4. Row Level Security (RLS)
-- -----------------------------------------------------------------------
ALTER TABLE public.certificate_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.certificate_templates FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.certificate_templates FROM authenticated;
GRANT SELECT ON public.certificate_templates TO authenticated;
GRANT ALL ON public.certificate_templates TO service_role;

REVOKE ALL ON public.certificates FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.certificates FROM authenticated;
GRANT SELECT ON public.certificates TO authenticated;
GRANT ALL ON public.certificates TO service_role;

DROP POLICY IF EXISTS "Admins full access certificate_templates" ON public.certificate_templates;
CREATE POLICY "Admins full access certificate_templates"
  ON public.certificate_templates
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins full access certificates" ON public.certificates;
CREATE POLICY "Admins full access certificates"
  ON public.certificates
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Users view own certificates" ON public.certificates;
CREATE POLICY "Users view own certificates"
  ON public.certificates
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id AND status IN ('issued', 'revoked'));

-- -----------------------------------------------------------------------
-- 5. RPC Verifikasi Terkunci (HANYA service_role via server rate-limited)
--    Hanya mencocokkan certificate_code acak berentropi tinggi.
-- -----------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.verify_certificate(TEXT);

CREATE OR REPLACE FUNCTION public.verify_certificate(p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean TEXT := upper(trim(COALESCE(p_code, '')));
  v_cert  RECORD;
  v_signers JSONB := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF v_clean = ''
     OR char_length(v_clean) < 6
     OR char_length(v_clean) > 40
     OR v_clean !~ '^[A-Z0-9-]+$' THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT
    c.id,
    c.certificate_code,
    c.certificate_number,
    c.recipient_name,
    c.role_title,
    c.activity_title,
    c.activity_date_label,
    c.description_override,
    c.issued_at,
    c.issued_date_label,
    c.render_snapshot,
    c.status,
    c.revoked_reason,
    c.revoked_at
  INTO v_cert
  FROM public.certificates c
  WHERE upper(c.certificate_code) = v_clean
    AND c.status IN ('issued', 'revoked')
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF jsonb_typeof(v_cert.render_snapshot->'signers') = 'array' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'name', COALESCE(elem->>'name', ''),
          'role', COALESCE(elem->>'role', '')
        )
      ),
      '[]'::jsonb
    )
    INTO v_signers
    FROM jsonb_array_elements(v_cert.render_snapshot->'signers') AS elem;
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'certificate_code', v_cert.certificate_code,
    'certificate_number', v_cert.certificate_number,
    'recipient_name', v_cert.recipient_name,
    'role_title', v_cert.role_title,
    'activity_title', v_cert.activity_title,
    'activity_date_label', v_cert.activity_date_label,
    'description', COALESCE(v_cert.description_override, v_cert.render_snapshot->>'description'),
    'subtitle', COALESCE(v_cert.render_snapshot->>'subtitle', 'SERTIFIKAT PENGHARGAAN'),
    'design_preset', COALESCE(v_cert.render_snapshot->>'design_preset', 'classic-navy'),
    'issued_city', COALESCE(v_cert.render_snapshot->>'issued_city', 'Bogor'),
    'issued_date_label', v_cert.issued_date_label,
    'issued_at', v_cert.issued_at,
    'status', v_cert.status,
    'revoked_reason', v_cert.revoked_reason,
    'revoked_at', v_cert.revoked_at,
    'signers_summary', v_signers
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.verify_certificate(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_certificate(TEXT) TO service_role;

-- -----------------------------------------------------------------------
-- 6. Daftarkan tabel certificates pada supabase_realtime
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
        FROM pg_publication_tables
       WHERE pubname    = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename  = 'certificates'
    ) THEN
      BEGIN
        EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.certificates';
        RAISE NOTICE 'Tabel public.certificates ditambahkan ke supabase_realtime.';
      EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'Lewati penambahan supabase_realtime untuk certificates: %', SQLERRM;
      END;
    END IF;
  END IF;
END $$;
