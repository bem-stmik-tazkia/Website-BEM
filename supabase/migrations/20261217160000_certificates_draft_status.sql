-- =======================================================================
-- BEM STMIK Tazkia - Status Draft Sertifikat (Simpan di Admin Sebelum Kirim)
-- + Perlindungan RLS & Verifikasi Publik agar Draft tidak bocor ke Pendaftar
-- Jalankan file SQL ini di Supabase Dashboard -> SQL Editor (idempoten)
-- =======================================================================

-- 1. Perluas constraint status agar mendukung 'draft', 'issued', dan 'revoked'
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
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.certificates DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.certificates
  ADD CONSTRAINT certificates_status_check
  CHECK (status IN ('draft', 'issued', 'revoked'));

-- 2. Perbarui trigger normalisasi: kelola status 'draft' & segarkan issued_at saat dipublikasikan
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

-- 3. RLS ketat: mahasiswa HANYA bisa membaca sertifikat miliknya yg sudah dirilis ('issued'/'revoked'), BUKAN 'draft'
DROP POLICY IF EXISTS "Users view own certificates" ON public.certificates;
CREATE POLICY "Users view own certificates"
  ON public.certificates
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id AND status IN ('issued', 'revoked'));

-- 4. Verifikasi publik QR/kode TIDAK menampilkan sertifikat berstatus 'draft'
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
