-- ============================================================================
-- DIAGNOSTICS: list_functions.sql (READ-ONLY)
-- PURPOSE: Menginventarisasi seluruh fungsi di schema public, mengecek status
--          SECURITY DEFINER, konfigurasi search_path, dan hak akses EXECUTE.
-- ============================================================================

SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS arguments,
  p.prosecdef AS is_security_definer,
  array_to_string(p.proconfig, ', ') AS search_path_config,
  r.rolname AS owner,
  CASE
    WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'YES'
    ELSE 'NO'
  END AS anon_can_execute,
  CASE
    WHEN has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'YES'
    ELSE 'NO'
  END AS authenticated_can_execute,
  CASE
    WHEN p.proacl IS NULL OR p.proacl::text LIKE '%=X/public%' THEN 'YES (PUBLIC default)'
    ELSE 'NO'
  END AS public_has_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles r ON r.oid = p.proowner
WHERE n.nspname = 'public'
ORDER BY p.proname;

