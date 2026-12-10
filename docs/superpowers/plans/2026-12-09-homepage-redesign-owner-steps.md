# Homepage redesign: your steps

The redesign is built but hidden behind the `homeRedesign` switch, which is off.
While it is off, the homepage and the five-item bottom menu stay exactly as they are today.
These are the steps only you can do, in order.

## 1. Run the database change (once)

1. In the Supabase SQL editor, run `supabase/checks/home_strip.sql`. Before the change it should say
   `exists = false` for both new columns, and the other two grids should be empty.
2. Run `supabase/migrations/20261209_home_strip.sql`.
3. Run `supabase/checks/home_strip.sql` again. Both columns should now say `exists = true`. The function
   `home_most_booked` should be listed, and only `service_role` may run it (not anon, authenticated or PUBLIC).

Until this runs, the strip shows no treatments (only promotions), and `/admin/inicio` shows
"Falta correr la migración 20261209_home_strip.sql".

## 2. Pick the strip's treatments (works with the switch off)

Open `/admin/inicio` ("Inicio · Reserva directo" in the admin menu) and pick up to 6 treatments. Drag them
into order and, if you like, give each one its own photo. Until you pick, the strip shows the 6 treatments
booked most in the last 90 days, in that order.

## 3. Turn it on (on your word)

The switch is in the code (`FEATURES.homeRedesign`). Turning it on is a release, done when you say so.

- The next free times on the cards need the booking panel switch (`FEATURES.bookingPanel`) on as well.
  With only the redesign on, the strip shows the cards without times, and each card leads to the booking page.
- With both on, a card opens the booking panel with that treatment chosen. A time opens it on that day and
  time. "Reservar" in the sticky bar scrolls to the strip on the homepage and opens booking on every other page.
- The sticky bar replaces the bottom menu on phones. It adds "Regalar" while a gift season is running. It hides
  while the photo or the strip is on screen, while the panel or the bag is open, and on the booking, gift card and
  checkout pages. The bag stays in the header.

## 4. See whether it worked (four weeks after)

Compare bookings started on phones in the four weeks before the switch with the four weeks after.
This is read-only; replace the date with the day the switch went on:

```sql
SELECT CASE WHEN event_date < DATE '2027-01-05' THEN 'before' ELSE 'after' END AS period,
       count(*) AS booking_starts,
       count(DISTINCT session_id) AS visitors_who_started
FROM web_events
WHERE event = 'booking_start'
  AND device = 'mobile'
  AND event_date >= DATE '2027-01-05' - 28
  AND event_date <  DATE '2027-01-05' + 28
GROUP BY 1
ORDER BY 1 DESC;
```

The strip and the sticky bar also record their own taps (`home_strip_click`, `sticky_click`), so you can see
which cards and times people use.

## What it costs in Mindbody calls (measured Dec 9 2026, after the review fixes)

- A fresh lookup of the times for one spa = **15 Mindbody calls**, and it took about 3 seconds:
  - 1 staff list
  - 2 for the bookable services
  - 1 schedule (about 2 of the 3 seconds)
  - 11 "which therapists can do this treatment" checks, one per treatment on the cards, all sent at once
- A server that did a lookup in the last hour remembers the therapist checks, so its next lookups cost
  **4 calls**.
- The answer is shared by every visitor for each 5-minute window of the clock. Measured: a repeat request
  took 8 ms and made **no** calls. An empty strip makes no calls.
- At most one lookup per spa in each 5-minute window, and only when someone opens the homepage. The worst
  case is about 180 calls an hour per spa during busy hours (less once the therapist checks are remembered);
  a quiet hour costs nothing. If two visitors arrive in the very same seconds at the start of a window, each
  can start its own lookup.

## Good to know

- On a computer set to Panama time, the local test site showed times from earlier the same day as free.
  The live site runs on UTC and is not affected. The booking page shares this time check today, unchanged
  by the redesign.
