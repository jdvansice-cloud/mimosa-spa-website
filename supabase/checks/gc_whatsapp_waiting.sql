-- supabase/checks/gc_whatsapp_waiting.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it BEFORE turning on "Entrega por WhatsApp" in /admin/giftcards/shop.
--
-- It lists every paid gift card order that asked for WhatsApp delivery and
-- has not been sent by WhatsApp. Once the switch is on, the site sends those
-- messages by itself (it looks every 10 minutes, up to 20 orders each time),
-- so this is the list of people who would get a message from the spa's number.
--
-- A good answer: no rows. The switch has been off since the shop opened, and
-- while it is off the checkout refuses WhatsApp delivery, so no order should
-- be waiting. A row here is an order to look at before turning the switch on.
--
--   what_happens   what the site does with the order once the switch is on:
--                  "sent within 10 minutes"       it is due now
--                  "sent on <day>"                the buyer chose that day (9:00 in Panama)
--                  "sent when its card is issued" paid, the card is still being made
--                  "not sent again by itself"     one try already failed; the reason follows
--                  "never sent: no phone"         the order has no number

select
  o.order_number,
  (o.created_at at time zone 'America/Panama')::date as bought,
  o.status,
  o.item_name,
  o.recipient_name,
  o.recipient_phone,
  case
    when o.whatsapp_error is not null then 'not sent again by itself: ' || o.whatsapp_error
    when o.recipient_phone is null then 'never sent: no phone'
    when o.scheduled_send_at > now()
      then 'sent on ' || to_char(o.scheduled_send_at at time zone 'America/Panama', 'YYYY-MM-DD')
    when o.status = 'paid' then 'sent when its card is issued'
    else 'sent within 10 minutes'
  end as what_happens
from public.gc_orders o
where o.delivery_whatsapp is true
  and o.whatsapp_sent_at is null
  and o.status in ('paid', 'fulfilled')
order by o.created_at;
