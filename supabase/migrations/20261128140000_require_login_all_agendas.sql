-- ============================================================================
-- MIGRATION: 20261128140000_require_login_all_agendas.sql
-- PURPOSE:
--   1. Set require_login = true untuk seluruh agenda yang ada & default kolom.
--   2. Perbarui submit_agenda_registration agar wajib auth.uid() (menolak jika NULL).
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.agendas') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'agendas'
        AND column_name  = 'require_login'
    ) THEN
      UPDATE public.agendas
         SET require_login = true
       WHERE require_login IS DISTINCT FROM true;

      ALTER TABLE public.agendas
        ALTER COLUMN require_login SET DEFAULT true;
    END IF;
  END IF;
END $$;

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
  v_agenda            RECORD;
  v_item              RECORD;
  v_app_id            UUID;
  v_application_ids   UUID[]  := ARRAY[]::UUID[];
  v_item_names        TEXT[]  := ARRAY[]::TEXT[];
  v_total_accepted    INT;
  v_item_responses    JSONB;
  v_batch             UUID;
  v_now               TIMESTAMPTZ := now();
  v_initial_status    TEXT;
  v_single_choice     BOOLEAN;
  v_existing_target   TEXT;
  v_effective_user_id UUID;
BEGIN
  v_effective_user_id := auth.uid();
  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'LOGIN_REQUIRED';
  END IF;

  IF p_user_id IS NOT NULL AND p_user_id <> v_effective_user_id THEN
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

    IF v_single_choice THEN
      SELECT COALESCE(item_name, v_agenda.title)
        INTO v_existing_target
        FROM public.volunteer_applications
       WHERE agenda_id = p_agenda_id
         AND user_id   = v_effective_user_id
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

      IF EXISTS (
        SELECT 1
          FROM public.volunteer_applications
         WHERE agenda_id = p_agenda_id
           AND user_id   = v_effective_user_id
           AND item_id   = v_item.id
           AND COALESCE(status, 'pending') IN ('pending', 'accepted')
      ) THEN
        RAISE EXCEPTION 'ALREADY_APPLIED:%', v_item.name;
      END IF;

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
        v_effective_user_id,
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
    IF EXISTS (
      SELECT 1
        FROM public.volunteer_applications
       WHERE agenda_id = p_agenda_id
         AND user_id   = v_effective_user_id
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
      v_effective_user_id,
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
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_agenda_registration(UUID, UUID[], JSONB, TEXT, UUID, JSONB, UUID, TEXT, TEXT)
  TO authenticated, service_role;
