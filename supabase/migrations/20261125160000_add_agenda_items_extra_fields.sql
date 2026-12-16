-- ============================================================================
-- MIGRATION: 20261125160000_add_agenda_items_extra_fields.sql
-- PURPOSE:
--   1. Tambah kolom extra_fields (JSONB) ke agenda_items
--   2. Tambah kolom responses (JSONB) ke volunteer_applications
--      agar RPC submit_agenda_registration bisa menyimpan jawaban dinamis
--   3. Tambah kolom item_id & item_name ke volunteer_applications (jika belum ada)
--   4. Buat/perbarui RPC submit_agenda_registration  — atomik, quota-safe
--   5. Buat/perbarui RPC set_volunteer_application_status — quota-safe
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. agenda_items: tambah kolom extra_fields
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'agenda_items'
      AND column_name  = 'extra_fields'
  ) THEN
    ALTER TABLE public.agenda_items
      ADD COLUMN extra_fields JSONB NOT NULL DEFAULT '[]'::jsonb;
    RAISE NOTICE 'Kolom extra_fields ditambahkan ke agenda_items.';
  ELSE
    RAISE NOTICE 'Kolom extra_fields sudah ada di agenda_items, dilewati.';
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 2a. volunteer_applications: lepas NOT NULL constraint kolom lama
--     (sistem baru menyimpan semua jawaban di responses JSONB)
-- -----------------------------------------------------------------------
DO $$
DECLARE
  col TEXT;
BEGIN
  FOREACH col IN ARRAY ARRAY['nama_lengkap','nim','program_studi','angkatan','no_whatsapp','alasan_bergabung']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'volunteer_applications'
        AND column_name  = col
        AND is_nullable  = 'NO'
    ) THEN
      EXECUTE format('ALTER TABLE public.volunteer_applications ALTER COLUMN %I DROP NOT NULL', col);
      RAISE NOTICE 'NOT NULL dihapus dari kolom %', col;
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------
-- 2. volunteer_applications: tambah kolom responses
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'responses'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN responses JSONB NOT NULL DEFAULT '{}'::jsonb;
    RAISE NOTICE 'Kolom responses ditambahkan ke volunteer_applications.';
  ELSE
    RAISE NOTICE 'Kolom responses sudah ada di volunteer_applications, dilewati.';
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 3. volunteer_applications: tambah kolom item_id & item_name (jika belum)
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'item_id'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN item_id UUID REFERENCES public.agenda_items(id) ON DELETE SET NULL;
    RAISE NOTICE 'Kolom item_id ditambahkan ke volunteer_applications.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'item_name'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN item_name TEXT;
    RAISE NOTICE 'Kolom item_name ditambahkan ke volunteer_applications.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'volunteer_applications'
      AND column_name  = 'batch_id'
  ) THEN
    ALTER TABLE public.volunteer_applications
      ADD COLUMN batch_id UUID;
    RAISE NOTICE 'Kolom batch_id ditambahkan ke volunteer_applications.';
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 4. RPC submit_agenda_registration
--    Menyimpan satu atau beberapa registrasi sekaligus (multi-item),
--    memeriksa kuota per item secara atomik menggunakan FOR UPDATE,
--    dan mengembalikan {application_ids, item_names, total_accepted}.
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_agenda_registration(
  p_agenda_id         UUID,
  p_item_ids          UUID[]   DEFAULT NULL,
  p_responses         JSONB    DEFAULT '{}'::jsonb,
  p_portofolio_url    TEXT     DEFAULT NULL,
  p_batch_id          UUID     DEFAULT NULL,
  p_responses_by_item JSONB    DEFAULT NULL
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
BEGIN
  -- (a) Verifikasi agenda ada dan sudah dipublikasikan
  SELECT id, title, deadline, is_published, max_participants, type, allow_multiple_items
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

  -- (b) Deadline check (deadline disimpan sebagai TIMESTAMPTZ)
  IF v_agenda.deadline IS NOT NULL AND v_agenda.deadline < v_now THEN
    RAISE EXCEPTION 'DEADLINE_PASSED';
  END IF;

  -- (c) Tentukan batch_id untuk pengiriman multi-item
  v_batch := COALESCE(p_batch_id, gen_random_uuid());

  -- (d) Jika ada sub-item (posisi/cabang lomba), proses per item
  IF p_item_ids IS NOT NULL AND array_length(p_item_ids, 1) > 0 THEN

    -- Validasi allow_multiple_items untuk volunteer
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
      -- Periksa apakah item_id benar-benar ada dalam p_item_ids
      IF NOT (v_item.id = ANY(p_item_ids)) THEN
        RAISE EXCEPTION 'INVALID_ITEM:%', v_item.id;
      END IF;

      -- Cek kuota per item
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

      -- Ambil responses khusus untuk item ini (jika ada)
      IF p_responses_by_item IS NOT NULL THEN
        v_item_responses := COALESCE(p_responses_by_item->>(v_item.id::TEXT), p_responses::TEXT)::JSONB;
      ELSE
        v_item_responses := p_responses;
      END IF;

      -- Insert baris pendaftaran
      INSERT INTO public.volunteer_applications (
        agenda_id,
        item_id,
        item_name,
        responses,
        portofolio_url,
        batch_id,
        status,
        created_at
      ) VALUES (
        p_agenda_id,
        v_item.id,
        v_item.name,
        COALESCE(v_item_responses, '{}'::jsonb),
        p_portofolio_url,
        v_batch,
        'accepted',
        v_now
      )
      RETURNING id INTO v_app_id;

      v_application_ids := array_append(v_application_ids, v_app_id);
      v_item_names      := array_append(v_item_names, v_item.name);
    END LOOP;

    -- Pastikan semua item_id yang diminta valid
    IF array_length(v_item_names, 1) IS NULL OR
       array_length(v_item_names, 1) < array_length(p_item_ids, 1) THEN
      RAISE EXCEPTION 'INVALID_ITEM:satu atau lebih item tidak ditemukan';
    END IF;

  ELSE
    -- (e) Tidak ada sub-item — pendaftaran langsung ke agenda
    -- Cek kuota global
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
      responses,
      portofolio_url,
      batch_id,
      status,
      created_at
    ) VALUES (
      p_agenda_id,
      COALESCE(p_responses, '{}'::jsonb),
      p_portofolio_url,
      v_batch,
      'accepted',
      v_now
    )
    RETURNING id INTO v_app_id;

    v_application_ids := array_append(v_application_ids, v_app_id);
  END IF;

  -- (f) Hitung total pendaftar aktif setelah insert
  SELECT COUNT(*) INTO v_total_accepted
    FROM public.volunteer_applications
   WHERE agenda_id = p_agenda_id
     AND COALESCE(status, 'accepted') <> 'rejected';

  RETURN jsonb_build_object(
    'application_ids', to_jsonb(v_application_ids),
    'item_names',      to_jsonb(v_item_names),
    'total_accepted',  v_total_accepted,
    'batch_id',        v_batch
  );
