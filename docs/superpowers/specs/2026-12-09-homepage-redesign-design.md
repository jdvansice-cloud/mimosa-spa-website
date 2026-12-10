# Homepage redesign: book straight from the homepage, and a sticky button instead of the bottom menu

Date: 2026-12-09. Owner: Juan David. Status: design, awaiting approval. Nothing built.

## Why

The owner's request (in the booking panel talk): "change the homepage to be a mix of the hero we have right now and include direct options to schedule appointments showing treatments or promotions. … I'm looking to have a right balance of good estetics and generate conversions."

What he decided in this talk, in order:

- **Treatment cards show the next free time** ("B, show times"), over calm cards without times. The point is filling the quiet weekday slots without discounting (weekends are full; weekday slack and 17% retention are the weak spots in the FY27 growth plan).
- **He picks the treatments shown, in the admin** ("B, I'll pick them"), over an automatic most-booked list. The most-booked list fills in until he picks.
- **The bag must not be in the bottom menu** ("the bolsa button should not be part of the bottom menu"). Asked whether to keep a bottom menu at all, he chose **one sticky button instead of the five-item bottom menu** ("Sticky button"): "Reservar", plus "Regalar" in gift season. This is for every page, not just the homepage.
- **First screen on a phone: B, a shorter photo with the times right under it** ("B"), over A (full photo, times only after scrolling) and C (a booking card over the photo). Mockup: `.superpowers/brainstorm/68987-1796859169/content/first-screen-v2.html` (not committed).
- **The times come from one shared lookup per spa, kept for 5 minutes** ("1, shared lookup"), over each card asking Mindbody itself and over a timer filling a table.

Success: more bookings started from the homepage (and gift card sales in season) while the page still looks calm and premium.

## How it works today

- `src/app/[locale]/page.tsx` (dynamic per request, see `public-pages-are-dynamic`): hero, then `ReviewsStrip`, `FeaturedCategories` (Masajes, Faciales, Paquetes, Promociones), `GiftingCouplesSection` (Parejas y Ocasiones, Gift Cards), "Promociones del Mes" (`PromotionsPreview`, client fetch of `/api/promotions?active=true`, first 3), `FirstVisitBanner`, `LocationsSection`, `BookingCTA` ("Agendar Cita").
- **Hero:** `homeGiftHero()` (`src/lib/home/giftHero.ts`) picks the gift hero in a gift season (`GiftHero.tsx`: season line, "Regalar ahora", "Reservar mi cita", rating, then three gifting steps under the photo), otherwise `HeroSection.tsx` ("Tu refugio de paz y bienestar", "Reserva Ahora" via `HomeBookingButton`, "Ver Tratamientos", 90vh). Hero buttons send `hero_click` (`src/lib/home/heroClick.ts`). Owner rule from Dec 4: **no dollar figure and no percentage in the hero**; the banner subject sits right of centre.
- **Bottom menu:** `MobileBottomNav` (mounted in `src/app/[locale]/layout.tsx`, `lg:hidden`), five items: Inicio, Menú, Reservar (raised gold), Gift Cards (or Promociones), Bolsa (or Portal). Hidden on `/reservar` and the gift shop. `<main>` carries `pb-20 lg:pb-0` for it; `WhatsAppWidget` sits at `bottom-24` on phones to clear it. The header already shows the bag with its count and the ☰ menu.
- **Booking panel** (landed on feat at `69238e46c`, `FEATURES.bookingPanel` false in code and live): `useBookingPanel.getState().open(OpenOptions)` (`src/lib/bookingPanel/store.ts`), four steps (treatment, spa, therapist, date and time), `resume` opens at step 4 with a date and time already set, `entry` says where it was opened from. Menu buttons use `panelTreatmentOf()`; promotions use `promotionForPanel()` / `loadPromotionForPanel()` (`src/lib/bookingPanel/entryOptions.ts`; WhatsApp-only promotions are refused by `isPromoBookableOnline`). The last spa picked is kept in `localStorage` `mimosa-panel-spa` (`src/lib/bookingPanel/spas.ts`). With the panel off, buttons go to `/reservar?serviceId=` / `?promotionId=`.
- **Free times:** `GET /api/mindbody/availability?locationId&serviceIds&startDate&endDate&duration` (682 lines): reads the spa's staff (`getStaff`), their schedule (`getScheduleItems`), and who can do the treatment (`getBookableItems`, fallback `getStaffAppointmentAvailability`), then returns 15-minute slots where one therapist is free for the whole length. 3–4 metered Mindbody calls per lookup; nothing is cached. The panel (`usePanelData.ts`), the old widget and Camila all use it.
- **Treatments** live in `treatment_settings` (synced from Mindbody by the admin; tax-stripped price, duration, category, `is_visible`, `is_top_pick`, `sort_order`), read through `getVisibleTreatments()` (`src/lib/treatments.ts`, `unstable_cache`, tag `treatments`). Treatments have **no photo of their own**; menu pages use category banners. Admin: `/admin/tratamientos` (drag order, top picks).
- **Promotions:** table `promotions` (`image_url`, `price`, `duration_minutes`, `mindbody_service_ids`, `valid_until`, `sort_order`), admin `/admin/promociones`.
- **Who the client is:** the portal session (`sessionClientId()` server-side, `usePortalStore` client-side). Last visit: `public.mb_appointments` (`client_id`, `location_id`, `staff_id`, `staff_name`, `session_type_id`, `status`, `start_datetime`), already used by `lastTherapistFor()` and `/api/booking/last-therapist`.
- **Measuring:** `track()` → `POST /api/track` → `web_events` (`event`, `device` mobile/desktop, `location_id`, `meta`); only names in `ALLOWED_EVENTS` (`src/lib/track-events.ts`) are kept. `booking_start` is the funnel's first step.

