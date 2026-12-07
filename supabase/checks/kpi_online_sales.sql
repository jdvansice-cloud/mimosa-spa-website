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
-- line.

with web as (
  select
    s.id,
    s.sale_date,
    s.location_id,
    coalesce(s.comp_paid, 0) as comp_paid,
    sum((p->>'amount')::numeric) as web_paid
  from public.mb_sales s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payments) = 'array' then s.payments else '[]'::jsonb end
  ) p
  where lower(btrim(p->>'type')) like '% web'
     or lower(p->>'type') like '%tilopay%'
  group by s.id, s.sale_date, s.location_id, s.comp_paid
)
select
  to_char(date_trunc('month', sale_date), 'YYYY-MM') as month,
  location_id as mindbody_location,
  count(*) as sales,
  round(sum(greatest(0, least(web_paid, comp_paid))), 2) as will_show_as_online,
  round(sum(greatest(0, web_paid - greatest(0, least(web_paid, comp_paid)))), 2) as stays_with_its_spa
from web
where web_paid > 0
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
