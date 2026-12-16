-- ============================================================================
-- MIGRATION: 20261126193000_performance_aggregation_rpcs.sql
-- PURPOSE:
--   1. Tambah indeks performa pada kolom filter/order utama.
--   2. Tambah RPC agregasi get_agenda_application_counts agar enrichment agenda
--      tidak menarik ribuan baris volunteer_applications ke Node.js.
--   3. Tambah RPC agregasi get_monthly_site_visitor_totals agar dashboard admin
--      tidak mengunduh seluruh baris site_visitors ke JavaScript.
-- ============================================================================

-- -----------------------------------------------------------------------
-- 1. Indeks Komposit untuk Query Publik & Admin
-- -----------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_volunteer_applications_agenda_item_status
      ON public.volunteer_applications (agenda_id, item_id, status);
  END IF;

  IF to_regclass('public.agendas') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_agendas_published_created
      ON public.agendas (is_published, created_at DESC);
  END IF;

  IF to_regclass('public.berita') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_berita_published_created
      ON public.berita (is_published, created_at DESC);
  END IF;

  IF to_regclass('public.site_visitors') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_site_visitors_created_at
      ON public.site_visitors (created_at);
  END IF;
END $$;

-- -----------------------------------------------------------------------
-- 2. RPC Agregasi Jumlah Pendaftar per Agenda / Item / Status
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_agenda_application_counts(
  p_agenda_ids UUID[]
)
RETURNS TABLE (
  agenda_id UUID,
  item_id   UUID,
  status    TEXT,
  row_count BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    va.agenda_id,
    va.item_id,
    va.status,
    COUNT(*)::BIGINT AS row_count
  FROM public.volunteer_applications va
  WHERE va.agenda_id = ANY(p_agenda_ids)
  GROUP BY va.agenda_id, va.item_id, va.status;
$$;

REVOKE EXECUTE ON FUNCTION public.get_agenda_application_counts(UUID[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_agenda_application_counts(UUID[])
  TO service_role;

-- -----------------------------------------------------------------------
-- 3. RPC Agregasi Kumulatif Pengunjung per Bulan (Admin Dashboard)
-- -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_monthly_site_visitor_totals(
  p_months INT DEFAULT 6
)
RETURNS TABLE (
  year_num         INT,
  month_num        INT,
  cumulative_total BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH months AS (
    SELECT date_trunc('month', now()) - (offs || ' months')::interval AS month_start
    FROM generate_series(GREATEST(COALESCE(p_months, 6), 1) - 1, 0, -1) AS offs
  )
  SELECT
    EXTRACT(YEAR FROM m.month_start)::INT AS year_num,
    EXTRACT(MONTH FROM m.month_start)::INT AS month_num,
    (
      SELECT COUNT(*)::BIGINT
      FROM public.site_visitors sv
      WHERE sv.created_at < (m.month_start + INTERVAL '1 month')
    ) AS cumulative_total
  FROM months m
  ORDER BY year_num ASC, month_num ASC;
$$;

REVOKE EXECUTE ON FUNCTION public.get_monthly_site_visitor_totals(INT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_monthly_site_visitor_totals(INT)
  TO service_role;
