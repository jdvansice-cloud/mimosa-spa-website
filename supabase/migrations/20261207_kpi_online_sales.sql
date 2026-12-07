-- Online sales in the KPIs page (owner, 2026-12-07).
--
-- Money paid on the website ("Visa/MC Web", "Yappy Web", "AMEX Web", anything
-- Tilopay) is stored in mb_sales.comp_paid together with courtesies, so the
-- cash view (kpi_daily_sales_cash) has left it out since August: an online
-- gift card added $0 to the page. This view picks that money out, per day and
-- bucket, so the page can count it in "Todas" as a separate Online line and in
-- no spa's own total.
--
-- Nothing existing is changed: no table, no column, no other view. Until this
-- view exists the page behaves exactly as before. To undo:
--   drop view public.kpi_daily_sales_online;
--
-- Rules, the same as src/lib/kpis/payments.ts (change them together):
--   * a payment type is online when, lower-cased and with the blanks around it
--     removed, it contains "tilopay" or ends in " web";
--   * a payment type is a courtesy when it contains "cortes" or "invitado" and
--     is not online;
--   * a sale's online share =
--       least(online paid, comp_paid - courtesies paid) / (total paid - tips),
--     never above what the gift card share leaves, and none when nothing was
--     paid in all. Taking only what comp_paid holds beyond the courtesies is
--     what keeps money from counting twice: the cash view gave up exactly
--     comp_paid, so Online only takes from that. A sale stored before August
--     2026, when comp_paid held the courtesies alone, gives Online nothing:
--     its online money is already in its spa's total;
--   * payment details that are not a list, an entry that is not a payment and
--     an amount that is not a number count as nothing, without an error.
--
-- location_id is always -1: the stand-in for Online. Mindbody itself files
-- these sales under the shop's branch (San Francisco).

create or replace view public.kpi_daily_sales_online
with (security_invoker = true) as
with pay as (
  select
    s.id as sale_id,
    -- the type as the code reads it: lower case, no blanks (spaces, tabs, line
    -- breaks, no-break spaces) at either end
    regexp_replace(lower(coalesce(p->>'type', '')), '^[\s ]+|[\s ]+$', '', 'g') as type,
    case
      when p->>'amount' ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then (p->>'amount')::numeric
      else 0
    end as amount
  from public.mb_sales s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payments) = 'array' then s.payments else '[]'::jsonb end
  ) p
  where coalesce(s.comp_paid, 0) > 0
),
web as (
  select
    sale_id,
    coalesce(sum(amount) filter (where type like '% web' or type like '%tilopay%'), 0) as web_paid,
    coalesce(sum(amount) filter (
      where (type like '%cortes%' or type like '%invitado%')
        and not (type like '% web' or type like '%tilopay%')
    ), 0) as courtesy_paid
  from pay
  group by sale_id
),
sale_tips as (
  select sale_id, coalesce(sum(net_amount) filter (where bucket = 'tip' and not returned), 0) as tip
  from public.mb_sale_items
  group by sale_id
)
select
  s.sale_date,
  -1 as location_id,
  i.bucket,
  sum(
    i.net_amount * least(
      1,
      least(w.web_paid, s.comp_paid - w.courtesy_paid) / (s.total_paid - coalesce(t.tip, 0)),
      greatest(0, 1 - coalesce(s.gc_paid, 0) / (s.total_paid - coalesce(t.tip, 0)))
    )
  ) as net
from public.mb_sale_items i
join public.mb_sales s on s.id = i.sale_id
join web w on w.sale_id = s.id
left join sale_tips t on t.sale_id = s.id
where i.bucket <> 'tip' and not i.returned
  and least(w.web_paid, s.comp_paid - w.courtesy_paid) > 0
  and coalesce(s.total_paid, 0) > 0
  and s.total_paid - coalesce(t.tip, 0) > 0
group by s.sale_date, i.bucket;
