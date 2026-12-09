# Booking panel, the site bag, and pay online or at the spa

Date: 2026-12-09. Owner: Juan David. Status: design, awaiting approval. Nothing built.

## Why

The owner's request: "include the appointment booking and online payment as part of the site and not a separate widget using the site bag. We will have an option at the end for payment online or payment at the spa."

What he said in the design talk:

- He wants a good-looking site that **converts**: bookings started from any treatment on the site, and a homepage that leads straight into booking (the homepage is a second design, after this one, because every homepage button opens this panel).
- Invoicing stays with the spa's current **efactura integration through Mindbody**. That integration decides from the **first line of a sale**: a sale that starts with a gift card is not invoiced at all, a sale that starts with a service is invoiced whole, gift cards included. So an order with gift cards and treatments is **one payment, but separate Mindbody sales** for the treatments and for the gift cards.
- Sign-in is **WhatsApp first, with an option to use email**, like sign-in screens that offer "continue with …".
- He picked **A, a panel** that opens over the page from any "Reservar", over B, one booking page.
- The therapist choice must be clearer. Clients who ask for a therapist want **"same as last time"**. He showed a barbershop flow ("Tengo mi barbero" / "Quiero el mejor horario", one question per screen, morning/afternoon/evening time groups) as an example of straightforward, not as the design to copy.
- He approved the mockups of the panel, the bag, sign-in and the payment choice ("Looks good"). Mockup file: `.superpowers/brainstorm/12074-1796833061/content/booking-panel.html` (not committed).
- He picked **A for how pay-at-the-spa is built**: it keeps today's booking route.
- The **online discount applies only when paying online** ("Only paid online").

## How it works today

- `/reservar` (`src/app/[locale]/reservar/page.tsx` → `BookingPageContent` → `BookingWidget`) is a self-contained box with its own steps (`STEP_ORDER` in `src/lib/booking/store.ts`: services → datetime → auth → confirm → success), its own cart (`FloatingCart`), its own bottom bar (`BookingNav`) and an add-ons carousel (`AddonsPrompt`, add-ons from `GET /api/mindbody/services?locationId=&type=addons`, per spa).
- Menu buttons (`src/components/menu/BookingButton.tsx`) and promotion buttons (`PromotionBookingButton.tsx`) reset the widget store and go to `/reservar?serviceId=` / `?promotionId=`. Links also arrive with `?promo=CODE` (campaign code kept for checkout), `?gc=CODE` (gift card from the card page, kept in `sessionStorage` `mimosa-gc`) and `?replace=ID` (reschedule, from the booking email, `src/lib/email/templates/booking.ts`).
- Therapist choice today is two things on the date step (`DateTimeStep.tsx`): an optional "book with my therapist" filter and, after a time is picked, a per-slot picker ("Cualquier disponible" / "Elegir terapeuta").
- "Pagar en el spa": `ConfirmStep.handleConfirmBooking` posts to `POST /api/mindbody/book` (slot retry with other therapists, `bookings` row, notes via `buildAppointmentNotes`, WhatsApp/email confirmation, reschedule via `replaceAppointmentId`, promotions, global discount, gift code note).
- "Pagar ahora" (hidden: `checkout_settings.services_enabled` is false): `ConfirmStep.goPayOnline` copies the booking into the site bag (`useBagStore.setSession`, `src/lib/bag/store.ts`, one `BagSession`) and goes to `/checkout` (`src/components/checkout/CheckoutClient.tsx`, prepay only). `POST /api/checkout` creates an `orders` row; Tilopay holds the card (`capture:0`); `runPaidOrderPipeline` (`src/lib/orders/pipeline.ts`) books by calling `/api/mindbody/book` server-to-server, captures, posts the **treatments as one Mindbody sale** (`checkoutShoppingCart` with the appointment ids) and hands **each gift card to its own sale** (`handoffGiftCardItems` → `src/lib/giftshop/fulfillment.ts`). This service path has never run with a real payment.
- Checkout settings already exist (`GET /api/checkout/config`): `servicesEnabled`, `allowPayAtSpa`, `peakPrepayRequired` + `peakDays` (weekends confirmed only with online payment), `onlineDiscountActive` + `onlineDiscountPercent`.
- Sign-in (`AuthStep.tsx`, 968 lines): phone first, lookup of Mindbody clients by phone (choose one if several), then a choice of channel for the code (WhatsApp or email), registration of new clients, and a double check (email then WhatsApp) when an existing account is claimed with changed details. The Dec 3 2026 rule holds: a WhatsApp code signs in the phone's own account; an email code signs in the email's own account; `profiles.mindbody_client_id` is written only by `src/lib/portal/clientLink.ts` after Mindbody proves the phone or the email.
- The booking funnel on `/admin/kpis/marketing` reads `booking_start`, `booking_step_services`, `booking_step_datetime`, `booking_step_auth`, `booking_step_confirm`, `booking_completed` (`FUNNEL_STEPS`, `src/lib/kpis/marketing.ts`).
- A copy of every Mindbody appointment, with client and therapist, is kept for the KPIs: `public.mb_appointments` (`client_id`, `staff_id`, `staff_name`, `location_id`, `session_type_id`, `status`, `start_datetime`; index on `client_id, start_datetime`).

