-- Pick up a physical gift card at a spa: the shop can offer "pick up at a spa"
-- as a delivery choice, the order remembers which spa and the hand-over, and
-- the spa can be told by email when a card is ready.
-- Re-runnable: every step is IF NOT EXISTS or looks the constraint up first.

-- 1. order_items: allow 'pickup' as a delivery method, and remember the spa.
-- The check was added inline in 20261102_bag_giftcards_first.sql, so Postgres
-- named it order_items_gc_delivery_method_check; look it up by its definition
-- instead of trusting that name, so a different name does not make this fail.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%gc_delivery_method%'
  LOOP
    EXECUTE format('ALTER TABLE public.order_items DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_gc_delivery_method_check
  CHECK (gc_delivery_method IN ('email','whatsapp','self','pickup'));

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS gc_pickup_config_id UUID REFERENCES public.gift_card_serial_config(id);

-- 2. gc_orders: the spa chosen for pick-up, and when the card was marked
-- ready, the customer was told, and the card was handed over (and to whom).
ALTER TABLE public.gc_orders
  ADD COLUMN IF NOT EXISTS pickup_config_id UUID REFERENCES public.gift_card_serial_config(id),
  ADD COLUMN IF NOT EXISTS pickup_ready_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_ready_by TEXT,
  ADD COLUMN IF NOT EXISTS pickup_ready_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_delivered_by TEXT,
  ADD COLUMN IF NOT EXISTS pickup_delivered_to TEXT;

-- Orders still waiting at a spa.
CREATE INDEX IF NOT EXISTS idx_gc_orders_pickup_pending
  ON public.gc_orders (pickup_config_id)
  WHERE pickup_config_id IS NOT NULL AND pickup_delivered_at IS NULL;

-- 3. Each spa's own address for "a card is waiting for you" notices.
ALTER TABLE public.gift_card_serial_config
  ADD COLUMN IF NOT EXISTS pickup_notify_email TEXT;

-- 4. Pick-up stays off until the owner turns it on.
ALTER TABLE public.gc_shop_settings
  ADD COLUMN IF NOT EXISTS pickup_enabled BOOLEAN NOT NULL DEFAULT false;