## Goals

- On a phone, the first screen shows the photo and at least the first treatment with its next free time.
- Booking any shown treatment or promotion takes one tap into the booking panel; tapping a time opens the panel on that day and time.
- The owner chooses up to 6 treatments and their order; nobody has to maintain anything for the page to work.
- The times cost a bounded number of Mindbody calls whatever the traffic.
- One sticky button replaces the bottom menu on every public page on phones.
- Taps on the new parts are recorded so the owner can see which picks bring bookings.

## Non-goals

- No change to the booking panel's steps, checkout, or payment rules (only a new way to open it).
- No redesign of the menu, promotion, gift shop or other pages, beyond losing the bottom menu.
- No new admin KPI tile for homepage clicks (the events are recorded; a tile can come later).
- No A/B testing tool.
- Rooms-aware availability stays as it is (`ROOMS_AWARE_AVAILABILITY`).

## Anti-goals (a failure even if it works)

- The page appears later because of the times. The photo and cards render first; times arrive after.
- Clutter: more than 6 treatment cards, banners stacked on banners, a percentage or dollar figure in the hero.
- A time on a card that the panel then refuses without saying why.
- Mindbody calls that grow with the number of visitors.
- Booking offered twice on the same screen (the sticky button over the strip).

## Approaches considered

**Where the times come from** (the build choice):

1. **One shared lookup per spa, kept 5 minutes — chosen.** One request works out the next time for every card at once with the panel's own slot rule, reading the spa's staff and schedule once for all cards; the result is kept 5 minutes for every visitor, and the phone asks once after the page appears. At most about 8 Mindbody calls per spa per 5 minutes, none when nobody visits. Times match the panel because the rule is the same.
2. Each card asks the existing availability lookup. Least new code, but about 20 Mindbody calls per visit without a shared keep, and six requests from every phone.
3. A timer fills a table every 5 minutes; the page shows times at once. No loading moment, but it spends calls all day (night included) and adds a scheduled job to watch.

**Decisions on what is built** (each picked by the owner): times on cards (B) over calm cards (A); owner-picked treatments (B) over automatic most-booked (A); sticky button over a slimmer four-item bottom menu; first screen B over A and C.

## The design

### 1. Homepage order

1. **Hero, shorter** (about 300 px of a 812 px phone screen below the header; about half the screen on computers). The photo keeps its subject in view (right of centre).
   - **Rest of the year:** "Mimosa Spa Retreat" line, "Tu refugio de paz y bienestar", the rating ("★★★★★ 4.8 · 152 reseñas en Google", from `RatingBadge`), and a quiet text link "Ver todos los tratamientos" (→ `/menu`). No buttons: the strip right below is where people book.
   - **Gift season** (same `homeGiftHero()` rule as today): the gift photo, season line, title, one gold "Regalar ahora", and the rating. "Reservar mi cita" leaves the hero (the strip is right below). The three gifting steps move down into the Gift Cards part of `GiftingCouplesSection`.
   - Still no dollar figure and no percentage in the hero. Hero clicks keep sending `hero_click`.
2. **"Reserva directo" strip** (section 2 below).
3. **Reviews** (`ReviewsStrip`), right after the strip, as the proof next to the booking.
4. Categories, Parejas y Gift Cards, first-visit offer, locations, "Agendar Cita", as today.
5. **"Promociones del Mes" is removed**: promotions live in the strip's second tab.

### 2. The "Reserva directo" strip