### Found while designing: who may book or cancel is not checked

- `POST /api/mindbody/book` books for whatever `clientId` the request body names; nothing reads the signed-in session. With `replaceAppointmentId` it also cancels that appointment without checking whose it is.
- `POST /api/checkout` takes `clientId` from the body the same way.
- `GET /api/cita/cancelar?id=N` cancels Mindbody appointment N with no check at all (its links are in approved WhatsApp templates).

All three are live on `main`. The last one is urgent and is proposed as its own task (outside this design). This design requires the first two to be fixed (see "Security").

## Goals

- Every "Reservar" on the site opens one panel over the page; the client books in four short steps without leaving the page.
- The appointment goes into the site bag, next to any gift cards, and is finished at `/checkout`.
- At the end the client chooses **Pagar en línea** or **Pagar en el spa**, within the rules the checkout settings already hold.
- A client who has been before is offered last time's therapist first.
- Mixed orders: one payment, treatments and gift cards in separate Mindbody sales.
- Sign-in: WhatsApp first, email as the other option.

## Non-goals

- Booking for two or more people (couples has its own design, `docs/superpowers/specs/2026-09-19-couples-booking-design.md`).
- The homepage redesign (next design).
- Promotions paid online (they stay pay-at-the-spa, as today).
- Promotions with the same treatment twice (stay WhatsApp-only through `isPromoBookableOnline`).
- More than one appointment in the bag.
- Refunds to the card for cancelled paid appointments (staff exception, by hand).
- Changing the invoicing (the Mindbody efactura integration stays as is; the site's own efactura emitter stays off).

## Anti-goals (would be a failure even if it works)

- Fewer people finishing a booking than today (watch `booking_start` → `booking_completed`).
- Any new way to act on a client or appointment that is not the signed-in client's own.
- A treatment and a gift card in the same Mindbody sale.
- Pay-at-the-spa bookings moved onto the untested order path.

## Approaches considered

**Where the client picks the time**

- **A. A panel right where the treatment is shown (chosen by the owner).** Every treatment card becomes a booking button; the client never leaves the page. More work: the panel does everything the box does today.
- B. One booking page in the site's look. Closer to today, still a separate place the client is sent to.

**How "Pagar en el spa" books**

- **A. Today's booking route (chosen by the owner).** Pay-at-the-spa, likely most bookings, stays on the path that works every day; only paid bookings take the order path. Staff see pay-at-spa bookings where web bookings are today and paid ones in Pedidos.
- B. Everything through the order system. One record per checkout, but the order system would have to learn promotions and confirmations, and every booking would ride on code that has never booked a real client.

## The design

### 1. Entry points

- A new flag `FEATURES.bookingPanel` (`src/lib/nav.ts`). Off: everything behaves as today (rollback). On:
  - Menu, homepage and promotion "Reservar" buttons open the panel with that treatment or promotion.
  - `/reservar` keeps its address (emails, WhatsApp, Camila and campaigns link to it) and shows the treatment menu with a "Reservar" on each treatment. `?serviceId=` opens the panel with that treatment; `?promotionId=` opens it in promotion mode; `?promo=` and `?gc=` keep working as today; `?replace=` opens reschedule mode (section 7).
- On a phone the panel slides up and fills the screen; on a computer it opens on the right, like the bag drawer. Focus stays inside; Escape and ✕ close it; closing keeps what was picked until the page is left.

### 2. The panel's four steps

One question per screen, "Paso N de 4" with a progress bar, Atrás / Siguiente fixed at the bottom, as in the approved mockup.

1. **Tu tratamiento.** The tapped treatment, its other lengths if Mindbody has them (60 / 90 min, each with its price), the spa's add-ons as optional rows (name, minutes, +price), "+ Añadir otro tratamiento". The bottom shows total minutes and price + ITBMS. Add-ons and lengths come before the time because they change the appointment's length.
   - Treatment ids and prices are the same at both spas (live feed checked 2026-12-09: the same 43 treatments, same ids, same prices for `locationId` 1 and 2), so one id works whichever spa is picked later. Add-ons shown before the spa is chosen come from the remembered spa, or Costa del Este for a first visit.
   - Lengths: Mindbody has no link between a 60 and a 90 min version. Group them by the name with its minutes part removed ("Mimosa Relax - 60 min" / "Mimosa Relax - 90 min"); a treatment with no partner shows one length. The menu keeps its cards as they are. *(My call.)*
2. **¿En cuál spa?** Only spas that offer the chosen treatments (today both offer all of them). The last spa the client picked is preselected ("Tu última visita" when it comes from their history). If the spa changes and an add-on or treatment is not offered there, it is dropped and the step says so.
3. **¿Cómo quieres tu cita?** Two cards:
   - **Con mi terapeuta** — "Solo ves los horarios de quien elijas." Opens the list below it: only therapists who can do these treatments at this spa. Names first; a photo only where Mindbody has one.
   - Where that list comes from: today's availability is built from schedule blocks, which do not know which treatments a therapist does (the book route's own comment), and a requested therapist is never swapped for another, so a wrong name would fail only at checkout. The list therefore comes from Mindbody's staff filtered by session type, cached per spa and treatment, intersected with who has times. If the build finds Mindbody does not honour that filter, fall back to who did this treatment at this spa in the last 6 months (`mb_appointments`). *(My call.)*
   - **El mejor horario** — "Ves todos los horarios libres y te asignamos terapeuta."
   - **A client whose session is open:** last time's therapist comes preselected with "Tu terapeuta de la última vez" (section 4).
   - **No session:** nothing preselected, and a line "¿Ya nos visitaste? Entra con tu WhatsApp y te mostramos a tu terapeuta de siempre." It opens the sign-in (section 5) inside the panel; after it, this step shows last time's therapist and checkout will not ask again.
