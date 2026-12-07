-- supabase/migrations/20261207_gc_whatsapp_delivery.sql
-- Gift cards delivered by WhatsApp: what became of the message.
--
-- Run it BEFORE turning on "Entrega por WhatsApp" in /admin/giftcards/shop.
-- It only adds two empty columns; it changes no order and can be run twice.
--
-- whatsapp_sent_at (already there) = WATI took the message.
-- whatsapp_error   (already there) = why it was not sent, or did not arrive.
ALTER TABLE public.gc_orders
  ADD COLUMN IF NOT EXISTS whatsapp_delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whatsapp_failure_notified_at TIMESTAMPTZ;

COMMENT ON COLUMN public.gc_orders.whatsapp_delivered_at IS
  'When the site learned from WATI that the gift message reached the recipient''s WhatsApp (delivered or read).';
COMMENT ON COLUMN public.gc_orders.whatsapp_failure_notified_at IS
  'When the buyer was emailed that the WhatsApp did not arrive (once per order). whatsapp_error holds the reason.';
