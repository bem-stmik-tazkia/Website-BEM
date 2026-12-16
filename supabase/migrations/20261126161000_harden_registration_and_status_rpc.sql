-- ============================================================================
-- MIGRATION: 20261126161000_harden_registration_and_status_rpc.sql
-- PURPOSE:
--   1. Tutup celah SECURITY DEFINER pada set_volunteer_application_status:
--      - Tolak eksekusi langsung dari anon & authenticated (hanya service_role / is_admin())
--      - Sinkronkan cek kuota item & max_participants saat admin menerima/mengubah status
--   2. Kunci RLS & privilege pada volunteer_applications dan agenda_items
--   3. Perketat submit_agenda_registration:
--      - Hapus overload lama 6-parameter jika masih tersisa
--      - Pastikan hanya service_role yang bisa mengeksekusi
--      - Cegah user login mengambil >1 slot aktif pada agenda pilihan tunggal (Oprec / single-item)
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. Kunci tabel volunteer_applications & agenda_items
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NOT NULL THEN
    ALTER TABLE public.volunteer_applications ENABLE ROW LEVEL SECURITY;
    REVOKE INSERT, UPDATE, DELETE ON public.volunteer_applications FROM PUBLIC, anon, authenticated;
  END IF;

  IF to_regclass('public.agenda_items') IS NOT NULL THEN
    ALTER TABLE public.agenda_items ENABLE ROW LEVEL SECURITY;

    EXECUTE 'DROP POLICY IF EXISTS "Public can view published agenda items" ON public.agenda_items';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can insert agenda items" ON public.agenda_items';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can update agenda items" ON public.agenda_items';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can delete agenda items" ON public.agenda_items';

    EXECUTE 'CREATE POLICY "Public can view published agenda items" ON public.agenda_items FOR SELECT USING (EXISTS (SELECT 1 FROM public.agendas a WHERE a.id = agenda_items.agenda_id AND (COALESCE(a.is_published, true) = true OR public.is_admin())))';
    EXECUTE 'CREATE POLICY "Admins can insert agenda items" ON public.agenda_items FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can update agenda items" ON public.agenda_items FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can delete agenda items" ON public.agenda_items FOR DELETE TO authenticated USING (public.is_admin())';

    REVOKE INSERT, UPDATE, DELETE ON public.agenda_items FROM PUBLIC, anon;
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 2. Hardening set_volunteer_application_status
--    Hanya boleh dijalankan service_role (atau admin terverifikasi)
-- -----------------------------------------------------------------------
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
  v_agenda RECORD;
  v_count  INT;
BEGIN
  -- Defense-in-depth: tolak panggilan non-service_role & non-admin
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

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

  -- Cek kuota sebelum mengubah ke accepted (termasuk cegah terima ulang melebihi kuota)
  IF p_status = 'accepted' THEN
    IF v_app.item_id IS NOT NULL THEN
      SELECT id, quota
        INTO v_item
        FROM public.agenda_items
       WHERE id = v_app.item_id
         FOR UPDATE;

      IF FOUND AND v_item.quota IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count
          FROM public.volunteer_applications
         WHERE agenda_id = v_app.agenda_id
           AND item_id   = v_app.item_id
           AND COALESCE(status, 'accepted') <> 'rejected'
           AND id       <> p_application_id;

        IF v_count >= v_item.quota THEN
          RAISE EXCEPTION 'QUOTA_FULL:%', COALESCE(v_app.item_name, v_app.item_id::TEXT);
        END IF;
      END IF;
    ELSE
      SELECT id, title, max_participants
        INTO v_agenda
        FROM public.agendas
       WHERE id = v_app.agenda_id
         FOR UPDATE;

      IF FOUND AND v_agenda.max_participants IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count
          FROM public.volunteer_applications
         WHERE agenda_id = v_app.agenda_id
           AND COALESCE(status, 'accepted') <> 'rejected'
           AND id       <> p_application_id;

        IF v_count >= v_agenda.max_participants THEN
          RAISE EXCEPTION 'QUOTA_FULL:%', COALESCE(v_agenda.title, v_agenda.id::TEXT);
        END IF;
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
  TO service_role;

-- -----------------------------------------------------------------------
-- 3. Hardening submit_agenda_registration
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
  v_single_choice   BOOLEAN;
  v_existing_target TEXT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  v_initial_status := CASE
    WHEN p_status IN ('pending', 'accepted') THEN p_status
    ELSE 'pending'
  END;

  -- (a) Verifikasi agenda ada, terpublikasi, & kunci baris agar transaksi kuota serial/atomik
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

  IF COALESCE(v_agenda.require_login, false) AND p_user_id IS NULL THEN
    RAISE EXCEPTION 'LOGIN_REQUIRED';
  END IF;

  -- (b) Deadline check
  IF v_agenda.deadline IS NOT NULL AND v_agenda.deadline < v_now THEN
    RAISE EXCEPTION 'DEADLINE_PASSED';
  END IF;

  v_batch := COALESCE(p_batch_id, gen_random_uuid());
  v_single_choice := (v_agenda.type = 'volunteer' OR NOT COALESCE(v_agenda.allow_multiple_items, true));

  -- (c) Jika ada sub-item (posisi/cabang lomba)
  IF p_item_ids IS NOT NULL AND array_length(p_item_ids, 1) > 0 THEN

    IF v_single_choice AND array_length(p_item_ids, 1) > 1 THEN
      RAISE EXCEPTION 'MULTIPLE_ITEMS_NOT_ALLOWED';
    END IF;

    -- Pada mode pilihan tunggal (Oprec / single-item), cegah 1 akun memegang slot ganda di agenda yang sama
    IF v_single_choice AND p_user_id IS NOT NULL THEN
      SELECT COALESCE(item_name, v_agenda.title)
        INTO v_existing_target
        FROM public.volunteer_applications
       WHERE agenda_id = p_agenda_id
         AND user_id   = p_user_id
         AND COALESCE(status, 'pending') IN ('pending', 'accepted')
       LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'ALREADY_APPLIED:%', v_existing_target;
      END IF;
    END IF;

    FOR v_item IN
      SELECT id, name, quota
        FROM public.agenda_items
       WHERE id = ANY(p_item_ids)
         AND agenda_id = p_agenda_id
         ORDER BY sort_order ASC, id ASC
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
    -- (d) Tidak ada sub-item — pendaftaran langsung ke agenda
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
