-- supabase/migrations/20261201_gc_receipt_sent.sql
-- The buyer's receipt now goes out at purchase, also when the gift itself is
-- scheduled for a later date. It needs its own "sent" stamp: email_sent_at
-- keeps meaning "the gift was delivered to the recipient".
ALTER TABLE public.gc_orders
  ADD COLUMN IF NOT EXISTS receipt_sent_at TIMESTAMPTZ;
COMMENT ON COLUMN public.gc_orders.receipt_sent_at IS
  'When the buyer receipt email was sent (at purchase). email_sent_at = gift delivered to the recipient.';

-- Orders delivered before this change got their receipt with the delivery email.
UPDATE public.gc_orders
   SET receipt_sent_at = email_sent_at
 WHERE receipt_sent_at IS NULL AND email_sent_at IS NOT NULL;
