-- ============================================================================
-- MIGRATION: 20261125204500_require_login_and_pending_status.sql
-- PURPOSE:
--   1. Tambah kolom require_login (BOOLEAN) pada agendas (aktif default utk volunteer)
--   2. Tambah kolom user_id & applicant_email pada volunteer_applications
--   3. Perbarui CHECK constraint status menjadi ('pending', 'accepted', 'rejected')
--   4. Perbarui RPC submit_agenda_registration (simpan user_id & status 'pending')
--   5. Tambah RLS SELECT policy agar mahasiswa bisa melihat pendaftarannya sendiri
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. agendas: tambah kolom require_login
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'agendas'
      AND column_name  = 'require_login'
  ) THEN
    ALTER TABLE public.agendas
      ADD COLUMN require_login BOOLEAN NOT NULL DEFAULT false;

    -- Default wajib login untuk agenda open recruitment / volunteer
    UPDATE public.agendas
       SET require_login = true
     WHERE type = 'volunteer';

    RAISE NOTICE 'Kolom require_login ditambahkan ke agendas.';
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 2. volunteer_applications: tambah kolom user_id & applicant_email
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'user_id'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
    RAISE NOTICE 'Kolom user_id ditambahkan ke volunteer_applications.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'applicant_email'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN applicant_email TEXT;
    RAISE NOTICE 'Kolom applicant_email ditambahkan ke volunteer_applications.';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_volunteer_applications_user_id
  ON public.volunteer_applications (user_id, created_at DESC);

-- -----------------------------------------------------------------------
-- 3. Izinkan status 'pending', 'accepted', 'rejected'
-- -----------------------------------------------------------------------
ALTER TABLE public.volunteer_applications
  DROP CONSTRAINT IF EXISTS volunteer_applications_status_check;

ALTER TABLE public.volunteer_applications
  ADD CONSTRAINT volunteer_applications_status_check
  CHECK (status IN ('pending', 'accepted', 'rejected'));

-- -----------------------------------------------------------------------
-- 4. RLS Policy agar user login dapat membaca data pendaftarannya sendiri
-- -----------------------------------------------------------------------
ALTER TABLE public.volunteer_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own applications" ON public.volunteer_applications;
CREATE POLICY "Users can view own applications"
  ON public.volunteer_applications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- -----------------------------------------------------------------------
