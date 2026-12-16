-- ============================================================================
-- MIGRATION: 20261128150000_reviewed_by_and_rejection_reason.sql
-- PURPOSE:
--   1. Tambah kolom reviewed_by dan rejection_reason di volunteer_applications.
--   2. Perbarui RPC set_volunteer_application_status agar:
--      - Wajib admin (auth.uid() IS NOT NULL AND public.is_admin())
--      - Mengisi reviewed_by dari auth.uid() di dalam fungsi (bukan dari klien)
--      - Mewajibkan alasan penolakan saat p_status = 'rejected'
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'volunteer_applications'
        AND column_name  = 'reviewed_by'
    ) THEN
      ALTER TABLE public.volunteer_applications
        ADD COLUMN reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name   = 'volunteer_applications'
        AND column_name  = 'rejection_reason'
    ) THEN
      ALTER TABLE public.volunteer_applications
        ADD COLUMN rejection_reason TEXT;
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.set_volunteer_application_status(UUID, TEXT);
DROP FUNCTION IF EXISTS public.set_volunteer_application_status(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.set_volunteer_application_status(
  p_application_id   UUID,
  p_status           TEXT,
  p_rejection_reason TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app              RECORD;
  v_item             RECORD;
  v_agenda           RECORD;
  v_count            INT;
  v_clean_reason     TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_status NOT IN ('accepted', 'rejected', 'pending') THEN
    RAISE EXCEPTION 'STATUS_INVALID:%', p_status;
  END IF;

  v_clean_reason := NULLIF(BTRIM(COALESCE(p_rejection_reason, '')), '');
  IF p_status = 'rejected' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED';
  END IF;

  SELECT id, agenda_id, item_id, item_name, status
    INTO v_app
    FROM public.volunteer_applications
   WHERE id = p_application_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPLICATION_NOT_FOUND';
  END IF;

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
     SET status           = p_status,
         reviewed_at      = CASE
           WHEN p_status IN ('accepted', 'rejected') THEN now()
           ELSE NULL
         END,
         reviewed_by      = CASE
           WHEN p_status IN ('accepted', 'rejected') THEN auth.uid()
           ELSE NULL
         END,
         rejection_reason = CASE
           WHEN p_status = 'rejected' THEN v_clean_reason
           ELSE NULL
         END
   WHERE id = p_application_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_volunteer_application_status(UUID, TEXT, TEXT)
  TO authenticated;
