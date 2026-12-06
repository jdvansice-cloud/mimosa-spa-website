-- supabase/checks/gc_pickup.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it before and after migrations/20261206_gc_pickup.sql.
--
-- A good answer:
--   * before the migration: every row says exists = false, and grid 2 shows a
--     delivery-method check that allows only email, whatsapp and self.
--   * after the migration: every row says exists = true, and grid 2 allows
--     email, whatsapp, self and pickup.

-- 1. The new columns and whether each exists.
SELECT w.table_name, w.column_name,
       (c.column_name IS NOT NULL) AS exists,
       c.data_type, c.is_nullable, c.column_default
FROM (VALUES
  ('order_items', 'gc_pickup_config_id'),
  ('gc_orders', 'pickup_config_id'),
  ('gc_orders', 'pickup_ready_at'),
  ('gc_orders', 'pickup_ready_by'),
  ('gc_orders', 'pickup_ready_notified_at'),
  ('gc_orders', 'pickup_delivered_at'),
  ('gc_orders', 'pickup_delivered_by'),
  ('gc_orders', 'pickup_delivered_to'),
  ('gift_card_serial_config', 'pickup_notify_email'),
  ('gc_shop_settings', 'pickup_enabled')
) AS w(table_name, column_name)
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public'
 AND c.table_name = w.table_name
 AND c.column_name = w.column_name
ORDER BY w.table_name, w.column_name;

-- 2. The delivery-method check on order_items (whatever it is named).
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.order_items'::regclass
  AND contype = 'c'
  AND pg_get_constraintdef(oid) LIKE '%gc_delivery_method%';

-- 3. The pending-pick-up index.
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND indexname = 'idx_gc_orders_pickup_pending';
