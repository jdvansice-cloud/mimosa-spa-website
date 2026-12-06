-- supabase/checks/treatment_gift_cards_columns.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it BEFORE migrations/20261203_treatment_gift_cards.sql and paste the
-- answer back. Two result grids (the editor shows the last one by default;
-- run each select on its own to see both).
--
-- A good answer, before the migration:
--   * grid 1: gc_orders.catalog_item_id and order_items.gc_catalog_item_id
--     are nullable (is_nullable = YES), so a treatment card, which has no
--     catalogue item, can be stored.
--   * grid 1: all seven gift_cards columns are present (print_amount,
--     print_treatments, promotion_id, promotion_name, gift_treatment_names,
--     base_amount_cents, tax_cents).
--   * grid 1: none of the new columns exists yet (gc_orders.treatment_names,
--     order_items.gc_treatment_names, gc_promotion_id, ... and
--     gc_shop_settings.treatments_mindbody_giftcard_id), unless somebody
--     added them earlier.
--   * grid 2: no check constraint names item_kind.
-- If any of this differs, stop and say so before running the migration.

-- 1. The columns the feature reads or writes.
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    table_name = 'gc_shop_settings'
    OR (table_name = 'order_items' AND column_name LIKE 'gc\_%')
    OR (table_name = 'gc_orders' AND column_name IN
        ('catalog_item_id', 'item_kind', 'treatment_names', 'promotion_id', 'promotion_name'))
    OR (table_name = 'gift_cards' AND column_name IN
        ('print_amount', 'print_treatments', 'promotion_id', 'promotion_name',
         'gift_treatment_names', 'base_amount_cents', 'tax_cents'))
  )
ORDER BY table_name, ordinal_position;

-- 2. The check constraints on the two order tables.
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'c'
  AND conrelid IN ('public.gc_orders'::regclass, 'public.order_items'::regclass)
ORDER BY 1, 2;
