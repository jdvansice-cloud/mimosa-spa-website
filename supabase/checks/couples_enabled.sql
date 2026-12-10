-- supabase/checks/couples_enabled.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it before and after migrations/20261210_couples_enabled.sql.
--
-- Statement 1 is safe at any time: before the migration exists = false,
-- after it exists = true.
SELECT (c.column_name IS NOT NULL) AS exists, c.data_type, c.is_nullable, c.column_default
FROM (VALUES ('couples_enabled')) AS w(column_name)
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = 'treatment_settings'
 AND c.column_name = w.column_name;

-- Statement 2: run it ONLY after the migration (it fails with "column does not
-- exist" before). How many treatments the owner has ticked "Disponible en pareja".
SELECT count(*) FILTER (WHERE couples_enabled) AS ticked, count(*) AS total
FROM public.treatment_settings;
