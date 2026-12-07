-- Read-only. Run in the Supabase SQL editor; it changes nothing.
--
-- Shows the money paid with online payment types ("Visa/MC Web", "Yappy Web",
-- "AMEX Web", anything Tilopay) by month and by the location Mindbody filed
-- the sale under (1 = Costa del Este, 2 = San Francisco).
--
--   will_show_as_online   the KPIs page will count it in "Todas" as Online
--                         once supabase/migrations/20261207_kpi_online_sales.sql
--                         has been run
--   stays_with_its_spa    stored before August 2026, when online payments were
--                         still counted as desk cash: already in that spa's
--                         total, and it stays there (never counted twice)
--
-- Both columns include ITBMS and tips; the page shows the figure without them.
-- Run this before the migration to know which past months will get an Online
-- line. The payment types and amounts are read the same way as in the
-- migration's view.

with pay as (
  select
    s.id,
    s.sale_date,
    s.location_id,
    coalesce(s.comp_paid, 0) as comp_paid,
    regexp_replace(lower(coalesce(p->>'type', '')), '^[\s ]+|[\s ]+$', '', 'g') as type,
    case
      when p->>'amount' ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then (p->>'amount')::numeric
      else 0
    end as amount
  from public.mb_sales s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payments) = 'array' then s.payments else '[]'::jsonb end
  ) p
),
web as (
  select
    id,
    sale_date,
    location_id,
    comp_paid,
    coalesce(sum(amount) filter (where type like '% web' or type like '%tilopay%'), 0) as web_paid,
    coalesce(sum(amount) filter (
      where (type like '%cortes%' or type like '%invitado%')
        and not (type like '% web' or type like '%tilopay%')
    ), 0) as courtesy_paid
  from pay
  group by id, sale_date, location_id, comp_paid
),
split as (
  select *, greatest(0, least(web_paid, comp_paid - courtesy_paid)) as online_paid
  from web
  where web_paid > 0
)
select
  to_char(date_trunc('month', sale_date), 'YYYY-MM') as month,
  location_id as mindbody_location,
  count(*) as sales,
  round(sum(online_paid), 2) as will_show_as_online,
  round(sum(web_paid - online_paid), 2) as stays_with_its_spa
from split
group by 1, 2
order by 1 desc, 2;

-- After the migration, to see what the page reads (net of ITBMS, no tips),
-- run this one on its own. It is kept as a comment because before the
-- migration the view does not exist and the whole run would fail.
--
--   select sale_date, bucket, round(net, 2) as net
--   from public.kpi_daily_sales_online
--   order by sale_date desc, bucket
--   limit 20;
