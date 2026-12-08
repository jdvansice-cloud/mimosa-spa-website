-- supabase/checks/gc_from_name.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it before and after migrations/20261208_gc_from_name.sql.
--
-- A good answer:
--   * before the migration: both rows say exists = false and grid 2 is empty.
--   * after the migration: both rows say exists = true and grid 2 lists the
--     two length checks (80 characters).

-- 1. The new columns and whether each exists.
SELECT w.table_name, w.column_name,
       (c.column_name IS NOT NULL) AS exists,
       c.data_type, c.is_nullable, c.column_default
FROM (VALUES
  ('order_items', 'gc_from_name'),
  ('gc_orders', 'from_name')
) AS w(table_name, column_name)
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = w.table_name
 AND c.column_name = w.column_name
ORDER BY w.table_name, w.column_name;

-- 2. The length checks.
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conname IN ('order_items_gc_from_name_length', 'gc_orders_from_name_length')
ORDER BY conname;
