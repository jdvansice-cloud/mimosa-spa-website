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
--   * a payment type is online when, lower-cased and trimmed, it contains
--     "tilopay" or ends in " web";
--   * a sale's online share = least(online paid, comp_paid) / (total paid - tips),
--     never above what the gift card share leaves, and none when nothing was
--     paid. Capping at comp_paid is what keeps money from counting twice: the
--     cash view gave up exactly comp_paid, so Online only takes from that.
--
-- location_id is always -1: the stand-in for Online. Mindbody itself files
-- these sales under the shop's branch (San Francisco).

create or replace view public.kpi_daily_sales_online
with (security_invoker = true) as
with web as (
  select
    s.id as sale_id,
    sum((p->>'amount')::numeric) as web_paid
  from public.mb_sales s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payments) = 'array' then s.payments else '[]'::jsonb end
  ) p
  where coalesce(s.comp_paid, 0) > 0
    and (
      lower(btrim(p->>'type')) like '% web'
      or lower(p->>'type') like '%tilopay%'
    )
  group by s.id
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
      least(w.web_paid, s.comp_paid) / (s.total_paid - coalesce(t.tip, 0)),
      greatest(0, 1 - coalesce(s.gc_paid, 0) / (s.total_paid - coalesce(t.tip, 0)))
    )
  ) as net
from public.mb_sale_items i
join public.mb_sales s on s.id = i.sale_id
join web w on w.sale_id = s.id
left join sale_tips t on t.sale_id = s.id
where i.bucket <> 'tip' and not i.returned
  and w.web_paid > 0
  and coalesce(s.total_paid, 0) - coalesce(t.tip, 0) > 0
group by s.sale_date, i.bucket;
