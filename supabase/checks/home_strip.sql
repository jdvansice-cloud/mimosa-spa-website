-- supabase/checks/home_strip.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it before and after migrations/20261209_home_strip.sql.
--
-- A good answer:
--   * before the migration: grid 1 says exists = false for both columns and
--     grid 2 and 3 are empty.
--   * after the migration: both columns exist = true, the function is listed,
--     and grid 3 shows execute for service_role only (not anon, authenticated
--     or PUBLIC).

-- 1. The new columns and whether each exists.
SELECT w.column_name,
       (c.column_name IS NOT NULL) AS exists,
       c.data_type, c.is_nullable
FROM (VALUES ('home_rank'), ('home_image_url')) AS w(column_name)
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = 'treatment_settings'
 AND c.column_name = w.column_name
ORDER BY w.column_name;

-- 2. The function, whether it runs with the caller's rights, and the one-per-rank index.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'home_most_booked';

SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'treatment_settings'
  AND indexname = 'treatment_settings_home_rank_key';

-- 3. Who may execute the function.
SELECT r.rolname,
       has_function_privilege(r.rolname, 'public.home_most_booked(timestamp, int)', 'execute') AS can_execute
FROM pg_roles r
WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
  AND to_regprocedure('public.home_most_booked(timestamp, int)') IS NOT NULL
ORDER BY r.rolname;
