-- supabase/checks/gc_whatsapp_waiting.sql
-- READ ONLY. Paste into the Supabase SQL editor and run: it changes nothing.
-- Run it BEFORE turning on "Entrega por WhatsApp" in /admin/giftcards/shop.
--
-- If it answers "column o.whatsapp_failure_notified_at does not exist", the
-- migration supabase/migrations/20261207_gc_whatsapp_delivery.sql has not run
-- on this database. Run that file first, then this check again.
--
-- It lists every paid gift card order that asked for WhatsApp delivery and
-- has not been sent by WhatsApp. Once the switch is on, the site sends those
-- messages by itself (it looks every 10 minutes, up to 20 orders each time),
-- so this is the list of people who would get a message from the spa's number,
-- and of buyers who would get an email saying their WhatsApp did not arrive.
--
-- A good answer: no rows. The switch has been off since the shop opened, and
-- while it is off the checkout refuses WhatsApp delivery, so no order should
-- be waiting. A row here is an order to look at before turning the switch on.
--
--   what_happens   what the site does with the order once the switch is on:
--                  "sent within 10 minutes"       it is due now
--                  "sent on <day>"                the buyer chose that day (9:00 in Panama)
--                  "sent when its card is issued" paid, the card is still being made
--                  "not sent again by itself"     one try already failed; the reason follows.
--                                                 Staff can try again with "Reenviar"
--                  "will not be sent: the number is not complete"
--                                                 no message can go to that number
--                                                 (a landline, 6000-0000, too few digits)
--                  "never sent: no phone"         the order has no number
--                  "(the buyer gets one email saying so)" follows when the site
--                  will write to the buyer, once, with the card's link
--   buyer_told     the day the buyer was already sent that email (empty: not yet)

select
  o.order_number,
  (o.created_at at time zone 'America/Panama')::date as bought,
  o.status,
  o.item_name,
  o.recipient_name,
  o.recipient_phone,
  case
    when o.whatsapp_error is not null
      then 'not sent again by itself: ' || o.whatsapp_error
        || case when o.whatsapp_failure_notified_at is null then ' (the buyer gets one email saying so)' else '' end
    when o.recipient_phone is null then 'never sent: no phone'
    -- The sender's own rule (isSendableWhatsAppNumber in src/lib/portal/phones.ts).
    when n.number in ('50760000000', '60000000')
      or length(n.number) < 11
      or right(n.number, 7) ~ '^(\d)\1{6}$'
      then 'will not be sent: the number is not complete (the buyer gets one email saying so)'
    when o.scheduled_send_at > now()
      then 'sent on ' || to_char(o.scheduled_send_at at time zone 'America/Panama', 'YYYY-MM-DD')
    when o.status = 'paid' then 'sent when its card is issued'
    else 'sent within 10 minutes'
  end as what_happens,
  (o.whatsapp_failure_notified_at at time zone 'America/Panama')::date as buyer_told
from public.gc_orders o
-- The number as the sender writes it: digits only, and eight digits get 507.
cross join lateral (
  select regexp_replace(coalesce(o.recipient_phone, ''), '\D', '', 'g') as digits
) d
cross join lateral (
  select case when length(d.digits) = 8 and d.digits not like '507%' then '507' || d.digits else d.digits end as number
) n
where o.delivery_whatsapp is true
  and o.whatsapp_sent_at is null
  and o.status in ('paid', 'fulfilled')
order by o.created_at;
