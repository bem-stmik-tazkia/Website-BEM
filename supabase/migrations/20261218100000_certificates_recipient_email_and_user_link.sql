-- =======================================================================
-- BEM STMIK Tazkia - Tautan Email Penerima Sertifikat (Tanpa Daftar) &
-- Pemisahan Pencabutan Akses User vs Pencabutan Keabsahan Sertifikat
-- Jalankan file SQL ini di Supabase Dashboard -> SQL Editor (idempoten)
-- =======================================================================

-- 1. Tambah kolom recipient_email khusus admin & auto-claim login pertama
ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS recipient_email TEXT;

DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'certificates'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%recipient_email%'
  LOOP
    EXECUTE format('ALTER TABLE public.certificates DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.certificates
  ADD CONSTRAINT certificates_recipient_email_len_chk
  CHECK (recipient_email IS NULL OR char_length(recipient_email) <= 320);

CREATE INDEX IF NOT EXISTS idx_certificates_recipient_email_lower
  ON public.certificates (lower(recipient_email))
  WHERE recipient_email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_certificates_pending_email_claim
  ON public.certificates (lower(recipient_email))
  WHERE user_id IS NULL AND recipient_email IS NOT NULL;

-- 2. Trigger normalisasi sertifikat: ikut sanitasi & lowercase recipient_email
CREATE OR REPLACE FUNCTION public.sync_certificate_user_and_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_email TEXT;
BEGIN
  NEW.updated_at := now();
  NEW.certificate_code := upper(trim(regexp_replace(COALESCE(NEW.certificate_code, ''), '[\x00-\x1F\x7F]', '', 'g')));
  NEW.certificate_number := trim(regexp_replace(COALESCE(NEW.certificate_number, ''), '[\x00-\x1F\x7F]', '', 'g'));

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

  v_clean_email := lower(btrim(regexp_replace(COALESCE(NEW.recipient_email, ''), '[\x00-\x1F\x7F\s]', '', 'g')));
  IF v_clean_email = '' THEN
    NEW.recipient_email := NULL;
  ELSE
    NEW.recipient_email := left(v_clean_email, 320);
  END IF;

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

-- 3. Auto-tautkan sertifikat yang masih menunggu email saat pemilik akun login / profil dibuat
CREATE OR REPLACE FUNCTION public.link_pending_certificates_on_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email TEXT := lower(btrim(COALESCE(NEW.email, '')));
BEGIN
  IF v_email <> '' THEN
    UPDATE public.certificates
    SET user_id = NEW.id
    WHERE user_id IS NULL
      AND recipient_email IS NOT NULL
      AND lower(recipient_email) = v_email;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_link_pending_certificates_on_profile ON public.profiles';
    EXECUTE '
      CREATE TRIGGER trg_link_pending_certificates_on_profile
      AFTER INSERT OR UPDATE OF email ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.link_pending_certificates_on_profile()
    ';
  END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.link_pending_certificates_on_profile() FROM PUBLIC, anon, authenticated;
