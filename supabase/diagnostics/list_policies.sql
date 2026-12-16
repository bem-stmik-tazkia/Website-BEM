-- ============================================================================
-- DIAGNOSTICS: list_policies.sql (READ-ONLY)
-- PURPOSE: Menginventarisasi seluruh policy RLS di schema public dan storage.
-- ============================================================================

SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd AS command,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE schemaname IN ('public', 'storage')
ORDER BY schemaname, tablename, policyname;

