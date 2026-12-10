# Couples Booking in the Booking Panel — Design

- **Date:** 2026-12-09
- **Status:** APPROVED by the owner on 2026-12-09 ("Yes, approved"); plan: `docs/superpowers/plans/2026-12-09-couples-in-booking-panel.md`. Read once by a fresh reviewer against the code (its six points are folded in: §3, §5 items 6, 10 and 11, §6.6, §6.8, §7, §8.4, §8.6 to §8.8); nothing built
- **Replaces, for the booking part:** `2026-09-19-couples-booking-design.md` (written for the old booking widget; its decisions are carried over here, its screens and server sections are not)
- **Builds on:** the booking panel as live on 2026-12-09 (main `d04a46a8e`), spec `2026-12-09-booking-panel-and-bag-design.md`

## 1. Intent

Two people book side-by-side treatments on www.mimosaretreat.com in the booking panel, in one obvious path, and pay at the spa. The front desk sees two appointments at the same time, with two different therapists, both under the client who booked, each saying who the companion is. Today a couple can only book over WhatsApp (staff or Camila); the site's panel books one person only.

Why now: the booking panel went live on Dec 9 and replaced the widget the September couples design was written for. Couples are the one common booking the panel cannot take.

## 2. Goals, non-goals, anti-goals

**Goals**

- A "Para mí / Para dos" switch at the top of the panel's first step; "Para dos" leads to a couples screen (length first, then one treatment each).
- Only times when two different therapists are free, one able to do each treatment, are offered.
- One booking: both appointments are made together or neither is.
- The owner decides which treatments can be booked for two, in the admin.
- Everything a single booking does today keeps working unchanged.

**Non-goals (this build)**

- Booking a promotion for two (Madre e Hija and others stay on WhatsApp; see §13).
- The couples pages (`/parejas`, `/masaje-de-parejas-panama`) and their buttons (§13).
- Reserving the couples room, choosing therapists, add-ons for two, different lengths per person, paying online, more than two people, a Mindbody client for the companion, changes to Camila.

**Anti-goals (a failure even if it "works")**

- Half a couple booked: one appointment left in Mindbody when the other failed, with nobody told.
- A couples appointment booked through a path that does not know couples, so that one person gets both treatments in a row, or only one person is booked.
- A time offered for two that cannot be booked for two as a matter of course.
- The companion's name in the server log or in the browser's long-term storage.
- Any change in what a single booking shows, costs or books.

## 3. What exists today (checked 2026-12-09)