```
Reserva directo                         Costa del Este ▾
Reservar de nuevo · Mimosa Relax con Ana            ›     (signed-in clients only)
Tratamientos | Promociones
[foto] Mimosa Relax · 90 min · $109            Hoy 3:00 pm ›
[foto] Facial Profundo con Aparatología · 60 min · $79   Mañana 10:00 am ›
[foto] Escape al Cielo · 120 min · $149        Jue 11 · 9:00 am ›
…up to 6
Ver todo el menú →
```

- **Spa chip** "Costa del Este ▾" switches between the two spas. It reads and writes the panel's remembered spa (`mimosa-panel-spa`), so the panel opens on the same spa; first-time visitors get Costa del Este.
- **Tratamientos tab:** the owner's picks in his order (section 4). A treatment the chosen spa does not offer is left out for that spa (same "offered here" source the panel uses).
- **Card:** photo (the one uploaded for it, else its category photo: Masajes, Faciales, Paquetes), name, "{duration} min · ${price}" exactly as the menu shows it, and the **time chip**.
- **Time chip text:** "Hoy 3:00 pm", "Mañana 10:00 am", or "Jue 11 · 9:00 am" (Spanish and English), the earliest slot with any therapist in the next 7 days, Panama time, later than now by the panel's own minimum notice. No slot in 7 days: "Ver horarios". Lookup failed or still loading: no chip (a quiet placeholder while loading), the card still books.
- **Tapping the card** opens the panel on that treatment with the chip's spa already chosen (`entry: 'home'`).
- **Tapping the time** opens the panel at step 4 with treatment, spa, that day and time chosen and "Sin preferencia" (`resume`-style, `entry: 'home'`). The client can go back to pick a therapist. If the time was taken meanwhile, step 4 shows that day's times with one line saying that time was just taken.
- **"Ver horarios"** opens the panel at step 4 on that treatment and spa with no day chosen.
- **Promociones tab:** every active promotion, in the promotions admin order, shown only when there is at least one. Card: the promotion's photo (else the Promociones category photo), title, "{duration} min · ${price}", and a time chip worked out with all its treatments together (their total length), not later than its `valid_until`. Card and time open the panel in promotion mode (`promotionForPanel`). A WhatsApp-only promotion (`isPromoBookableOnline` false) shows "Reservar por WhatsApp" and no time.
- **"Reservar de nuevo"** shows for a signed-in client with a past visit at the chosen spa whose treatment is still visible on the menu: "Reservar de nuevo · {treatment} con {therapist}". It opens the panel on that treatment and spa with that therapist chosen, at the date step. **No time on this line**, so the Mindbody lookups stay shared (one per spa, not one per client). The therapist must still work at that spa and do that treatment (the panel's existing "last time's therapist" checks); otherwise the line names only the treatment.
- **Under the cards:** "Ver todo el menú →" only. No line about how to pay: the payment rules differ by day, by tab and by setting (promotions are always paid at the spa, peak days may require online payment, pay at the spa can be switched off; `src/lib/bookingPanel/paymentChoices.ts`), so one line next to the buttons would promise something checkout may refuse. Checkout explains the choice.
- **Computers:** the same strip in the page container, cards in a grid (2–3 across), chip and tabs on one row above.

### 3. The shared next-time lookup

- **Route:** `GET /api/home/next-times?locationId=` → `{ at, treatments: { [serviceId]: { date, time } | null }, promotions: { [promotionId]: { date, time } | null } }`.
- **What it looks up is decided by the server**, never by the request: the current picks (or the fallback list) and the active, online-bookable promotions. A visitor cannot ask for other treatments or make the cache miss on purpose. `locationId` must be one of the two spas.
- **Same slot rule as `/api/mindbody/availability`:** its slot computation becomes a shared function that both routes call, so the homepage and the panel cannot disagree. The new route reads the spa's staff and schedule **once** for all cards and asks who can do each treatment.
- **Kept 5 minutes per spa for everyone** (Next data cache or equivalent, tag `home-next-times`). A Mindbody failure throws inside the cached reader so no empty answer is kept (the pattern of `readAllVisibleTreatments`). Changing the picks or promotions in the admin clears it.
- **Budget:** at most about 8 Mindbody calls per spa per refresh; the builder measures the real number and reports it.
- **Only while the booking panel is on.** With `FEATURES.bookingPanel` off the strip shows no times and no "Reservar de nuevo", and cards link to `/reservar?serviceId=` / `?promotionId=` as menu buttons do today, because only the panel can take a chosen time.
- Standard rate limit per visitor; logs name no client (the route has none).

### 4. The owner's picks (admin)

- **New admin page "Inicio · Reserva directo"** (`/admin/inicio`): a search over visible treatments to add one, up to 6, drag to order, remove; for each pick, an optional photo upload (same storage and upload path as `/admin/imagenes`) with a preview of the card.
- **Storage:** two columns on `treatment_settings`: `home_rank smallint null` (1–6; null = not on the homepage) and `home_image_url text null`. Migration file in `supabase/migrations/`, **run by the owner by hand**. The Mindbody sync of `treatment_settings` must leave both columns alone.
- **Until he picks:** the 6 most-booked visible treatments of the last 90 days (count of `mb_appointments` by `session_type_id`, both spas, cancelled and no-shows left out), cached for an hour. A pick that stops being visible drops off the homepage.

### 5. Sticky button instead of the bottom menu

- `MobileBottomNav` is removed from the layout. Phones only (`lg:hidden`); computers keep the header's "Reservar".
- **Bar:** a slim bar at the bottom, safe-area aware: gold "Reservar" full width; in gift season (same rule as the gift hero), gold "Reservar" plus a quiet "Regalar" (→ the gift shop).
- **When it shows:** on every public page, except `/reservar`, the gift shop and checkout, and never while the booking panel or the bag is open. On the homepage it appears only once the hero has scrolled away and hides while the strip is on screen, so booking is never offered twice in one view.
- **"Reservar"** on the homepage scrolls back to the strip; elsewhere it does what the header's "Reservar" does (`HomeBookingButton`).
- The bag stays in the header only (with its count; the bag already opens by itself after "Agregar a la bolsa"). Inicio is the logo; Menú, Promociones, Gift Cards, Parejas and Mi cuenta are in ☰.
- `<main>`'s bottom padding and the WhatsApp bubble's position follow the bar (the bubble sits above it when it shows).

### 6. Measuring

- New allowed events: `home_strip_click` (meta: `kind` card | time | again | whatsapp | see_times, `tab`, `id`, `position`, `location_id`) and `sticky_click` (meta: `button` book | gift, `path`).
- The panel opened from the homepage reports `entry: 'home'`, so `booking_start` and later steps can be split by where they began.
- The owner's before/after check: phone `booking_start` for four weeks before and four weeks after the switch is turned on (`web_events.device = 'mobile'`). If phone booking starts drop, bringing a bottom menu back is a small change.

### 7. Rollout

- Everything behind a new switch `FEATURES.homeRedesign` (false), so it can land on feat and be released dark like the other work. Off = today's homepage and bottom menu.
- Order: owner runs the migration → picks his treatments in `/admin/inicio` (works with the switch off) → turns the switch on with a deploy on his word. The times appear when the booking panel is turned on.

## Constraints

- Next.js 16.3 App Router (params are Promises), React 19, next-intl (es and en copy for every new string), Tailwind with the brand tokens (gold `#FCCF08`, cream `#FDFAF5`, beige `#F5EFE7`, dark `#333`, Cormorant Garamond display, Lato body).
- Dev talks to the production database and Mindbody: the next-time lookup is read-only; nothing in this work books, pays or sends.
- Migrations are run by the owner by hand.
- Server logs name a client by Mindbody id only.
- Hero: no dollar figure, no percentage. Cards show menu prices (they are below the hero).
- Release only on the owner's word, typed in the session that pushes.

## Left to the builder

- Exact sizes, spacing and the desktop grid, within the mockup's look.
- The cache mechanism for the 5-minute keep and how the slot computation is pulled out of the availability route.
- How the strip knows it is on screen (for the sticky bar) and the placeholder while times load.
- The admin page's layout and the photo upload reuse.
- How the "offered at this spa" list is read for the strip, as long as it is the panel's source.

## My calls the owner has not confirmed one by one

1. The spa chip shares the panel's remembered spa; Costa del Este for first-time visitors.
2. Times look 7 days ahead; "Ver horarios" when nothing is free.
3. A time tap opens the panel at the last step with "Sin preferencia".
4. Times and "Reservar de nuevo" appear only while the booking panel is on.
5. Treatments a spa doesn't offer are left out when that spa is chosen.
6. "Reservar de nuevo" has no time on it (the mockup in the talk showed one), to keep the lookups shared.
7. Promotions tab: all active promotions, admin order, times with all their treatments together and within their end date; WhatsApp-only ones keep their WhatsApp button.
8. Card photos: the category photo unless one is uploaded in the new admin page.
9. Gift season hero: only "Regalar ahora"; "Reservar mi cita" leaves the hero; the three gifting steps move down to the Gift Cards section.
10. "Promociones del Mes" is removed.
11. The sticky bar's rules (pages, homepage behaviour, "Reservar" scrolling back to the strip).
12. Everything behind a new switch, off until he says.
13. Reviews move right under the strip.
14. No line about payment under the cards (one line cannot be true for every day, tab and setting; checkout explains it).
