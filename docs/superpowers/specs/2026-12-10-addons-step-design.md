# Add-ons step (complementos) for single and couples bookings — design

Date: 2026-12-10. Owner request, his words: "we are missing complementos for couples and they should be in a separate step for couples and singles. We want to push the addons. Complementos for couples do not need to stick to the 60-90 min rule since they come after that rule has been met. the addons should be items that coincide in time, sames as treatments."

Builds on: the booking panel (`docs/superpowers/specs/2026-12-09-booking-panel-design.md`, live since Dec 9) and couples booking (`docs/superpowers/specs/2026-12-09-couples-in-booking-panel-design.md`, released Dec 10, `FEATURES.couplesBooking` off, `/reservar?couples=1` live; the owner's live couples booking MIM-MXI4APRA worked).

## 1. Intent

Sell more add-ons, and let couples have them. Add-ons get a step of their own in the booking panel, for one person and for two, shown so the ones that suit the chosen treatment come first. For two, the extra time is chosen first and each person picks one add-on of that length, so both finish together, the same way the treatments already line up.

## 2. Goals, non-goals, anti-goals

**Goals**
- More bookings carry an add-on (attach rate measured before and after, §10).
- A couple can add extra time; both people start and finish together, each with one add-on of the chosen length.
- Add-ons that suit the chosen treatment are shown first, with the selling description already written in Mindbody.
- A cancelled site booking leaves no add-on appointment behind.

**Non-goals**
- The owner picking suggested add-ons per treatment in the admin (he chose the automatic rule).
- Photos, discounts or bundles for add-ons; changing add-on prices.
- More than one add-on per person in a couples booking; add-ons of different lengths for the two people.
- Add-ons for promotions for two (promotions for two stay on WhatsApp).
- Asking for add-ons after the time is chosen.
- Reserving rooms or chairs (unchanged: two qualified free therapists is the check for two).

**Anti-goals** (failure even if it works)
- The extra step costs single bookings. It ships behind a switch (§12) and is measured (§10).
- An add-on that does not suit the treatment is pushed first (a hydrating mask after a massage).
- The two people of a couple finish at different times.
- The companion's name reaches a log, a `bookings` column, the bag (localStorage) or analytics (unchanged couples rule).
- A single booking without add-ons shows, costs, sends or books anything different from today.

## 3. What exists today (checked 2026-12-10)

- **Add-on menu:** 11 add-ons in Mindbody, category "Adicionales", the same at both spas, each with a selling description in its Mindbody `Description` (HTML). Lengths and prices: 10 min (Exfoliación de pies, Extra Craneo Facial 10, Extra Masaje 10, Extra Masaje de Pies 10, Extra Mascarilla Hidratante, Extra Piedras Calientes 10) $15; 15 min (Extra Craneo Facial 15, Extra Piedras Calientes 15) $20; 20 min (Extra Craneo Facial 20, Masaje Piernas Cansadas 20) $29; 25 min (Extra Piedras Calientes 25) $25. Read with `GET /api/mindbody/services?locationId=&type=addons`.
- **Treatment categories (Mindbody `Category`):** Faciales (12), Masajes (25), Rituales Mimosa (6).
- **Panel today:** step 1 Tratamiento lists add-ons under the chosen treatment as "Complementa tu cita · opcional" (`StepTreatment.tsx`, several may be picked, `toggleAddon` in `src/lib/bookingPanel/store.ts`); then 2 Spa, 3 Terapeuta, 4 Día y hora. Couples mode skips 3 and has no add-ons. The bag holds one appointment (`BagSession`, `src/lib/bag/store.ts`); a couples appointment carries `couples: { companionService }`.
- **How add-ons book (single):** `/api/mindbody/book` adds one Mindbody appointment per service, back to back, same therapist (treatment at the start, each add-on at the end of the previous one), all-or-nothing with rollback (`addMultipleAppointments`). The row's `mindbody_appointment_ids` lists them in order; links and crons key on the first id (the treatment).
- **Couples booking:** `bookCouple` (`src/lib/booking/bookCouple.ts`) adds one appointment per person (pairs of therapists, up to three tries, rollback). `sitePairIds` (`src/lib/booking/couples.ts`) recognises a site pair only with exactly two ids and two seat-marked services. The reserve route refuses a couples request whose `services` is not exactly the booker's treatment.
- **Cancel link today:** `/api/cita/cancelar` removes the asked appointment (and the other of a site pair). For a single booking with an add-on it removes only the treatment; whether the add-on appointment stays in Mindbody could not be told from our copy of the appointments (removed appointments leave it). 183 cancelled site bookings had two or more appointments.
- **What the panel already has:** the treatment and add-on lists served to the panel carry Mindbody's category (`ServiceRow.category`, `src/lib/bookingPanel/services.ts`), but the chosen treatment (`PanelTreatment`, `src/lib/bookingPanel/types.ts`) does not keep it. Prices are tax-exclusive for add-ons as for treatments (same type). The panel's own state is not saved between visits; only the bag is (localStorage).
- **Therapists for add-ons:** an add-on is a Mindbody session type a therapist must be qualified for. `/api/booking/therapists` takes a list of ids and returns who can do all of them; the single path already sends treatment + add-on ids (`staffQueryIds`). Couples today asks one list per person (`couplesAble`, `src/lib/bookingPanel/couplesStep.ts`).
- **Length guards:** `isCouplesLength` (60/90) is checked on the treatment length in the reserve route and on `duration` in the book route's couples check (`src/app/api/mindbody/book/route.ts` ~line 99). `bookings.total_duration` is written by the book route and the sync cron and read by nothing.
- **Gap seen in the owner's live couples booking:** the row has no therapist names (`therapist_name`, `services[].therapistName` empty): Mindbody's add answer carried no staff names.

## 4. Approaches

### 4.1 How two people's add-ons line up (the owner's pick: A)

| Option | What it means | Verdict |
|---|---|---|
| **A. Extra time first** (chosen) | Tiles "Sin complemento / +10 / +15 / +20 / +25 min", then each person picks one add-on of that length ("El mismo que yo" for the companion) | Always finish together; simple on a phone; mirrors the 60/90 tiles |
| B. Free picks that must match | Each picks any add-ons; continue only when both add up to the same minutes | More choice, fiddly |
| C. One add-on for both | One pick, both receive it | Simplest, least choice |

### 4.2 Which add-ons come first (the owner's pick: A)

| Option | What it means | Verdict |
|---|---|---|
| **A. Matching first** (chosen) | The add-ons that suit the chosen treatment's category first, the rest under "Ver más complementos" | No admin work |
| B. Owner picks per treatment | A list per treatment in `/admin/tratamientos` | More control, more work |
| C. Same list for all | Only moved into its own step | No push |

### 4.3 How it is built (one sensible way)

Book add-ons as single bookings already do: each person's add-on follows their treatment with the same therapist, as appointments back to back, and the times offered are checked for the total length. Rejected: add-ons as separate appointments with their own therapist (the desk would see four unrelated appointments for a couple; the therapist could change halfway); add-ons after the time is chosen (a longer session may no longer fit the chosen time).

## 5. Decisions

From the owner:
1. Add-ons are their own step, for single and couples bookings.
2. For two: extra time first, then one add-on each of that length (4.1 A). The 60/90 rule applies to treatments only; a couples session can last 70, 75, 80, 85, 100, 105, 110 or 115 minutes.
3. Matching add-ons first (4.2 A).

Mine (reversible):
4. The step comes right after the treatment step: 1 Tratamiento, 2 Complementos, 3 Spa, 4 Terapeuta, 5 Día y hora. Couples: 1 Tratamiento, 2 Complementos, 3 Spa, 4 Día y hora ("Paso N de 4"). Single: "Paso N de 5".
5. The step never blocks: with nothing picked the main button reads "Continuar sin complementos"; with something picked, "Siguiente". For two, "Sin complemento" is the tile selected on arrival.
6. Single bookings may still pick several add-ons (as today); couples one each.
7. A length tile is shown only when the spa's add-on menu has at least one add-on of that length (today +10, +15, +20, +25).
8. The matching rule (§6.3) reads the add-on's name. An add-on whose name fits no group goes under "Ver más complementos" until the rule learns it.
9. Promotions (single) get the same step for their extras. Moving an existing appointment (reschedule mode) skips the step and keeps the booking's add-ons.
10. The new single step ships behind `FEATURES.addonsStep` (off at release; while off, step 1 keeps today's add-on list). Couples mode always uses the new step (couples is hidden behind its own switch and the test address), so the owner can test add-ons for two live through `/reservar?couples=1` before the single step is switched on.
11. The cancel and confirm links act on every appointment of a site booking, single or couples (treatment and add-ons).
12. A couples row records both therapists' names, taken from the qualified-therapist list by id when Mindbody's answer leaves them out.
13. The parked couples gap is fixed in this build: a couples bag whose treatment length no longer matches the catalogue (60 to 90 or back) sends the client back to the couples screen instead of offering times again.

## 6. What the client sees

### 6.1 Step 2, single booking (`FEATURES.addonsStep` on)

```
Paso 2 de 5 · Complementos
Complementa tu cita
Opcional · suma minutos a tu tratamiento
RECOMENDADOS PARA TU TRATAMIENTO
  Extra Piedras Calientes · 15 min · +$20      (+)
  Prolonga el calor de las piedras volcánicas…
  Extra Masaje de Pies · 10 min · +$15         (+)
  Alivio rápido para piernas fatigadas…
  …
Ver más complementos (2)                         ⌄
──────────────────────────────────────────────
75 min                               $99 + ITBMS
[ Continuar sin complementos ]  →  [ Siguiente ]
```

- Each row: name, minutes, "+$price" (whole dollars, as today), and the first sentence of its Mindbody description (plain text, at most two lines). Tapping the row adds or removes it, as today.
- The footer total (minutes and price) follows the picks, as today.
- With `FEATURES.addonsStep` off: no step 2; step 1 keeps today's list; the counters stay "Paso N de 4".

### 6.2 Step 2, for two

```
Paso 2 de 4 · Complementos
Complementos para dos
¿Quieren sumar tiempo?
[Sin complemento] [+10 min] [+15 min] [+20 min] [+25 min]
PARA TI                     (shown once a length is chosen)
  Extra Piedras Calientes · 15 min · +$20       ○
  Extra Craneo Facial · 15 min · +$20           ○
PARA TU ACOMPAÑANTE
  El mismo que yo · Extra Piedras Calientes     ●
  Extra Piedras Calientes · 15 min · +$20       ○
  Extra Craneo Facial · 15 min · +$20           ○
──────────────────────────────────────────────
75 min · para dos                   $198 + ITBMS
[ Siguiente ]
```

- Arrives with "Sin complemento" selected; "Siguiente" goes straight on.
- A length chosen: each list shows that length's add-ons, matching ones first for that person's own treatment (§6.3), the rest under "Ver más complementos". "Siguiente" waits until both people have one. "El mismo que yo" follows the booker's pick while chosen (same as the treatments).
- Changing the length clears both picks. Changing a treatment in step 1 clears the extra time and both picks.
- Footer: total length (treatment + extra) "· para dos", total price for two (both treatments + both add-ons).

### 6.3 Which add-ons suit which treatment

| Treatment category | First | Under "Ver más complementos" |
|---|---|---|
| Faciales | names containing "Craneo Facial" or "Mascarilla" | all others |
| Masajes | names containing "Piedras", "Masaje", "Pies", "Piernas", "Exfoliaci", "Craneo Facial" | names containing "Mascarilla" |
| Rituales Mimosa | all | none |
| any other / unknown | all | none |

Matching ignores case and accents. Within a group, order is the menu's. A treatment not in the menu (category unknown) shows all add-ons first.

The category is the chosen treatment's own, from the spa's treatment list (kept with the treatment when it is chosen; my call). A promotion uses the category its treatments share; treatments of different categories, or none known, show all add-ons first (my call). For two, each person's list follows their own treatment.

### 6.4 Later steps

- Spa (step 3): as today; an add-on not offered at the chosen spa is dropped with today's notice. For two, dropping an add-on clears the extra time and both picks (they must match).
- Terapeuta (single, step 4): as today, therapists able to do the treatment and every add-on.
- Día y hora: single as today (total length). For two: times when two different therapists are free for the total length, one able to do the booker's treatment and add-on, the other the companion's (the couples pairing rule, §8.1 of the couples spec). Times are asked for the total length; each person's therapist list is asked with that person's ids, [treatment, add-on], so only therapists qualified for both are paired. The recap line names both chains: "Mimosa Relax 60 + Extra Piedras 15 · Mimosa Relax 60 + Extra Craneo Facial 15 · 75 min · para dos · Dos terapeutas del equipo · Costa del Este".

### 6.5 Bag, checkout, confirmation

- Bag: single as today. "Cita en pareja": two lines, one per person ("Mimosa Relax - 60 min + Extra Piedras Calientes (15 min)"), the length once (75 min), total for two.
- Checkout and confirmation: as today; couples counts include the add-ons. Couples are always paid at the spa.
- WhatsApp confirmation for two: "💑 Cita en pareja con {companion}: {A} + {addon A} / {B} + {addon B}", length once, therapist "Por asignar".

## 7. Data and state

- **Panel store:** couples mode gains `couplesExtra` (0 | add-on length in minutes), `mineAddon` (one add-on or none) and `companionAddon` (one or none, with "El mismo que yo" as today's `companionSame`). Single mode keeps `addons` (a list). A new step index for Complementos; every place that names a step number (next/back, resume, reschedule floor, bag "Cambiar", checkout "Elige otra hora", the step counter, analytics step events) moves with it.
- **Bag:** `BagSession.services` keeps the booker's treatment followed by the booker's add-ons (single and couples). `BagSession.couples` gains `companionAddon?` beside `companionService`. A bag saved before this build reads as today (no add-ons for two).
- **Chosen treatment:** keeps its category (§6.3). Add-on prices are tax-exclusive, as treatments.
- **Request bodies:** the reserve and book bodies for two carry the booker's add-on in `services` (after the treatment) and `couples.companionAddon` beside `companionService`; single bodies unchanged.
- **Bookings row for two:** `services` lists the booker's treatment, the booker's add-on, the companion's treatment, the companion's add-on, each with its `seat` and, once booked, its `therapistName`; `mindbody_appointment_ids` in the same order; `total_booked` = number of appointments; `total_duration` = the total length (once).

## 8. Server

### 8.1 Recognising a site couples booking

`sitePairIds` becomes a rule that returns the ids by seat: an `MIM-` number, `is_couples` true, as many ids as services (two or four), every service with a seat, both seats present. Each seat's first id is its treatment. Rows written before this build (two ids) are recognised as today. An `MB-` row, a Parejas-program single chain and older couples rows stay unrecognised (unchanged).

### 8.2 Reserving (`POST /api/checkout/reserve`), for two

On top of today's checks, in order: the booker's `services` is the treatment, optionally followed by exactly one add-on; `couples.companionAddon` is present exactly when the booker has an add-on; both add-ons exist in the spa's add-on catalogue (`getServices` add-ons, same id space as treatments); both have the same catalogue length; the lengths the bag showed equal the catalogue's. Any failure → today's `couples_invalid` answer (the bag keeps the appointment). Names and lengths sent on to booking come from the catalogue.

### 8.3 Booking (`POST /api/mindbody/book`), for two

- Length guard: the 60/90 rule (`isCouplesLength`) is checked on each treatment's length, never on the total (70–115 is valid); the book route's couples check moves from the total to the treatment.
- Pairing: free therapists at the start for the total length; qualified lists for [booker treatment, booker add-on] and [companion treatment, companion add-on]; pairs as today.
- Each person's appointments are added back to back with their therapist (treatment at the start, add-on at the treatment's end); the booker's chain first, then the companion's, same start.
- A refusal in the companion's chain removes everything already added for this attempt (both chains); a retryable refusal tries the next pair, at most three pairs in all; any appointment that cannot be removed is recorded on the `FAIL-` row and logged by id, as today.
- Notes on every appointment of a person's chain as today (the companion's carries the companion note).
- Success row as §7; therapist names from Mindbody's answer, else from the qualified lists by staff id.

### 8.4 Links and crons

- Which row: the row is found by any of its ids (treatment or add-on), as `pairIdsFor` does today. Only a confirmed `MIM-` row acts on all its appointments; an `MB-` row (made by the sync from the desk's appointments), any other row, or a failed lookup keeps the single action on the asked id.
- Cancel link: removes every appointment of the site booking the asked id belongs to (single chain or couples), the asked one first; success when each is removed or already gone. On a lookup failure, the single action as today.
- Confirm link: confirms every appointment of the site booking, the asked one first; success only if all succeed.
- Sync cron: single rows exactly as today (cancel and reschedule detection unchanged). A site couples row is cancelled only when none of its ids is live; reschedule detection acts on a couples row only when both treatments (each seat's first id) are live at the same new start; otherwise as today. Single rows as today.
- Reminders: the link uses the first live treatment id of a couples row; single rows as today.

## 9. Errors and edge cases

| Case | What happens |
|---|---|
| Add-on menu fails to load | Step 2 shows today's "could not load" line with retry and "Continuar sin complementos"; the booking goes on without add-ons |
| No add-on of a length at the spa | That tile is not shown |
| Only one therapist can do both a treatment and its add-on, for both people | Fewer or no times for two (one person cannot take both seats) |
| Add-on removed from Mindbody or its length changed while in the bag | Single: today's behaviour; for two: reserve refuses (`couples_invalid`) and the panel sends the client back to the couples or add-ons step for the stale part |
| Treatment length moved 60↔90 while in a couples bag | Sent back to the couples screen (decision 13), not offered the same times again |
| Bag saved before this build | Reads as today |
| `FEATURES.addonsStep` off | Single flow exactly as today; couples mode still shows step 2 |
| Cancel link on a booking whose add-on was already removed at the desk | Counts as done (decision 11) |

## 10. Measuring

- New event `booking_step_addons` when the client leaves step 2: `meta.count` (add-ons chosen, both people for two), `meta.minutes` (extra minutes), `meta.mode` ('couples' for two).
- Existing events keep their meaning; `services` counts include add-ons, as today.
- After the single step is switched on: the owner's release check (bookings, funnel, live errors) plus the share of site bookings with at least one add-on, before and after (from `bookings.services`, counts only).

## 11. Testing

Unit (vitest): the matching rule (each category, unknown category, accents and case, unknown add-on name); couples add-on state (arrive with none, length clears picks, "El mismo que yo" follows, treatment change clears, spa drop clears); totals for two with add-ons; the step order and counters with the switch on and off, single and couples; reserve checks for two (each refusal in §8.2); `bookCouple` with chains (success, companion chain fails then next pair, exhaustion, rollback of both chains, leftover recorded); the pair row with four ids and with two (recognised), and `MB-`/older rows (not); cancel and confirm on a single chain, a two-id pair and a four-id pair (all done, one already gone, one fails, lookup fails); the crons on a four-id pair; therapist names filled from the lists; a single booking without add-ons unchanged (bodies, rows, events).

Browser (local copy, `TZ=UTC`, couples list from a page shim, nothing reserved): single step 2 with the switch on and off, couples step 2 (tiles, lists, "Ver más", "El mismo que yo", footer), day and time for two with an add-on, the bag line.

Live, by the owner: one couples booking with add-ons through `/reservar?couples=1`, then its confirm and cancel links (all four appointments).

## 12. Rollout and rollback

- Released with `FEATURES.addonsStep` off: the single panel unchanged; add-ons for two live behind the couples test address.
- Not behind the switch (my call): the cancel and confirm links act on every appointment of a site booking from release day, so a single booking with an add-on cancelled from WhatsApp no longer leaves the add-on behind (§8.4, decision 11). The book route's couples length guard moves to the treatment (§8.3).
- The owner's live couples test with add-ons.
- Switch the single step on in its own small release, after the owner's release check; measure (§10) and switch it off again if bookings drop.

## 13. Constraints

- The companion's name: never logged, never in a `bookings` column, never in the bag, never in analytics.
- Server logs name a client by Mindbody id only.
- No real booking, payment, cancellation or WhatsApp send in tests or checks.
- Copy inline in components (`en ? '…' : '…'`), every new string in Spanish and English, no emoji in the interface.
- Exact new strings (ES / EN): "Complementos" / "Extras" (step name); "Complementa tu cita" / "Complete your visit"; "Opcional · suma minutos a tu tratamiento" / "Optional · add minutes to your treatment"; "Recomendados para tu tratamiento" / "Recommended for your treatment"; "Ver más complementos" / "See more extras"; "Continuar sin complementos" / "Continue without extras"; "Complementos para dos" / "Extras for two"; "¿Quieren sumar tiempo?" / "Would you like to add time?"; "Sin complemento" / "No extra"; "+{n} min".

## 14. Not in this build, next

Owner-chosen suggestions per treatment; add-on photos; promotions for two; the couples pages; switching couples on for everyone.

## 15. Left to the builder

Component and file structure; how step numbers are refactored; cache keys; how "already gone" is recognised from Mindbody's answer when removing; the description's first-sentence cut; exact visual details within the existing panel style.