- **Panel:** steps 1 Tratamiento, 2 Spa, 3 Terapeuta, 4 Día y hora (`src/components/bookingPanel/`, state in `src/lib/bookingPanel/store.ts`, modes `book | promotion | reschedule`). It ends in "Agregar a la bolsa"; the bag holds **one** appointment (`BagSession` in `src/lib/bag/store.ts`: one spa, a list of services booked one after another, one therapist, one start). Checkout signs the client in and books with `POST /api/checkout/reserve` (pay at the spa), which calls `POST /api/mindbody/book` with the site's own credential.
- **Free times:** `GET /api/mindbody/availability` answers, per start time, the therapists free for the whole length asked (`availableStaffIds`). It is built from schedules and **does not know which therapist does which treatment**.
- **Who does what:** `GET /api/booking/therapists?locationId=&sessionTypeIds=` (`getQualifiedStaff`, cached one hour) lists the therapists able to do every treatment asked. The panel already loads it for step 3.
- **Booking route:** one chain of appointments, one therapist; when the client asked for nobody in particular and Mindbody refuses the therapist (time just taken, or "not configured for this service"), it retries with up to four other free therapists. It writes one `bookings` row and sends one WhatsApp confirmation (email when WhatsApp fails).
- **Couples already known to the system:** `bookings.is_couples`. It does **not** mean "a pair the site made": the sync cron sets it on its `MB-` rows (a client's whole day, any spa) when two appointments overlap or a service belongs to a Parejas program (`cron/sync-appointments/route.ts`), and the booking route sets it on a single chain with a Parejas-program service. The booking confirmation (WhatsApp and email) and the reminder **email** have a "💑 Cita en pareja" form; the WhatsApp reminder (`recordatorio_cita4`) does not. Camila books a couple as two chains, same start, different therapists, under one client, removing the first when the second fails. Mindbody accepts two appointments at the same time under one client.
- **Changing:** `rescheduleTarget` marks couples rows and cron rows as "several visits": the panel refuses them (WhatsApp), while `POST /api/mindbody/book` with `replaceAppointmentId` still replaces the one asked appointment alone.
- **Links in reminders:** the WhatsApp reminder template lives in WATI (not in the repo); its buttons carry the row's **first** appointment id. `GET /api/cita/confirmar?id=` confirms that one appointment and `GET /api/cita/cancelar?id=` removes that one appointment. The reminder email has "Confirmar asistencia" and "Cambiar mi cita", no cancel link.
- **Crons:** `sync-appointments` and `reminders` watch only a row's first appointment id: when it is gone from Mindbody the booking is marked cancelled and the client is told.
- **Admin:** `/admin/tratamientos` has per-treatment switches kept in `treatment_settings` (`is_visible`, `show_in_booking`, …) and one "save" that posts every treatment; the route upserts them all. There is no couples switch, no `couples_enabled` column.
- **Flags:** `FEATURES.parejas = false` (the two couples pages are off). `FEATURES.bookingPanel = true`.
- **Payment rules:** `paymentChoices` (`src/lib/bookingPanel/paymentChoices.ts`); a promotion is pay-at-spa only. Online payment for treatments is switched off today (`services_enabled` false), so every booking is paid at the spa.

## 4. Approaches

### 4.1 How a couple gets in (the owner's pick: A)

| | What it is | Trade-off |
|---|---|---|
| **A. Switch at the top** (chosen, Dec 9) | "Para mí / Para dos" above the list in step 1 | Seen by everyone without scrolling; a couples booking can never mix with promotions or extras because the screen is swapped whole |
| B. A row in the list | "Para dos" as one more group under Promociones | Quieter, but easy to miss and reads as a category rather than a way of booking |
| C. A separate couples booking page | Its own flow outside the panel | A second booking flow to keep up; dropped |

### 4.2 How times for two are worked out (my call: 1)

| | What it is | Trade-off |
|---|---|---|
| **1. Combine two answers the panel already loads** (chosen) | Free therapists per time (availability) crossed with who can do each treatment (therapists list), by one shared pure rule; the booking route applies the same rule again on its own fresh data | No change to the availability route; one rule in one file used by browser and server; one extra therapists request when the two treatments differ |
| 2. Teach the availability route `people=2` (the September design) | The route keeps only paired times | The route does not know qualifications today, so it would have to learn them; more server change for the same result |
| 3. Camila's rule (any two therapists free) | Offer a time when two people are free | Offers times that then fail at booking when one of the two cannot do the treatment; rejected |

## 5. Decisions

**The owner's** (September–October, confirmed carried over on Dec 9 unless noted)

| Decision | Choice |
|---|---|
| Order of work | Couples first; promotions for two later (Dec 9) |
| Entry | Switch at the top of step 1 (Dec 9) |
| Treatments | Regular treatments the owner ticks "Disponible en pareja" in the admin; no separate couples products |
| Choosing | Length first (60 or 90 min), then one treatment each, with "El mismo que yo" |
| Extras and therapists | No add-ons, no choosing therapists: "Dos terapeutas del equipo" |
| Rooms | Not reserved by the site; two free therapists is the check (accepted risk on full weekend days) |
| Account | One account, the booker's; the companion is a first name |
| Payment | At the spa |
| Price shown | The two per-person prices added, labelled "para dos" |
| Camila | Unchanged |

**Mine** (each can be reversed before the plan is written)

1. Couples mode has three steps (Tratamiento, Spa, Día y hora): the therapist step is not shown and the counter reads "Paso N de 3".
2. Times for two use approach 4.2 (1): stricter than Camila's rule.
3. One booking record and one confirmation number for the pair; one confirmation message, to the booker.
4. The companion's name is typed at checkout, not in the panel, and is never kept in the bag.
5. A couples appointment is always paid at the spa, also on a day when prepayment is required (as promotions are). This only matters once online payment for treatments is switched on.
6. The confirm and cancel links act on both appointments of a pair the site made, and only on those (every other row keeps today's "only the asked appointment").
7. Changing a couples booking stays on WhatsApp (already so).
8. The switch is hidden behind a new code flag, `FEATURES.couplesBooking = false`; the address `/reservar?couples=1` opens couples mode with the flag off, for testing on the live site.
9. The couples pages are a next, separate step (§13).
10. The client is not told "your appointment was cancelled" while one of the pair's two appointments is still in Mindbody (§8.8).
11. The booking route itself refuses to replace one appointment of a pair the site made, not only the panel (§8.4).

## 6. What the client sees

Spanish below; English mirrors it (`src/messages/es.json`, `en.json`). Layout follows the panel's existing styles; no emoji (a heart icon from the icon set the panel already uses).

### 6.1 Step 1, the switch

- Above the treatment list, under the heading: a two-part switch **"Para mí"** (default) / **"Para dos"** (EN "For me" / "For two").
- Shown only in `book` mode (not on a promotion, not when changing an appointment), and only when (a) `FEATURES.couplesBooking` is on or the panel was opened by `/reservar?couples=1`, and (b) at least one ticked treatment of 60 or 90 minutes exists. Otherwise the panel is exactly as today.
- Switching either way clears treatments, add-ons, therapist, day and time. One kindness: when exactly one treatment is chosen and it is ticked for couples and lasts 60 or 90 minutes, switching to "Para dos" keeps it as "Para ti" with its length.

### 6.2 Step 1, the couples screen

- Heading **"Para dos"**, subtitle **"¿Cuánto quieren que dure su sesión?"**
- Two tiles: **"60 min"**, **"90 min"**. A length with no ticked treatment is not shown; when only one length exists it is shown already chosen.
- After a length is chosen, two single-choice lists of the ticked treatments of that length, each row "name · $79":
  - **"Para ti"**
  - **"Para tu acompañante"**, whose first row is **"El mismo que yo"** (available once "Para ti" is chosen; it follows a later change of "Para ti").
- Changing the length clears both choices.
- Footer, in the step's existing format: left "60 min · para dos", right the two prices added, "+ ITBMS". "Siguiente" works once both are chosen.
- Promotions, categories, add-ons and the "add another treatment" list are not shown in couples mode.

### 6.3 Step 2, the spa

As today, with only the spas that offer **both** treatments (the existing "spas offering every chosen treatment" rule, with the companion's treatment counted).

### 6.4 Step 3 of 3, day and time

- Where the therapist line is today: **"Dos terapeutas del equipo"**.
- A time is offered only when the pairing rule (§8.1) finds at least one pair. Days with no such time behave as days with no times do today.
- The therapists lists are needed to work this out: while they load, the step waits; if they fail, the step shows its existing "could not load" state with retry. Times are never shown unfiltered.
- "Agregar a la bolsa" as today.

### 6.5 Bag

- The bag still holds one appointment. Its line reads **"Cita en pareja"**, both treatments, day and time, the length once (60 min, not 120), the spa, "Dos terapeutas del equipo", total for two. "Cambiar" reopens the panel in couples mode on the day and time step; "Quitar" as today.
- When the bag already holds an appointment and the new one or the old one is for two, the existing "you already have an appointment" dialog offers only keep or replace (never "add to that appointment").

### 6.6 Checkout

- The appointment summary shows the couples line as the bag does.
- One required field, with a visible label: **"Nombre de tu acompañante"** (placeholder "Ej. María"). Error under the field, shown on pressing the booking button, not while typing: **"Escribe el nombre de tu acompañante"**.
- Payment: only "Pagar en el spa". Once online payment for treatments is switched on, the line **"La cita en pareja se paga en el spa."** shows where promotions show their reason; today, with it off, no line shows for anyone, promotions included, and couples follow that.
- Gift cards in the same bag are paid after the booking, as today.
- Time taken meanwhile: the existing "Elige otra hora" path, with **"Ese horario ya no está disponible para dos. Elige otro horario."**

### 6.7 Confirmation

**"¡Cita en pareja confirmada!"**, "{booker} y {companion}", spa, day, time, one line per person with their treatment, the confirmation number. The Google Ads booking conversion is sent once, as for any booking.

### 6.8 Messages

- WhatsApp confirmation (existing template): the services text reads "💑 Cita en pareja con {companion}: {A} + {B}", length once, therapist "Por asignar". Email fallback as today, in its couples form.
- Reminder: one, to the booker: the standard WhatsApp reminder (it has no couples wording; accepted for this build) and, when it goes by email, the existing couples form.

### 6.9 Addresses

- `/reservar?couples=1` opens the panel in couples mode.
- `/reservar?couples=1&serviceId=<id>` also chooses that treatment for both and its length, if it is ticked and lasts 60 or 90 minutes; otherwise couples mode with nothing chosen.
- Order when several are present: `replace`, `promotionId`, `couples`, `serviceId`.

## 7. Data and state

Names here are proposals; the plan may rename them, but not the rules.

- **Admin flag:** `treatment_settings.couples_enabled boolean not null default false`. One migration file (`supabase/migrations/20261210_couples_enabled.sql`), run by the owner by hand. **The site must run correctly before it is run:** every read of the column that fails because the column is missing means "no treatment is ticked" (no switch, couples refused), never an error on a single booking.
- **Panel state:** a fourth mode, `couples`. The booker's treatment sits where a single booking's treatment sits (`treatments = [mine]`); the companion's is a separate field (`companion`), plus the chosen length. In couples mode add-ons, promotion and therapist stay empty. Reason: the same treatment for both is the common case, and the panel's lists and rules assume no treatment id appears twice.
- **Bag:** `BagSession` gains an optional `couples: { companionService }`; `services` holds the booker's treatment only. One helper gives "every service of this appointment" for prices and display; the length is the booker's treatment's minutes. Bags saved before this lack the field and read as single appointments.
- **A pair the site made** is recognised from its `bookings` row alone: an `MIM-` number, `is_couples` true, and a marker inside the row's `services` (each of the two entries says its seat, booker or companion). No new `bookings` column, so no second migration and nothing that can fail an insert. Rows made by the sync cron, by Camila or by the desk never carry the marker.
- **Rule that follows from that shape:** any server path that receives an appointment marked `couples` and does not book couples must refuse it (today: the paid-online order route), so that it can never be booked as a single appointment.
- **The companion's name:** held in checkout's memory while the page is open, sent with the reservation, and kept in the tab's `sessionStorage` booked record so the confirmation page can show it (gone when the tab closes). Never in the bag (`localStorage`). On the server it goes to the two Mindbody notes and the confirmation message only; it is not written to a `bookings` column and never to the log.
- **Analytics:** the existing funnel events carry `meta.mode: 'couples'` in couples mode. No new event names.

## 8. Server

### 8.1 The pairing rule (one pure function, shared by panel and booking route)

Input: the therapists free at a start time for the whole length, the therapists able to do treatment A, the therapists able to do treatment B. Output: the ordered pairs (a, b) with a free and able to do A, b free and able to do B, a ≠ b. A time is offered when there is at least one pair. A therapist able to do both may take either seat, never both. Proposed home: `src/lib/booking/couples.ts`.

### 8.2 Which treatments are for two

`GET /api/booking/couples-treatments` → `{ ids: number[] }`, the ticked treatment ids (404 with the panel off; empty when the column is missing). The panel crosses it with the catalogue it already has: main treatments (not add-ons) of exactly 60 or 90 minutes.

### 8.3 Reserving (`POST /api/checkout/reserve`)

Accepts an optional `couples: { companionName, companionService: { sessionTypeId, name } }`. With it, before anything is asked of Mindbody:

- exactly one service in `services`; no `promotion`; any `staffId` is ignored and the booking is not "requested";
- both treatment ids are ticked, both exist at that spa, and both last the same 60 or 90 minutes **by the server's own catalogue**, not the caller's numbers;
- the name: trimmed, inner spaces collapsed, 1–60 characters, letters of any language plus space, apostrophe, hyphen and period; otherwise 400 with "Escribe el nombre de tu acompañante";
- the payment rules give pay-at-spa for couples whatever the day (`paymentChoices` gains a couples input and reason, placed like the promotion rule).

Then it calls the booking route with the couples data.

### 8.4 Booking (`POST /api/mindbody/book`)

`couples` is honoured **only on the site's own internal call**; from a browser it is refused (400). With it:

1. Free therapists at that start for the length (the route's existing fresh lookup, asked with the length, not the sum), the two qualified lists, then the pairs of §8.1. No pair: 409 with the existing `timeUnavailable` shape.
2. Appointment A (the booker's treatment, therapist a), then appointment B (the companion's, therapist b), same start, both under the booker's Mindbody client, neither marked as a requested therapist.
3. If B fails, A is removed. On a retryable refusal (the route's existing list: time just taken, therapist not configured for the service) the next pair is tried, not reusing the therapist that was refused; at most three pairs in all. Any other failure: A is removed and the booking fails with the route's existing error.
4. If A cannot be removed, that is never silent: the failed-attempt row the route already writes carries the left-over appointment id, and a log line names the appointment id and the Mindbody client id (ids only).
5. Notes (the existing builder gains a couples part): A ends "Cita en pareja con {companion}"; B ends "Acompañante: {companion} · cita en pareja de {booker's first name}". A gift code goes on both.
6. One `bookings` row: `is_couples` true (set directly), both appointment ids, both services each with its therapist's name and its seat (the pair marker of §7), the length once, one `MIM-` number. One confirmation message (§6.8).
7. `replaceAppointmentId` together with `couples` is refused.

One change outside the couples path: a replacement (`replaceAppointmentId`) that names an appointment of a pair the site made is refused by this route with the answer the panel already shows for "several visits" (WhatsApp), so half a pair cannot be moved by a hand-made request. Nothing else in the single-booking path changes.

### 8.5 Paid orders

The paid-online order route refuses an appointment marked `couples` (400), and checkout never offers online payment for one.

### 8.6 Confirming and cancelling by link

Only for a pair the site made (§7), found by the appointment id in the link:

- `GET /api/cita/cancelar?id=`: both appointments are removed. The result page says "cancelada" only if both were; otherwise the existing error result.
- `GET /api/cita/confirmar?id=`: both appointments are confirmed, so the desk does not see the companion's left unconfirmed.

Every other row (the sync cron's, Camila's, the desk's, single bookings) keeps today's behaviour: only the asked appointment. If the lookup itself fails, the asked appointment is handled as today and an error line names the appointment id, so a link is never blocked by our own database.

### 8.7 Admin

- `/admin/tratamientos`: a per-treatment switch **"Disponible en pareja"** beside "Mostrar en reservas". It rides the page's one "save": the route reads the column with the others and writes it as posted.
- Before the migration is run: the page loads with every switch off. A save still saves everything else (the route writes without the column when the database says it is missing) and the page says plainly that "Disponible en pareja" needs the migration first. A save never fails whole because of this column.

### 8.8 Crons

For a pair the site made, and only for those rows:

- `sync-appointments` and `reminders` count the booking as cancelled only when **neither** appointment is in Mindbody any more, so the client is not told "cancelled" while one remains.
- The reminder's links carry the first appointment id that is still there.

Accepted limit: when the desk removes or moves only one of the two, the site notices nothing and the row stays as it was.

## 9. Errors and edge cases

| Case | Behaviour |
|---|---|
| Migration not run | No switch; `?couples=1` opens a normal panel; a couples reservation is refused; single bookings untouched |
| Nothing ticked, or nothing ticked of 60/90 min | Same as above |
| A ticked treatment is unticked while it sits in a bag | The reservation is refused with a plain message; the bag keeps the appointment so "Cambiar" can fix it |
| Only one therapist can do both treatments | No time offered (one person cannot take both seats) |
| Pair lost between choosing and booking | Rollback, up to three pairs, then "Ese horario ya no está disponible para dos" and "Elige otra hora" |
| Second appointment refused by Mindbody for any reason | First removed; never half a couple (§8.4) |
| Name missing or not a name | Inline error; nothing sent |
| Bag from before this build | Reads as a single appointment |
| Session expired at checkout | Existing sign-in again; the typed name stays in the field |
| Signed-in client already has an appointment then | As today for any booking (no new rule) |
| A confirm, cancel or "Cambiar mi cita" link on a couple booked by Camila or the desk | As today: the one appointment, or WhatsApp for a change |
| The desk removes one of the pair's two appointments | No message to the client; the row stays (§8.8) |
| A hand-made request to replace one appointment of a pair | Refused (§8.4) |
| Rooms-aware availability (env flag, off) | Not couples-aware; out of scope, noted so nobody switches it on expecting couples rooms to be checked |

## 10. Testing

**Unit (vitest):** the pairing rule (no one free; one therapist able to do both only; a distinct pair; same treatment both sides; order and "do not reuse the refused therapist"); panel state (switch clears, the one-treatment kindness, length change clears both, "El mismo que yo" follows, resume from the bag); the times filter (kept, dropped, lists loading, lists failed); totals for two and tax; bag line (length once); `?couples=1` parsing and precedence; payment choices for couples on a prepay day; reserve validation (each refusal in §8.3, the column missing); name rule; notes; the booking route's couples path with Mindbody stubbed (success, B fails then next pair, exhaustion, non-retryable failure, rollback failure recorded, browser call refused); paid-order refusal; recognising a pair row (and not an `MB-` row, a Parejas-program single chain or an older couples row); cancel-both and confirm-both (both done, one fails, lookup fails, a non-pair row acts on one only); the two crons on a pair row (one gone, both gone) and on other rows unchanged; a replacement naming one of a pair refused; the admin save with and without the column.

**In the browser, local preview (`TZ=UTC`, 375 px wide and desktop):** every couples screen, the bag, checkout up to the booking button, and the single path unchanged. **No real booking, payment, cancellation or WhatsApp send without the owner's word.**

**On the live site, by the owner or on his word:** one couples booking through `/reservar?couples=1`: two appointments, same start, two therapists, both under his client, the two notes, the WhatsApp wording; the confirm address confirms both; the cancel address removes both (opened directly if the live reminder carries no cancel button).

## 11. Rollout and rollback

1. Built on `feat/wati-ai-receptionist` (in a worktree), released dark on the owner's word: `FEATURES.couplesBooking = false`.
2. The owner runs the migration and ticks the treatments.
3. Live test through `/reservar?couples=1` (§10).
4. The flag is turned on by one commit, on his word.

Rollback: the flag off hides the switch; unticking every treatment shuts couples completely, with no release.

## 12. Constraints

- Migrations and SQL are run by the owner by hand; code tolerates the column absent.
- The server log names a client by Mindbody id only; the companion's name is never logged.
- Copy in both languages; no dollar figure or percentage is added to the hero.
- Next.js 16.3: read the matching page in `node_modules/next/dist/docs/` before writing framework code.
- Never `git add` `.next/`, `node_modules/`, `.claude/launch.json`, `.superpowers/`, `.env.local`; add by explicit path.
- Push and deploy only on the owner's word typed in the session that pushes.

## 13. Not in this build, next

- **Promotions for two** (Madre e Hija): the two-person booking of §8.4 is what it will stand on; the block is lifted only inside `isPromoBookableOnline`.
- **The couples pages:** turning on `/parejas` and `/masaje-de-parejas-panama` with "Reservar en línea" buttons that open the panel for two, ritual cards priced for two (September design §4.6 and §6.3). Waiting on the owner's prerequisites there: link the ritual cards, confirm the couples-room count in the copy, confirm the cancellation wording.
- Camila using the stricter pairing rule; paying online for two; add-ons for two.

## 14. Left to the builder

File and component split (the couples screen as its own component beside `StepTreatment.tsx`, which is already long), exact names, the order in which pairs are tried beyond the rules in §8.1 and §8.4, how long the ticked-ids answer is cached, and the exact arrangement inside the panel's existing styles.