-- 5. Perbarui RPC submit_agenda_registration
--    Menyimpan user_id, applicant_email, dan default status 'pending'
-- -----------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB);
DROP FUNCTION IF EXISTS public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB, UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.submit_agenda_registration(
  p_agenda_id         UUID,
  p_item_ids          UUID[]   DEFAULT NULL,
  p_responses         JSONB    DEFAULT '{}'::jsonb,
  p_portofolio_url    TEXT     DEFAULT NULL,
  p_batch_id          UUID     DEFAULT NULL,
  p_responses_by_item JSONB    DEFAULT NULL,
  p_user_id           UUID     DEFAULT NULL,
  p_applicant_email   TEXT     DEFAULT NULL,
  p_status            TEXT     DEFAULT 'pending'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_agenda          RECORD;
  v_item            RECORD;
  v_app_id          UUID;
  v_application_ids UUID[]  := ARRAY[]::UUID[];
  v_item_names      TEXT[]  := ARRAY[]::TEXT[];
  v_total_accepted  INT;
  v_item_responses  JSONB;
  v_batch           UUID;
  v_now             TIMESTAMPTZ := now();
  v_initial_status  TEXT;
BEGIN
  v_initial_status := CASE
    WHEN p_status IN ('pending', 'accepted') THEN p_status
    ELSE 'pending'
  END;

  -- (a) Verifikasi agenda ada dan sudah dipublikasikan
  SELECT id, title, deadline, is_published, max_participants, type, allow_multiple_items, require_login
    INTO v_agenda
    FROM public.agendas
   WHERE id = p_agenda_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AGENDA_NOT_FOUND';
  END IF;

  IF NOT v_agenda.is_published THEN
    RAISE EXCEPTION 'AGENDA_NOT_PUBLISHED';
  END IF;

  -- (a2) Verifikasi wajib login bila agenda mengharuskan akun
  IF COALESCE(v_agenda.require_login, false) AND p_user_id IS NULL THEN
    RAISE EXCEPTION 'LOGIN_REQUIRED';
  END IF;

  -- (b) Deadline check (deadline disimpan sebagai TIMESTAMPTZ)
  IF v_agenda.deadline IS NOT NULL AND v_agenda.deadline < v_now THEN
    RAISE EXCEPTION 'DEADLINE_PASSED';
  END IF;

  -- (c) Tentukan batch_id untuk pengiriman multi-item
  v_batch := COALESCE(p_batch_id, gen_random_uuid());

  -- (d) Jika ada sub-item (posisi/cabang lomba), proses per item
  IF p_item_ids IS NOT NULL AND array_length(p_item_ids, 1) > 0 THEN

    IF v_agenda.type = 'volunteer' AND array_length(p_item_ids, 1) > 1 THEN
      RAISE EXCEPTION 'MULTIPLE_ITEMS_NOT_ALLOWED';
    END IF;

    FOR v_item IN
      SELECT id, name, quota
        FROM public.agenda_items
       WHERE id = ANY(p_item_ids)
         AND agenda_id = p_agenda_id
         FOR UPDATE
    LOOP
      IF NOT (v_item.id = ANY(p_item_ids)) THEN
        RAISE EXCEPTION 'INVALID_ITEM:%', v_item.id;
      END IF;

      -- Cegah duplikasi pendaftaran aktif pada akun & item yang sama
      IF p_user_id IS NOT NULL AND EXISTS (
        SELECT 1
          FROM public.volunteer_applications
         WHERE agenda_id = p_agenda_id
           AND user_id   = p_user_id
           AND item_id   = v_item.id
           AND COALESCE(status, 'pending') IN ('pending', 'accepted')
      ) THEN
        RAISE EXCEPTION 'ALREADY_APPLIED:%', v_item.name;
      END IF;

      -- Cek kuota per item (slot terpakai = pending + accepted; rejected bebas)
      IF v_item.quota IS NOT NULL THEN
        DECLARE
          v_accepted_count INT;
        BEGIN
          SELECT COUNT(*) INTO v_accepted_count
            FROM public.volunteer_applications
           WHERE agenda_id = p_agenda_id
             AND item_id   = v_item.id
             AND COALESCE(status, 'accepted') <> 'rejected';

          IF v_accepted_count >= v_item.quota THEN
            RAISE EXCEPTION 'QUOTA_FULL:%', v_item.name;
          END IF;
        END;
      END IF;

      IF p_responses_by_item IS NOT NULL THEN
        v_item_responses := COALESCE(p_responses_by_item->>(v_item.id::TEXT), p_responses::TEXT)::JSONB;
      ELSE
        v_item_responses := p_responses;
      END IF;

      INSERT INTO public.volunteer_applications (
        agenda_id,
        item_id,
        item_name,
        user_id,
        applicant_email,
        responses,
        portofolio_url,
        batch_id,
        status,
        created_at
      ) VALUES (
        p_agenda_id,
        v_item.id,
        v_item.name,
        p_user_id,
        p_applicant_email,
        COALESCE(v_item_responses, '{}'::jsonb),
        p_portofolio_url,
        v_batch,
        v_initial_status,
        v_now
      )
      RETURNING id INTO v_app_id;

      v_application_ids := array_append(v_application_ids, v_app_id);
      v_item_names      := array_append(v_item_names, v_item.name);
    END LOOP;

    IF array_length(v_item_names, 1) IS NULL OR
       array_length(v_item_names, 1) < array_length(p_item_ids, 1) THEN
      RAISE EXCEPTION 'INVALID_ITEM:satu atau lebih item tidak ditemukan';
    END IF;

  ELSE
    -- (e) Tidak ada sub-item — pendaftaran langsung ke agenda
    IF p_user_id IS NOT NULL AND EXISTS (
      SELECT 1
        FROM public.volunteer_applications
       WHERE agenda_id = p_agenda_id
         AND user_id   = p_user_id
         AND item_id IS NULL
         AND COALESCE(status, 'pending') IN ('pending', 'accepted')
    ) THEN
      RAISE EXCEPTION 'ALREADY_APPLIED:%', v_agenda.title;
    END IF;

    IF v_agenda.max_participants IS NOT NULL THEN
      DECLARE
        v_total INT;
      BEGIN
        SELECT COUNT(*) INTO v_total
          FROM public.volunteer_applications
         WHERE agenda_id = p_agenda_id
           AND COALESCE(status, 'accepted') <> 'rejected';

        IF v_total >= v_agenda.max_participants THEN
          RAISE EXCEPTION 'QUOTA_FULL:%', v_agenda.title;
        END IF;
      END;
    END IF;

    INSERT INTO public.volunteer_applications (
      agenda_id,
      user_id,
      applicant_email,
      responses,
      portofolio_url,
      batch_id,
      status,
      created_at
    ) VALUES (
      p_agenda_id,
      p_user_id,
      p_applicant_email,
      COALESCE(p_responses, '{}'::jsonb),
      p_portofolio_url,
      v_batch,
      v_initial_status,
      v_now
    )
    RETURNING id INTO v_app_id;

    v_application_ids := array_append(v_application_ids, v_app_id);
  END IF;

  SELECT COUNT(*) INTO v_total_accepted
    FROM public.volunteer_applications
   WHERE agenda_id = p_agenda_id
     AND COALESCE(status, 'accepted') <> 'rejected';

  RETURN jsonb_build_object(
    'application_ids', to_jsonb(v_application_ids),
    'item_names',      to_jsonb(v_item_names),
    'total_accepted',  v_total_accepted,
    'batch_id',        v_batch,
    'status',          v_initial_status
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB, UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB, UUID, TEXT, TEXT)
  TO service_role;
