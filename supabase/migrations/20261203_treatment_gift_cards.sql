-- Treatment gift cards sold online: the line's treatments and promotion, and
-- the Mindbody card they are sold as (empty = the feature is off).
-- No foreign key on the promotion ids: a promotion can be deleted, and the
-- name is kept as a snapshot.
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS gc_treatment_names TEXT[],
  ADD COLUMN IF NOT EXISTS gc_promotion_id UUID,
  ADD COLUMN IF NOT EXISTS gc_promotion_name TEXT;
ALTER TABLE public.gc_orders
  ADD COLUMN IF NOT EXISTS treatment_names TEXT[],
  ADD COLUMN IF NOT EXISTS promotion_id UUID,
  ADD COLUMN IF NOT EXISTS promotion_name TEXT;
ALTER TABLE public.gc_shop_settings
  ADD COLUMN IF NOT EXISTS treatments_mindbody_giftcard_id INTEGER;