END;
$$;

-- Hak akses: hanya service_role (server-side) yang boleh memanggil RPC ini
REVOKE EXECUTE ON FUNCTION public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB)
  TO service_role;

-- -----------------------------------------------------------------------
-- 5. RPC set_volunteer_application_status
--    Mengubah status penerimaan pendaftar dengan cek kuota per item.
-- -----------------------------------------------------------------------
-- Drop dulu agar bisa ubah return type (lama: mungkin JSONB/record, baru: VOID)
DROP FUNCTION IF EXISTS public.set_volunteer_application_status(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.set_volunteer_application_status(
  p_application_id UUID,
  p_status         TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app    RECORD;
  v_item   RECORD;
  v_count  INT;
BEGIN
  IF p_status NOT IN ('accepted', 'rejected', 'pending') THEN
    RAISE EXCEPTION 'STATUS_INVALID:%', p_status;
  END IF;

  SELECT id, agenda_id, item_id, item_name, status
    INTO v_app
    FROM public.volunteer_applications
   WHERE id = p_application_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND';
  END IF;

  -- Cek kuota sebelum menerima
  IF p_status = 'accepted' AND v_app.item_id IS NOT NULL THEN
    SELECT id, quota
      INTO v_item
      FROM public.agenda_items
     WHERE id = v_app.item_id
       FOR UPDATE;

    IF FOUND AND v_item.quota IS NOT NULL THEN
      SELECT COUNT(*) INTO v_count
        FROM public.volunteer_applications
       WHERE item_id = v_app.item_id
         AND status  = 'accepted'
         AND id     <> p_application_id;

      IF v_count >= v_item.quota THEN
        RAISE EXCEPTION 'QUOTA_FULL:%', COALESCE(v_app.item_name, v_app.item_id::TEXT);
      END IF;
    END IF;
  END IF;

  UPDATE public.volunteer_applications
     SET status = p_status
   WHERE id = p_application_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT)
  TO service_role, authenticated;
