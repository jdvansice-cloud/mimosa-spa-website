-- supabase/migrations/20261202_gc_catalog_sold_on.sql
-- Where a catalogue item is offered to customers, and how long its card is valid.
-- Privilege membership cards are gift cards worth more than they cost, sold from
-- the Privilege page instead of the gift card shop, with their own validity.
ALTER TABLE public.gc_catalog_items
  ADD COLUMN IF NOT EXISTS sold_on TEXT NOT NULL DEFAULT 'giftcards'
  CHECK (sold_on IN ('giftcards', 'privilege'));
COMMENT ON COLUMN public.gc_catalog_items.sold_on IS
  'Page that offers this item: giftcards (/giftcards shop) or privilege (/menu/membresia).';

ALTER TABLE public.gc_catalog_items
  ADD COLUMN IF NOT EXISTS validity_months INTEGER
  CHECK (validity_months IS NULL OR (validity_months BETWEEN 1 AND 60));
COMMENT ON COLUMN public.gc_catalog_items.validity_months IS
  'Months a card bought online is valid. NULL = one year.';