4. **¿Qué día y a qué hora?** A line recalling the treatments, minutes, therapist and spa; a row of days (a day with no times for the chosen therapist is shown crossed out); Mañana / Tarde / Noche with how many times each has; the times. If the chosen therapist has nothing in the loaded window: "Ver con cualquier terapeuta". The button is **Agregar a la bolsa**.

After "Agregar a la bolsa" the panel closes and the bag drawer opens on the appointment, with "Ir a pagar" and "Seguir viendo".

### 3. The bag

- Still one appointment per bag (`BagSession`), next to any number of gift cards. The session keeps what it carries today plus, where needed, the promotion id and whether the therapist was asked for.
- If the bag already holds an appointment, the next "Reservar" asks: add this treatment to that appointment (the panel reopens at step 4 with both treatments, same spa and therapist) or replace it.
- The bag line shows treatments, day and time, minutes, spa and therapist, with **Cambiar** (reopens the panel at step 4) and **Quitar**.
- An appointment whose time has passed, or is no longer bookable when checkout looks again, is flagged "Elige otra hora" and cannot go to payment until changed.

### 4. Last time's therapist

- A server route answers for the signed-in client only (client from the session, never from the request): the client's most recent past appointment at that spa in `mb_appointments` that was not cancelled or a no-show, giving `staff_id` and `staff_name`.
- The panel preselects that therapist only if the availability answer lists them for the chosen treatments at that spa; otherwise the step looks as for anyone else.
- No session, no lookup.

### 5. Sign-in: WhatsApp first, email as the other option

