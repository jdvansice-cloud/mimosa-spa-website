-- supabase/migrations/20261209_home_strip.sql
-- The owner runs this by hand in the Supabase SQL editor. Safe to run twice.
--
-- Adds, for the homepage "Reserva directo" strip:
--   * treatment_settings.home_rank (1..6, null = not picked; one treatment per
--     rank) and treatment_settings.home_image_url (optional own photo).
--   * public.home_most_booked(p_since, p_limit): the treatments booked most
--     since a moment, which the strip uses until the owner has picked any.
--     Cancelled, late-cancelled and no-show appointments do not count.
--     p_since is Panama wall-clock time, as mb_appointments.start_datetime is.
--     Only the service role can run it.
--
-- The admin's Mindbody sync (the upsert in src/app/api/admin/treatments/route.ts)
-- lists its columns explicitly, so it leaves home_rank and home_image_url alone.

alter table public.treatment_settings
  add column if not exists home_rank smallint null check (home_rank between 1 and 6),
  add column if not exists home_image_url text null;

create unique index if not exists treatment_settings_home_rank_key
  on public.treatment_settings (home_rank)
  where home_rank is not null;

create or replace function public.home_most_booked(p_since timestamp, p_limit int)
returns table(session_type_id int, visits bigint)
language sql
stable
security invoker
as $$
  select a.session_type_id, count(*) as visits
  from public.mb_appointments a
  where a.start_datetime >= p_since
    and a.session_type_id is not null
    and a.status not in ('Cancelled', 'LateCancelled', 'NoShow')
  group by a.session_type_id
  order by visits desc, a.session_type_id
  limit p_limit
$$;

revoke execute on function public.home_most_booked(timestamp, int) from public, anon, authenticated;
grant execute on function public.home_most_booked(timestamp, int) to service_role;
