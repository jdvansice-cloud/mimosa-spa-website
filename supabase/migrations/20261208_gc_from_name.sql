-- "De parte de": the name a buyer can put on a gift card as its sender. The
-- bag line keeps it in order_items.gc_from_name; the card's own row
-- (gc_orders.from_name) carries it to the picture and the messages.
-- Optional and up to 80 characters. No policy change: both tables keep the
-- access they have. Re-runnable: columns are IF NOT EXISTS and each check is
-- added only when absent.

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS gc_from_name TEXT;
ALTER TABLE public.gc_orders ADD COLUMN IF NOT EXISTS from_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND conname = 'order_items_gc_from_name_length'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_gc_from_name_length
      CHECK (gc_from_name IS NULL OR char_length(gc_from_name) <= 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.gc_orders'::regclass
      AND conname = 'gc_orders_from_name_length'
  ) THEN
    ALTER TABLE public.gc_orders
      ADD CONSTRAINT gc_orders_from_name_length
      CHECK (from_name IS NULL OR char_length(from_name) <= 80);
  END IF;
END $$;