One sign-in component, used inside the panel (step 3's line, reschedule mode) and at checkout. It replaces the widget's `AuthStep` screens but keeps every protection they have.

- **First screen:** "Confirma que eres tú", the WhatsApp number (country code + number), **Enviar código por WhatsApp**; then "o" and **Continuar con correo**.
- **WhatsApp:** the code goes straight to that number by WhatsApp (no channel-choice screen). After the code: link to the Mindbody client by that phone through `clientLink.ts`; several Mindbody clients on the phone → choose one, as today; none → "Tus datos" (name, last name, email optional) and a new Mindbody client.
- **Correo:** the email, a code by email, link only if Mindbody has that email; none → "Tus datos" with the WhatsApp number required (confirmations go by WhatsApp).
- The claim of an existing account with changed details keeps today's double check.
- Shown at checkout only when the bag has an appointment and no session is open. Gift-card-only bags stay guest checkout.

### 6. Checkout and the payment choice

`/checkout` keeps its page. When the bag has an appointment it shows, in order: sign-in (if needed), contact details (prefilled for a signed-in client), **¿Cómo quieres pagar tu cita?**, codes, totals, one button.

**Which choices appear** (settings from `/api/checkout/config`, unchanged):

| Situation | Pagar en línea | Pagar en el spa |
|---|---|---|
| `servicesEnabled` false | hidden | only choice |
| Appointment from a promotion | hidden ("Las promociones se pagan en el spa") | only choice |
| Appointment day in `peakDays` and `peakPrepayRequired` | only choice (the line names the days from the setting; live today: viernes, sábados y domingos) | hidden |
| `allowPayAtSpa` false | only choice | hidden |
| Otherwise | shown, preselected; shows the online discount when it is on | shown |

Rules are read top-down; the first that applies wins. `servicesEnabled` false wins over the prepay rules, as in today's `ConfirmStep`; promotions skip the peak rule, as today. `peak_program_ids` stays unused, as today. *(Order of promotion vs peak: my call, matches today.)*

`/api/checkout` refuses a pay-at-the-spa choice these rules do not allow (today nothing on the server checks them). The booking route itself is not changed for this.

**Online discount** (`site_settings.online_discount_*`, 10% configured, off on 2026-12-09) — **only when paying online** (owner, 2026-12-09). The panel and the bag show the regular price; when the discount is on, the "Pagar en línea" choice shows it ("10% menos pagando en línea") and the totals follow the choice. A pay-at-the-spa booking sends no discount to the booking route and its note carries no "Promo Online". This changes today's widget, which gives the discount to every web booking; since the discount is off today, no price shown today goes up at launch.

**Pagar en línea** — today's order path, unchanged in substance: `POST /api/checkout` with the appointment and the gift cards → Tilopay hold → book → capture → the treatments posted as one Mindbody sale, each gift card as its own sale. The button reads "Pagar $X".

**Pagar en el spa**
- Bag with only the appointment: the button reads **Confirmar reserva**; checkout books through today's booking route; the client sees the confirmation (the content of today's success screen) on the checkout thank-you page.
- Bag with gift cards too: the button reads "Pagar $Y" (gift cards only). Checkout **books first**; only if the booking succeeds does it send the gift cards to payment as a gift-card-only order (charged at once, as today). If the booking fails (time taken), nothing is charged and the bag says to pick another time. If the client leaves the payment page, the appointment stays booked and the gift cards stay in the bag.
- A gift card code (`mimosa-gc`) goes into the appointment note for the desk, as today. A campaign code (`?promo=`) applies to paying online only: today's widget never carried it to a pay-at-the-spa booking, so the desk has never honoured one. *(Keeps today's behaviour.)*

**Rule shown before paying online:** "Si cancelas con 24 h de anticipación, tu tratamiento pagado queda en tu cuenta para reagendar." (See "Cancellation of a paid appointment".)

### 7. Reschedule (`/reservar?replace=ID`)

- The panel opens in reschedule mode; sign-in first if there is no session.
- The server checks that appointment `ID` belongs to the signed-in client and has not started; otherwise the panel says the appointment cannot be changed here and offers WhatsApp.
- The panel is prefilled with the old appointment's treatments, spa and therapist and opens at step 3. A reschedule changes the day, time and therapist only; treatments and spa stay (Atrás stops at step 3; changing the treatment is done by WhatsApp). The final button is **Cambiar mi cita**; it books through the booking route with the replacement, as today. No bag, no payment. The link works until the appointment starts, as today; moving into a peak day is allowed, as today (there is nothing to pay).
- **A paid appointment** (an online order) is not rescheduled in the panel in this version: the page says "Para cambiar una cita pagada, escríbenos por WhatsApp" with the WhatsApp link. Two things are unproven: that Mindbody puts the paid session returned by the cancellation onto the new appointment, and keeping the order in `/admin/pedidos` pointing at the right appointment. *(My call.)*

### 8. Promotions in the panel

Opened from a promotion: step 1 shows the promotion's treatments as fixed (no lengths to change); add-ons behave as in today's widget with a promotion. The appointment carries the promotion into the bag and to the booking route (`promotionName`, `promoServiceIds`, as today). Pay at the spa only.

