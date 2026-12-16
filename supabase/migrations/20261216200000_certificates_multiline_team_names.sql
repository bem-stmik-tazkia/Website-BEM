-- =======================================================================
-- BEM STMIK Tazkia - Dukungan Daftar Nama Tim Panjang & Multi-Baris pada E-Sertifikat
-- Jalankan file SQL ini di Supabase Dashboard -> SQL Editor (aman dijalankan ulang / idempoten)
-- =======================================================================

-- 1. Longgarkan batas panjang recipient_name agar muat Nama Tim + seluruh anggota (hingga 800 karakter)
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
      AND pg_get_constraintdef(con.oid) ILIKE '%recipient_name%'
  LOOP
    EXECUTE format('ALTER TABLE public.certificates DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.certificates
  ADD CONSTRAINT certificates_recipient_name_length_chk
  CHECK (char_length(recipient_name) BETWEEN 1 AND 800);

-- 1b. Izinkan 1 pendaftaran memiliki >1 sertifikat (mis. buka semua anggota tim / multi-template Peserta + Juara)
DROP INDEX IF EXISTS public.idx_certificates_app_unique;
CREATE INDEX IF NOT EXISTS idx_certificates_application_id
  ON public.certificates (application_id)
  WHERE application_id IS NOT NULL;

-- 2. Perbarui trigger normalisasi agar mempertahankan baris baru (\n) untuk daftar nama tim
CREATE OR REPLACE FUNCTION public.sync_certificate_user_and_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  IF NEW.status = 'revoked' AND NEW.revoked_at IS NULL THEN
    NEW.revoked_at := now();
  ELSIF NEW.status = 'issued' THEN
    NEW.revoked_at := NULL;
    NEW.revoked_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;