### 9. Security

- The booking route takes the client from the signed-in session (the same lookup as `GET /api/portal/client-id`), not from the body, for browser calls. The order pipeline, which books server-to-server for a paid order, must keep working: it books for the order's client, written by `/api/checkout` from the session. How (a shared booking function the route and the pipeline both call, or an internal-only credential) is the builder's call.
- A replacement is honoured only when the old appointment belongs to that client and has not started.
- `/api/checkout` takes the client from the session when the bag has an appointment.
- The last-therapist route reads only the session's own client.

### 10. Mindbody sales and invoicing

- Pay online: one Tilopay charge; the treatments in one Mindbody sale (starts with a service, so the integration invoices it); each gift card in its own sale (starts with a gift card, not invoiced). This is what the pipeline already does; the build must keep a gift card from ever entering the treatment sale and add a test that says so.
- Pay at the spa: no sale for the appointment; the desk charges at the visit and the integration invoices as for any desk sale. Gift cards in the same bag: their own sales, as above.
- `checkout_settings.services_enabled` stays false until the owner turns it on (section 12).

### 11. Measuring

- Keep the six funnel event names with their closest new meaning: `booking_start` (panel opened), `booking_step_services` (step 1), `booking_step_datetime` (step 4), `booking_step_auth` (sign-in shown, panel or checkout), `booking_step_confirm` (payment choice shown), `booking_completed` (appointment booked, either way). The spa and therapist steps send their own events, not added to `FUNNEL_STEPS` (a step old periods never had would look like a drop).
- Record which payment was chosen and whether last time's therapist was kept.

### 12. Rollout

1. Build behind `FEATURES.bookingPanel` = false. The fixes in "Security" ship with it (or before it, if the separate task lands first).
2. Turn the panel on with `services_enabled` still false: same business as today (pay at the spa), new screens. Watch the funnel.
3. One real paid booking in test mode, the owner typing the Tilopay test card; then one real paid booking. Before `services_enabled` is turned on, that real sale must show in Mindbody under the appointment's spa (not an "online" location such as 98) and come out invoiced by the efactura integration. If it does not, online payment stays off and the owner decides what next (the site's own emitter exists and was proven in Aug 2026). Then the owner turns `services_enabled` on.
4. Later cleanup, not part of this build: remove the old widget.

## Cancellation of a paid appointment

Not answered by the owner directly; my call, shown in the mockup he approved: with 24 hours' notice the desk cancels in Mindbody and the paid treatment stays on the client's Mindbody account to rebook; late cancellations and no-shows use it up; a refund to the card is an exception staff decide and do by hand (Tilopay refund in `/admin/pedidos`, return in Mindbody, credit note through the integration). The cancellation policy page (`LEGAL_CANCELLATION` in `src/content/legal.ts`) gets a line saying so. Cancellations stay by WhatsApp or phone, as the policy says today.

## Constraints

- Copy in Spanish and English, the site's existing patterns; controls at least 44 px tall, labelled, errors announced.
- Prices from the server; the client's totals are display only.
- Migrations, if any, are run by hand in the Supabase SQL editor; code treats a missing column as its default.
- The dev server talks to the production database and Mindbody: no real booking or payment while building without the owner's word.
- No personal data in server logs (client named by Mindbody id only).

## Left to the builder

- Component structure, the panel's state (new store or the widget's store reused), animations, desktop width.
- Whether `/reservar` reuses the menu page's components or its own list.
- How the booking route serves both the browser and the pipeline (section 9).
- Exact copy beyond the lines quoted here, in the site's voice.
- How the three time groups split the day for each spa's hours.

## My calls the owner has not confirmed one by one

- `FEATURES.bookingPanel` and the rollout order (pay at the spa first, online later, after the invoice check).
- Books first, then charges gift cards, in a mixed bag with pay at the spa.
- Promotions: pay at the spa only, and they skip the peak rule (as today); campaign codes online only (as today).
- Reschedule: outside the bag, day/time/therapist only; paid appointments by WhatsApp in this version.
- Lengths grouped by name; therapist list from Mindbody's session-type filter (history as fallback).
- Last time's therapist preselected; a therapist's day with no times shown crossed out.
- `/api/checkout` enforces the payment-choice rules.
- New clients signing in by email must give a WhatsApp number.
- The cancellation rule above.
