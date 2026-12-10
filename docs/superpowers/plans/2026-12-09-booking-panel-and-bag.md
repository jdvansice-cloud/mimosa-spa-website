# Booking Panel and Bag Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every "Reservar" opens a four-step panel over the page; the appointment goes into the site bag; at `/checkout` the client signs in (WhatsApp first) and chooses pay online or pay at the spa.

**Architecture:** A new client-side panel (its own zustand store, pure helpers for lengths, time groups and bag conversion) reads today's Mindbody routes (services, availability) plus two new read routes (qualified therapists, last therapist). Pay online keeps today's order path (`/api/checkout` → Tilopay → `runPaidOrderPipeline`). Pay at the spa goes through a new `POST /api/checkout/reserve`, which checks the payment rules and the session client, then calls today's `POST /api/mindbody/book` server-to-server. Everything ships behind `FEATURES.bookingPanel = false`; the old widget stays as the rollback.

**Tech Stack:** Next.js 16.3 App Router, React 19, zustand, Supabase (service role on the server), Mindbody v6 (`src/lib/booking/mindbody.ts`), Tilopay, vitest (node env, `src/**/*.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-09-booking-panel-and-bag-design.md` (approved 2026-12-09). Mockup: `.superpowers/brainstorm/12074-1796833061/content/booking-panel.html` (not committed; open it for layout and copy).

## Global Constraints

- `FEATURES.bookingPanel` stays `false` in every commit. Do not change `checkout_settings` or `site_settings` rows.
- No real booking, cancellation or payment while building: the dev server talks to the production database and Mindbody. Mindbody reads (services, availability, staff) are allowed.
- No migration in this plan. Optional new bag fields are client-side only.
- Bag, panel and checkout copy is inline bilingual (`en ? '…' : '…'`), the pattern the bag and checkout already use. Spanish lines quoted in the spec are used verbatim.
- Every control at least 44 px tall, labelled; errors linked with `aria-describedby`.
- Prices come from the server; client totals are display only.
- Server logs name a client by Mindbody id only (no name, phone, email).
- Peak-day copy names the days from `peakDays` (never hard-coded weekend wording).
- The online discount applies only to paying online: pay-at-the-spa sends no `globalDiscountPercent` and no "Promo Online" note.
- A treatment and a gift card never share a Mindbody sale.
- Never `git add` paths containing a space, `.next/`, `node_modules/`, `.claude/launch.json`, `.superpowers/`. Never push. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Before each commit: `npx vitest run <the task's test files>`, `npx tsc --noEmit`, `npm run lint` (0 errors). Before the last task: full `npx vitest run`.
- Overlap: the separate task "Lock down booking and cancel routes" may land the client check in `/api/mindbody/book` and `/api/checkout` first. Before Task 1, run `git log --oneline -15 -- src/app/api/mindbody/book/route.ts src/app/api/checkout/route.ts`; if that work is on this branch, keep its approach and do only what Task 1 lists that it lacks.

## Review Focus

1. **A bag saved before this build** (BagSession without the new fields) still opens, shows its appointment and checks out. Test in Task 3.
2. **Time taken between bag and pay-at-the-spa**: the reserve route passes the booking route's `409 { timeUnavailable: true }` through, nothing is charged, the bag line says "Elige otra hora". Test in Task 2; UI in Task 10.
3. **Mixed bag, pay at the spa, gift card payment then fails or is abandoned**: the appointment is booked once, leaves the bag, and is not booked again when the client retries the gift cards. Test in Task 10 (`afterReserve`).
4. **Session gone at checkout** (expired, other device): the reserve route answers 401 and checkout shows the sign-in again instead of an error. Test in Task 2; UI in Task 10.
5. **Spa changed after a therapist was picked**: the therapist and any add-on not offered at the new spa are cleared, with the notice. Test in Task 6.

---

## File structure

| File | Responsibility |
|---|---|
| `src/lib/nav.ts` | `FEATURES.bookingPanel` |
| `src/lib/portal/ownClient.ts` | `sessionClientId()` — the signed-in user's linked Mindbody client |
| `src/lib/booking/internalAuth.ts` (+test) | server-to-server credential for `/api/mindbody/book` |
| `src/lib/booking/rescheduleTarget.ts` (+test) | may this client replace this appointment |
| `src/app/api/mindbody/book/route.ts` | client from session or internal credential; replacement ownership |
| `src/lib/orders/pipeline.ts` | sends the internal credential |
| `src/app/api/checkout/route.ts` | client from session for appointment orders |
| `src/lib/bookingPanel/paymentChoices.ts` (+test) | which payment choices show, and why |
| `src/app/api/checkout/reserve/route.ts` (+test) | pay at the spa |
| `src/lib/bookingPanel/types.ts` | panel types |
| `src/lib/bookingPanel/lengths.ts` (+test) | group 60/90 min versions by name |
| `src/lib/bookingPanel/timeGroups.ts` (+test) | Mañana / Tarde / Noche, days with times |
| `src/lib/bookingPanel/toBagSession.ts` (+test) | panel choice → `BagSession`; past appointments |
| `src/lib/bag/store.ts` | optional promotion fields on `BagSession` |
| `src/lib/booking/qualifiedStaff.ts` (+test), `src/app/api/booking/therapists/route.ts` | therapists who can do the treatments |
| `src/lib/booking/lastTherapist.ts` (+test), `src/app/api/booking/last-therapist/route.ts` | last time's therapist |
| `src/app/api/booking/appointment/[id]/route.ts` (+test) | reschedule data for the session's own appointment |
| `src/lib/bookingPanel/store.ts` (+test) | panel state |
| `src/components/bookingPanel/*` | panel shell, four steps, conflict dialog |
| `src/lib/signin/machine.ts` (+test), `src/components/signin/SignIn.tsx` | WhatsApp-first sign-in |
| `src/app/api/mindbody/auth/route.ts` | registration without email |
| `src/components/menu/BookingButton.tsx`, `src/components/promotions/PromotionBookingButton.tsx`, `src/app/[locale]/reservar/page.tsx`, `src/components/bookingPanel/ReservarParams.tsx` | entry points |
| `src/components/bag/BagDrawer.tsx` | appointment line |
| `src/components/checkout/CheckoutClient.tsx`, `PaymentChoice.tsx`, `src/lib/bookingPanel/afterReserve.ts` (+test) | sign-in gate, payment choice, pay at the spa |
| `src/app/[locale]/checkout/reservada/page.tsx`, `src/components/checkout/BookedSummary.tsx` | pay-at-the-spa confirmation |
| `src/content/legal.ts` | prepaid cancellation line |

---

### Task 1: Who may book — session client, internal credential, replacement ownership

**Files:**
- Modify: `src/lib/nav.ts`, `src/lib/portal/ownClient.ts`, `src/app/api/mindbody/book/route.ts`, `src/lib/orders/pipeline.ts:483`, `src/app/api/checkout/route.ts:140`, `src/lib/testing/orderPipelineWorld.ts:365` (stand-in accepts the header)
- Create: `src/lib/booking/internalAuth.ts`, `src/lib/booking/internalAuth.test.ts`, `src/lib/booking/rescheduleTarget.ts`, `src/lib/booking/rescheduleTarget.test.ts`
- Test: `src/app/api/mindbody/book/route.test.ts`, `src/app/api/checkout/route.test.ts`

**Interfaces:**
- Produces:
  - `FEATURES.bookingPanel: false` (comment: `// Booking panel over the page + pay online or at the spa (spec 2026-12-09).`)
  - `sessionClientId(): Promise<number | null>` in `ownClient.ts` (wraps `portalUser()` + the existing private `linkedClientId`)
  - `internalAuthHeaders(): Record<string, string>` → `{ Authorization: 'Bearer <CRON_SECRET>' }`; `isInternalRequest(req: Request): boolean` (false when `CRON_SECRET` is unset)
  - `rescheduleTarget(supabase: SupabaseClient, appointmentId: number, clientId: number, now: Date): Promise<RescheduleTarget>` where
    `type RescheduleTarget = { ok: true; booking: { id: string; locationId: number; locationName: string | null; appointmentStart: string; services: Array<{ sessionTypeId: number; name?: string; duration?: number }>; staffId: number | null; therapistName: string | null; staffRequested: boolean } } | { ok: false; reason: 'not_found' | 'not_yours' | 'started' | 'paid' }`
    Reads `bookings` (`mindbody_appointment_ids` contains the id, `status = 'confirmed'`); `paid` when an `order_items` row's `mindbody_appointment_ids` contains it.

- [ ] **Step 1: Write the failing tests**

`internalAuth.test.ts`: `isInternalRequest` true for `Authorization: Bearer s3cret` with `CRON_SECRET=s3cret`; false for a wrong token, no header, and when `CRON_SECRET` is unset even if the header is `Bearer undefined`.

`rescheduleTarget.test.ts` (stub supabase returning fixed rows):
```ts
it('refuses an appointment of another client', async () => {
  expect(await rescheduleTarget(db({ booking: { mindbody_client_id: 222, appointment_start: '2026-12-20T15:00:00-05:00' } }), 9001, 111, NOW))
    .toEqual({ ok: false, reason: 'not_yours' })
})
it('refuses one that has started', ...)   // appointment_start before NOW → 'started'
it('refuses a paid one', ...)             // order_items row found → 'paid'
it('answers not_found without a bookings row', ...)
it('returns the booking for its own future, unpaid appointment', ...) // ok: true, services and staff mapped
```

`book/route.test.ts`, new `describe('who the booking is for')`:
- signed-in client 111, body `clientId: 222` → Mindbody called for `'111'`
- no session, no credential → 401, Mindbody not called
- internal credential, body `clientId: 222` → Mindbody called for `'222'`
- `replaceAppointmentId` that `rescheduleTarget` refuses → 403 (`not_yours`, `paid`) or 409 (`started`), `removeAppointment` not called and nothing booked

`checkout/route.test.ts`: an order with `session.services` takes `mindbody_client_id` from the session (body `clientId` ignored); no session → 401 `{ error }`.

- [ ] **Step 2: Run them, expect failures**

Run: `npx vitest run src/lib/booking/internalAuth.test.ts src/lib/booking/rescheduleTarget.test.ts src/app/api/mindbody/book/route.test.ts src/app/api/checkout/route.test.ts`
Expected: FAIL (modules missing; route still trusts the body).

- [ ] **Step 3: Implement**

In the book route, before any Mindbody call: `const internal = isInternalRequest(request)`; client = `internal ? body.clientId : await sessionClientId()`; 401 when none. The replacement check runs `rescheduleTarget` before booking (403/409 as above). The pipeline's fetch adds `...internalAuthHeaders()`. `/api/checkout` uses `sessionClientId()` when the body has services. Add the flag in `nav.ts`.

- [ ] **Step 4: Run them, expect PASS; run the pipeline suite**

Run: `npx vitest run src/lib/booking src/app/api/mindbody/book src/app/api/checkout src/lib/orders`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/nav.ts src/lib/portal/ownClient.ts src/lib/booking/internalAuth.ts src/lib/booking/internalAuth.test.ts src/lib/booking/rescheduleTarget.ts src/lib/booking/rescheduleTarget.test.ts src/app/api/mindbody/book/route.ts src/app/api/mindbody/book/route.test.ts src/lib/orders/pipeline.ts src/lib/testing/orderPipelineWorld.ts src/app/api/checkout/route.ts src/app/api/checkout/route.test.ts
git commit -m "fix(booking): book and replace only for the signed-in client; server-to-server credential for paid orders"
```

---

### Task 2: Payment rules and pay at the spa

**Files:**
- Create: `src/lib/bookingPanel/paymentChoices.ts`, `src/lib/bookingPanel/paymentChoices.test.ts`, `src/app/api/checkout/reserve/route.ts`, `src/app/api/checkout/reserve/route.test.ts`

**Interfaces:**
- Consumes: `sessionClientId`, `internalAuthHeaders` (Task 1).
- Produces:
  ```ts
  interface PaymentRulesInput { checkoutEnabled: boolean; servicesEnabled: boolean; allowPayAtSpa: boolean; peakPrepayRequired: boolean; peakDays: number[]; appointmentDate: string /* YYYY-MM-DD, Panama */; isPromotion: boolean }
  type PaymentReason = 'online_off' | 'promotion' | 'peak' | 'spa_not_allowed' | null
  interface PaymentChoices { online: boolean; spa: boolean; preselected: 'online' | 'spa'; reason: PaymentReason }
  function paymentChoices(i: PaymentRulesInput): PaymentChoices
  function peakDaysLabel(days: number[], en: boolean): string
  ```
  `POST /api/checkout/reserve` body `{ locale, locationId, locationName, services: [{ sessionTypeId, name, duration }], staffId, staffRequested, startDateTime, promotion?: { name, serviceIds: number[] }, giftCode?: string }` → the book route's JSON and status, or `401 { error, signIn: true }`, or `409 { error, reason: PaymentReason }`.

- [ ] **Step 1: Write the failing tests**

```ts
const base = { checkoutEnabled: true, servicesEnabled: true, allowPayAtSpa: true, peakPrepayRequired: true, peakDays: [5, 6, 0], isPromotion: false }
it('offers both on a weekday, online preselected', () =>
  expect(paymentChoices({ ...base, appointmentDate: '2026-12-10' })).toEqual({ online: true, spa: true, preselected: 'online', reason: null }))
it('online only on a peak day', () =>
  expect(paymentChoices({ ...base, appointmentDate: '2026-12-11' })).toEqual({ online: true, spa: false, preselected: 'online', reason: 'peak' }))
it('services off wins over the peak rule', () =>
  expect(paymentChoices({ ...base, servicesEnabled: false, appointmentDate: '2026-12-13' })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'online_off' }))
it('checkout off counts as online off', ...)   // checkoutEnabled false → same as above
it('a promotion skips the peak rule', () =>
  expect(paymentChoices({ ...base, isPromotion: true, appointmentDate: '2026-12-12' })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'promotion' }))
it('spa not allowed', ...)                      // allowPayAtSpa false, weekday → online only, 'spa_not_allowed'
it('names the peak days', () => {
  expect(peakDaysLabel([5, 6, 0], false)).toBe('viernes, sábados y domingos')
  expect(peakDaysLabel([0, 6], false)).toBe('sábados y domingos')
  expect(peakDaysLabel([5, 6, 0], true)).toBe('Fridays, Saturdays and Sundays')
})
```
(2026-12-10 is a Thursday, 12-11 Friday, 12-12 Saturday, 12-13 Sunday.)

`reserve/route.test.ts` (mock `sessionClientId`, the settings read and global `fetch`):
- no session → 401 `{ signIn: true }`, fetch not called
- peak day, prepay on, services on, no promotion → 409 `{ reason: 'peak' }`, fetch not called
- promotion on a peak day → forwarded
- forwarded body: `clientId` from the session, no `globalDiscountPercent`, `promotionName`/`promoServiceIds` when a promotion is sent, `giftCode` passed; headers include the internal credential
- book route answers `409 { timeUnavailable: true }` → same status and body returned
- book route answers 200 → same body returned

- [ ] **Step 2: Run, expect FAIL**

Run: `npx vitest run src/lib/bookingPanel/paymentChoices.test.ts src/app/api/checkout/reserve/route.test.ts`

- [ ] **Step 3: Implement**

`paymentChoices` applies the spec's table top-down (weekday from `new Date(\`${date}T12:00:00\`).getDay()`). `peakDaysLabel` orders Monday→Sunday. The reserve route reads `checkout_settings` (same columns and defaults as `src/app/api/checkout/config/route.ts`), runs `paymentChoices`, refuses when `spa` is false, then `fetch(\`${origin}/api/mindbody/book\`, …)` with `internalAuthHeaders()`. Client name and phone for the book route come from the Mindbody client the book route already loads, so they are not sent.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit**

```bash
git add src/lib/bookingPanel/paymentChoices.ts src/lib/bookingPanel/paymentChoices.test.ts src/app/api/checkout/reserve/route.ts src/app/api/checkout/reserve/route.test.ts
git commit -m "feat(checkout): payment-choice rules and pay-at-the-spa reservation route"
```

---

### Task 3: Panel helpers — lengths, time groups, bag conversion

**Files:**
- Create: `src/lib/bookingPanel/types.ts`, `lengths.ts` (+test), `timeGroups.ts` (+test), `toBagSession.ts` (+test)
- Modify: `src/lib/bag/store.ts` (optional fields only)

**Interfaces:**
- Produces:
  ```ts
  // types.ts
  interface PanelTreatment { id: number; name: string; durationMinutes: number; priceCents: number; isAddon: boolean }
  interface PanelStaff { id: number; name: string; imageUrl: string | null }
  interface PanelChoice { location: { id: number; name: string }; treatments: PanelTreatment[]; addons: PanelTreatment[]; staff: PanelStaff | null /* null = El mejor horario */; date: string; time: string; promotion?: { id: string; name: string; serviceIds: number[] } }
  interface AvailabilitySlot { time: string /* HH:MM */; availableStaffIds: number[] }
  interface AvailabilityDay { date: string; slots: AvailabilitySlot[] }
  // lengths.ts
  function lengthStem(name: string): string
  function lengthOptions(t: PanelTreatment, all: PanelTreatment[]): PanelTreatment[]   // same stem, not add-ons, by duration
  // timeGroups.ts
  type DayPart = 'manana' | 'tarde' | 'noche'
  function dayPartOf(time: string): DayPart              // <12:00 manana, 12:00–16:59 tarde, ≥17:00 noche
  function groupTimes(day: AvailabilityDay, staffId: number | null): Record<DayPart, string[]>
  function dayHasTimes(day: AvailabilityDay, staffId: number | null): boolean
  // toBagSession.ts
  function toBagSession(c: PanelChoice, slotStaffIds: number[]): BagSession
  function appointmentIsPast(session: Pick<BagSession, 'startDateTime'>, now: Date): boolean   // start read as Panama time (-05:00)
  ```
  `BagSession` gains `promotionId?: string; promotionName?: string; promoServiceIds?: number[]`.

- [ ] **Step 1: Write the failing tests**

```ts
// lengths
expect(lengthStem('Mimosa Relax - 60 min')).toBe('mimosa relax')
expect(lengthStem('Facial de Limpieza Express  - 30 min')).toBe('facial de limpieza express')
expect(lengthStem('Liberador de Tension 30 min')).toBe('liberador de tension')
expect(lengthStem('Hidratacion Corporal (15 min)')).toBe('hidratacion corporal')
expect(lengthStem('Aromaterapia - 50min')).toBe('aromaterapia')
expect(lengthStem('Escape Indú - 90 min')).toBe(lengthStem('Escape Indu - 60 min'))
expect(lengthStem('Facial Anti-age')).toBe('facial anti-age')
// lengthOptions: Mimosa Relax 90 (id 51) then 60 (id 49) in, Mimosa Profundo out → returns [49, 51] by duration;
// 'Masaje Oriental de Pies - 30 min' does not match 'Masaje Oriental de Pies en camilla - 30 min'; add-ons never returned.

// time groups
expect(dayPartOf('11:45')).toBe('manana'); expect(dayPartOf('12:00')).toBe('tarde')
expect(dayPartOf('16:59')).toBe('tarde');  expect(dayPartOf('17:00')).toBe('noche')
// groupTimes with staffId 7 keeps only slots listing 7; null keeps all; order kept
// dayHasTimes false when no slot lists the staff

// toBagSession
// requested staff → { staffId: 7, staffRequested: true, staffName: 'Ana' }
// best time, slot staff [3, 9] → { staffId: 3, staffRequested: false, staffName: undefined }
// services = treatments then addons (isAddon true), priceCents kept, startDateTime '2026-12-10T15:00:00'
// promotion → promotionId, promotionName, promoServiceIds
// appointmentIsPast({ startDateTime: '2026-12-10T15:00:00' }, new Date('2026-12-10T19:59:00Z')) === false
// appointmentIsPast(same, new Date('2026-12-10T20:00:00Z')) === true
// Review Focus 1: a session object with only the pre-build fields passes appointmentIsPast and
// `bagDisplayTotals` without errors
```

- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/lib/bookingPanel`
- [ ] **Step 3: Implement** (stem: lower-case, strip accents with `normalize('NFD')`, remove a trailing minutes part `(\(|-)?\s*\d+\s*min\)?`, collapse spaces, trim)
- [ ] **Step 4: Run, expect PASS**
- [ ] **Step 5: Commit**

```bash
git add src/lib/bookingPanel/types.ts src/lib/bookingPanel/lengths.ts src/lib/bookingPanel/lengths.test.ts src/lib/bookingPanel/timeGroups.ts src/lib/bookingPanel/timeGroups.test.ts src/lib/bookingPanel/toBagSession.ts src/lib/bookingPanel/toBagSession.test.ts src/lib/bag/store.ts
git commit -m "feat(booking-panel): lengths, time groups and bag conversion helpers"
```

---

### Task 4: Therapists who can do the treatments, and last time's therapist

**Files:**
- Modify: `src/lib/booking/mindbody.ts` (add `getStaffForSessionType`)
- Create: `src/lib/booking/qualifiedStaff.ts` (+test), `src/app/api/booking/therapists/route.ts` (+test), `src/lib/booking/lastTherapist.ts` (+test), `src/app/api/booking/last-therapist/route.ts` (+test)

**Interfaces:**
- Consumes: `sessionClientId` (Task 1), `PanelStaff` (Task 3).
- Produces:
  - `getStaffForSessionType(locationId: number, sessionTypeId: number): Promise<PanelStaff[]>` — `GET /staff/staff` with `locationIds` and `sessionTypeId`, `AppointmentTrn !== false`.
  - `getQualifiedStaff(locationId: number, sessionTypeIds: number[], deps?: { fetchStaff?: (locationId: number, sessionTypeId: number) => Promise<PanelStaff[]>; history?: (locationId: number, sessionTypeId: number, since: Date) => Promise<PanelStaff[]>; now?: () => Date }): Promise<PanelStaff[]>` — intersection over the ids; per `(locationId, sessionTypeId)` cache, 1 hour; when Mindbody throws, falls back to staff with a non-cancelled `mb_appointments` row for that session type at that spa in the last 183 days.
  - `GET /api/booking/therapists?locationId=1&sessionTypeIds=49,174` → `{ staff: PanelStaff[] }` (400 on bad input).
  - `lastTherapistFor(supabase, clientId: number, locationId: number, now: Date): Promise<{ staffId: number; staffName: string } | null>` — latest `mb_appointments` row for `client_id = String(clientId)` at `location_id`, `start_datetime` before now (Panama local), `status` not in `Cancelled`, `LateCancelled`, `NoShow`, `staff_id` not null.
  - `GET /api/booking/last-therapist?locationId=1` → `{ staff: { staffId, staffName } | null }`; no session → `{ staff: null }` (200, so the panel never shows an error).

- [ ] **Step 1: Verify Mindbody honours the filter (read-only)**

With the root `.env.local`, call `getStaffForSessionType(1, 49)` and `getStaff(1)` from a scratch script (`npx tsx`). Expected: the filtered list is shorter than the full list. If it is the same list, note it in the commit message and make `getQualifiedStaff` use the history path always (keep the Mindbody call out).

- [ ] **Step 2: Write the failing tests**

- `qualifiedStaff`: intersection of two session types; second call within the hour does not call `fetchStaff` again; after 61 minutes it does; Mindbody throws → history list returned.
- `therapists/route`: `sessionTypeIds=abc` → 400; good input → `{ staff }` from a mocked `getQualifiedStaff`.
- `lastTherapist`: stub builder records filters; returns the first row mapped; returns null when no row; cancelled statuses excluded in the filter.
- `last-therapist/route`: no session → `{ staff: null }`, query not run; session 111 → passes 111 and the location.

- [ ] **Step 3: Run, expect FAIL** — `npx vitest run src/lib/booking/qualifiedStaff.test.ts src/lib/booking/lastTherapist.test.ts src/app/api/booking`
- [ ] **Step 4: Implement**
- [ ] **Step 5: Run, expect PASS**
- [ ] **Step 6: Commit**

```bash
git add src/lib/booking/mindbody.ts src/lib/booking/qualifiedStaff.ts src/lib/booking/qualifiedStaff.test.ts src/app/api/booking/therapists src/lib/booking/lastTherapist.ts src/lib/booking/lastTherapist.test.ts src/app/api/booking/last-therapist
git commit -m "feat(booking): therapists qualified for a treatment and the client's last therapist"
```

---

### Task 5: Reschedule data route

**Files:**
- Create: `src/app/api/booking/appointment/[id]/route.ts`, `src/app/api/booking/appointment/[id]/route.test.ts`

**Interfaces:**
- Consumes: `sessionClientId`, `rescheduleTarget` (Task 1).
- Produces: `GET /api/booking/appointment/9001` → `200 { booking }` (the `RescheduleTarget.booking` shape) | `401 { signIn: true }` | `403 { reason: 'not_yours' | 'paid' }` | `404 { reason: 'not_found' }` | `409 { reason: 'started' }`.

- [ ] **Step 1: Failing tests** — one per answer above, `rescheduleTarget` mocked; no session → 401 and `rescheduleTarget` not called.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run "src/app/api/booking/appointment"`
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run, expect PASS**
- [ ] **Step 5: Commit** — `git add "src/app/api/booking/appointment"` then `git commit -m "feat(booking): reschedule data for the signed-in client's own appointment"`

(`/api/booking/by-appointment`, used by the old widget, answers for any id; it is left to the separate security task.)

---

### Task 6: Panel store

**Files:**
- Create: `src/lib/bookingPanel/store.ts`, `src/lib/bookingPanel/store.test.ts`

**Interfaces:**
- Consumes: Task 3 types and helpers.
- Produces (zustand, not persisted):
  ```ts
  type PanelMode = 'book' | 'promotion' | 'reschedule'
  type PanelStep = 1 | 2 | 3 | 4
  interface OpenOptions { treatment?: PanelTreatment; allTreatments?: PanelTreatment[]; promotion?: PanelChoice['promotion'] & { treatments: PanelTreatment[] }; reschedule?: { appointmentId: number; choice: Omit<PanelChoice, 'date' | 'time'> }; addToExisting?: boolean }
  interface PanelState {
    isOpen: boolean; mode: PanelMode; step: PanelStep
    location: PanelChoice['location'] | null; treatments: PanelTreatment[]; addons: PanelTreatment[]
    staffMode: 'mine' | 'best' | null; staff: PanelStaff | null
    date: string | null; time: string | null; notice: string | null
    replaceAppointmentId: number | null
    open(o: OpenOptions): void; close(): void; goTo(step: PanelStep): void; next(): void; back(): void
    setLength(t: PanelTreatment): void; addTreatment(t: PanelTreatment): void; toggleAddon(a: PanelTreatment): void
    setLocation(l: PanelChoice['location'], offeredIds: number[]): void
    setStaffMode(m: 'mine' | 'best'): void; setStaff(s: PanelStaff | null): void
    setDate(d: string): void; setTime(t: string | null): void
    choice(): PanelChoice | null
  }
  export const useBookingPanel
  ```
  `open` sets step 1 (`book`, `promotion`) or 3 (`reschedule`); `back` never goes below 3 in `reschedule`.

- [ ] **Step 1: Failing tests**
  - `setLocation` with `offeredIds` lacking an add-on: the add-on is removed, `staff` and `time` cleared, `notice` set to `'Quitamos lo que no se ofrece en este spa.'` (Review Focus 5); same location again: nothing cleared.
  - `setStaffMode('best')` clears `staff`; `setDate` clears `time`.
  - `open({ reschedule })` → step 3, `back()` from 3 stays at 3.
  - `choice()` is null until date and time are set; then equals the `PanelChoice` built from the state.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/lib/bookingPanel/store.test.ts`
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run, expect PASS**
- [ ] **Step 5: Commit** — `git commit -m "feat(booking-panel): panel state"`

---

### Task 7: Sign-in, WhatsApp first

**Files:**
- Create: `src/lib/signin/machine.ts`, `src/lib/signin/machine.test.ts`, `src/components/signin/SignIn.tsx`
- Modify: `src/app/api/mindbody/auth/route.ts` (register without email), its test if present, else create `src/app/api/mindbody/auth/route.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type SignInState =
    | { at: 'phone' } | { at: 'email' }
    | { at: 'choose-client'; clients: ClientOption[]; via: 'whatsapp' | 'email' }
    | { at: 'code'; via: 'whatsapp' | 'email'; client: SelectedClient }
    | { at: 'register'; via: 'whatsapp' | 'email'; phone?: string; email?: string }
    | { at: 'confirm-identity'; client: SelectedClient; typedName: string }
    | { at: 'claim-code'; stage: 'email' | 'whatsapp'; client: SelectedClient }
    | { at: 'done'; clientId: number }
  type SignInEvent =
    | { type: 'USE_EMAIL' } | { type: 'USE_WHATSAPP' }
    | { type: 'LOOKED_UP'; clients: ClientOption[] }
    | { type: 'CLIENT_CHOSEN'; client: SelectedClient }
    | { type: 'REGISTERED'; client: SelectedClient; existingOtherName?: string }
    | { type: 'CODE_OK'; clientId: number }
    | { type: 'CLAIM_EMAIL_OK' }
  function signInReducer(s: SignInState, e: SignInEvent): SignInState
  // SignIn.tsx
  function SignIn(props: { locale: string; title?: string; onSignedIn(clientId: number, clientName?: string): void }): JSX.Element
  ```
  `ClientOption`, `SelectedClient`: same shapes as in `AuthStep.tsx` (move them to `machine.ts` and import them back into `AuthStep.tsx`; no behaviour change there).

- [ ] **Step 1: Failing tests (`machine.test.ts`)**
  - `phone` + `LOOKED_UP` one client → `code` via `whatsapp` (no channel choice)
  - `phone` + `LOOKED_UP` two clients → `choose-client`; `CLIENT_CHOSEN` → `code` via `whatsapp`
  - `phone` + `LOOKED_UP` none → `register` via `whatsapp`
  - `phone` + `USE_EMAIL` → `email`; `email` + `LOOKED_UP` one client → `code` via `email`; `email` + none → `register` via `email`
  - `register` + `REGISTERED` with `existingOtherName` → `confirm-identity`; without → `code` (same `via`)
  - `claim-code` stage `email` + `CLAIM_EMAIL_OK` → stage `whatsapp`
  - `code` + `CODE_OK` → `done`
- [ ] **Step 2: Failing route test** — `register` without `email` but with `phone`: no 400; searches by phone; `addClient` called without `Email`. With an invalid email: 400 as today. Mindbody refusing a client without email → the route returns its error with `needsEmail: true`.
- [ ] **Step 3: Run, expect FAIL** — `npx vitest run src/lib/signin src/app/api/mindbody/auth`
- [ ] **Step 4: Implement**
  - Reducer as tested. `SignIn.tsx` drives it with the calls `AuthStep.tsx` makes today: `/api/portal/auth/lookup` (`{ credential }`), `/api/portal/auth/send-otp`, `/api/portal/auth/verify-otp`, Supabase email OTP + `/api/portal/auth/link-account`, `/api/mindbody/auth` (`register`), `/api/portal/profile` for the claim update. Keep the claim's double check and the name-mismatch confirmation exactly as `AuthStep` does them.
  - First screen copy: "Confirma que eres tú", WhatsApp number with country select (reuse `PhoneInput`), **Enviar código por WhatsApp**, divider "o", **Continuar con correo**.
  - Register screen: "Tus datos". Via WhatsApp: name, last name, email optional; on `needsEmail`, the email becomes required with "Necesitamos tu correo para crear tu cuenta." Via email: name, last name, WhatsApp number required.
- [ ] **Step 5: Run, expect PASS**
- [ ] **Step 6: Commit**

```bash
git add src/lib/signin src/components/signin src/app/api/mindbody/auth src/components/booking/steps/AuthStep.tsx
git commit -m "feat(signin): WhatsApp-first sign-in with email as the other option"
```

---

### Task 8: Panel shell and steps 1–2

**Files:**
- Create: `src/components/bookingPanel/BookingPanel.tsx`, `PanelFrame.tsx` (sheet on phones, right drawer ≥ `md`, progress "Paso N de 4", Atrás/Siguiente bar), `StepTreatment.tsx`, `StepSpa.tsx`
- Modify: `src/app/[locale]/layout.tsx:118` (mount `<BookingPanel locale={locale} />` when `FEATURES.bookingPanel`)

**Interfaces:**
- Consumes: `useBookingPanel` (Task 6), `lengthOptions` (Task 3); data from `GET /api/mindbody/services?locationId=&type=main` and `&type=addons`; `GET /api/mindbody/locations`.
- Produces: `BookingPanel` (renders nothing while `isOpen` is false).

- [ ] **Step 1: Build `PanelFrame`.** Focus trapped while open, Escape and ✕ call `close()`, focus returns to the button that opened it; the page behind does not scroll.
- [ ] **Step 2: Build `StepTreatment`.** Length buttons from `lengthOptions`; add-ons of the remembered spa (else location 1) as toggle rows "name / N min · +$X"; "+ Añadir otro tratamiento" opens a list of the spa's main treatments; the footer shows total minutes and "$X + ITBMS". In `promotion` mode the treatments are fixed and lengths hidden.
- [ ] **Step 3: Build `StepSpa`.** Cards with name and address (the location list `src/components/booking/shared/LocationPills.tsx` uses; addresses from the `home.locations` messages, as on the homepage); the remembered spa (`localStorage` key `mimosa-panel-spa`) preselected; the badge "TU ÚLTIMA VISITA" when the last-therapist answer for that spa is not null; `setLocation` with the ids that spa's services list offers; the store's `notice` shown above the cards.
- [ ] **Step 4: Fire events.** `booking_start` on open (meta: entry `menu` | `promotion` | `reservar` | `reschedule`), `booking_step_services` on step 1, `booking_step_location` on step 2.
- [ ] **Step 5: See it.** Turn `FEATURES.bookingPanel` on locally only (do not commit that line), start the dev server with `preview_start`, open the panel from the browser console (`useBookingPanel.getState().open({ treatment })`). Check at 375 px and 1280 px: steps 1–2 match the mockup; Escape closes; tab order stays inside. Screenshot both widths.
- [ ] **Step 6: Commit** (flag still false) — `git commit -m "feat(booking-panel): panel frame, treatment and spa steps"`

---

### Task 9: Steps 3–4 and "Agregar a la bolsa"

**Files:**
- Create: `src/components/bookingPanel/StepTherapist.tsx`, `StepDateTime.tsx`, `AppointmentConflictDialog.tsx`

**Interfaces:**
- Consumes: `/api/booking/therapists`, `/api/booking/last-therapist` (Task 4); `/api/mindbody/availability?locationId&serviceIds&startDate&endDate&duration` → `{ availableDates: AvailabilityDay[] }`; `groupTimes`, `dayHasTimes`, `toBagSession` (Task 3); `useBagStore` (`setSession`, `openBag`); `SignIn` (Task 7).

- [ ] **Step 1: Build `StepTherapist`.** Two cards, **Con mi terapeuta** ("Solo ves los horarios de quien elijas.") and **El mejor horario** ("Ves todos los horarios libres y te asignamos terapeuta."). "Con mi terapeuta" opens the list: qualified staff ∩ staff appearing in the loaded availability. With a last therapist in that list: "Con mi terapeuta" and that person preselected, label "TU TERAPEUTA DE LA ÚLTIMA VEZ". Without a session: nothing preselected, plus the line "¿Ya nos visitaste? Entra con tu WhatsApp y te mostramos a tu terapeuta de siempre." opening `SignIn` inside the panel; on `onSignedIn` refetch the last therapist. Siguiente disabled until a card (and, for "mine", a person) is chosen. Fire `booking_step_staff` when leaving the step, meta `{ choice: 'mine' | 'best', lastTherapistOffered: boolean, lastTherapistKept: boolean }`.
- [ ] **Step 2: Build `StepDateTime`.** The recap line; seven days from today (Panama) with a "›" to load the next seven; a day with `dayHasTimes(day, staffId) === false` crossed out and not selectable; Mañana/Tarde/Noche with counts (the first non-empty part selected); the times. When the chosen person has no times in the loaded window: "Ver con cualquier terapeuta" (sets `best`). Footer: date and time, total, **Agregar a la bolsa** (in `reschedule` mode, **Cambiar mi cita**, wired in Task 11). Fire `booking_step_datetime`.
- [ ] **Step 3: Agregar a la bolsa.** If the bag has no appointment: `setSession(toBagSession(choice, slot.availableStaffIds))`, `close()`, `openBag()`. If it has one: show `AppointmentConflictDialog` — "Tu bolsa ya tiene una cita ({treatments}, {day} {time}). ¿Añadir este tratamiento a esa cita o reemplazarla?" with **Añadir a esa cita** (reopen at step 4 with both treatments, the existing spa and therapist) and **Reemplazar**.
- [ ] **Step 4: See it.** Same local setup as Task 8: walk steps 1→4 at 375 px with real availability, add to the bag, and confirm the bag holds the right `BagSession` (inspect `localStorage['mimosa-bag']`). Check the conflict dialog with a second treatment. Screenshot steps 3 and 4.
- [ ] **Step 5: Commit** — `git commit -m "feat(booking-panel): therapist and time steps, add to bag"`

---

### Task 10: Checkout — sign-in, payment choice, pay at the spa, confirmation

**Files:**
- Create: `src/components/checkout/PaymentChoice.tsx`, `src/lib/bookingPanel/afterReserve.ts` (+test), `src/app/[locale]/checkout/reservada/page.tsx`, `src/components/checkout/BookedSummary.tsx`
- Modify: `src/components/checkout/CheckoutClient.tsx`, `src/app/[locale]/checkout/gracias/page.tsx` (render `BookedSummary` when present)

**Interfaces:**
- Consumes: `paymentChoices`, `peakDaysLabel`, `POST /api/checkout/reserve` (Task 2); `SignIn` (Task 7); `appointmentIsPast` (Task 3).
- Produces:
  ```ts
  type AfterReserve = { clearAppointment: true; next: 'confirmation' } | { clearAppointment: true; next: 'pay-gift-cards' }
  function afterReserve(bag: { giftCards: unknown[] }): AfterReserve
  // sessionStorage 'mimosa-booked': { confirmationNumber: string; session: BagSession; at: string }
  ```

- [ ] **Step 1: Failing test (`afterReserve.test.ts`)** — no gift cards → `{ clearAppointment: true, next: 'confirmation' }`; with gift cards → `{ clearAppointment: true, next: 'pay-gift-cards' }` (Review Focus 3: the appointment always leaves the bag right after booking, so a retry pays only the cards).
- [ ] **Step 2: Run, expect FAIL; implement; run, expect PASS** — `npx vitest run src/lib/bookingPanel/afterReserve.test.ts`
- [ ] **Step 3: Checkout when `FEATURES.bookingPanel` and the bag has an appointment:**
  - **Sign-in:** replace the "Verifica tu cuenta" empty state with `<SignIn>`; `onSignedIn` sets `clientId` and fires `booking_step_auth`.
  - **Checkout off:** a bag with an appointment is not stopped by `config.enabled === false` (pay at the spa still works).
  - **Payment choice:** `PaymentChoice` shows the choices from `paymentChoices` (title "¿Cómo quieres pagar tu cita?"; **Pagar en línea ahora** "Tu cita queda confirmada y pagada."; **Pagar en el spa** "Pagas el día de tu visita."). The reason lines are:
    - `peak`: "Los {peakDaysLabel} se confirman con pago en línea."
    - `promotion`: "Las promociones se pagan en el spa."
    - Online discount on: "{n}% menos pagando en línea" on the online choice.
    - Gift cards in the bag: "La gift card (${x}) se paga ahora en línea." / "Las gift cards (${x}) se pagan ahora en línea."
    - Before paying online: "Si cancelas con 24 h de anticipación, tu tratamiento pagado queda en tu cuenta para reagendar."
    - Fire `booking_step_confirm`.
  - **Totals follow the choice.** Online: today's totals, discount included. At the spa: the gift cards only. The button reads "Pagar $X" or **Confirmar reserva** when nothing is charged.
  - **An appointment that is past or lost** (`appointmentIsPast`, or `slotLost`): the bag line and the button show "Elige otra hora", which reopens the panel at step 4. The button is disabled.
  - **Pay online:** today's `submit()` unchanged.
  - **Pay at the spa:**
    1. Disable the button.
    2. `POST /api/checkout/reserve` with the session fields and the `mimosa-gc` code. Answers:
       - 401 → show `SignIn` (Review Focus 4)
       - 409 `timeUnavailable` → `slotLost`
       - other non-OK → the error line
       - OK → write `mimosa-booked`, `clearSession()`, fire `booking_completed` (meta `payment: 'spa'`), then follow `afterReserve`: `confirmation` → `/{locale}/checkout/reservada`; `pay-gift-cards` → today's `submit()` with `session: null`
- [ ] **Step 4: `reservada` page and `BookedSummary`.** Render the appointment from `mimosa-booked` (treatments, spa, day and time, therapist when requested, confirmation number), "Pagas en el spa el día de tu visita", links to WhatsApp and home; nothing when the key is missing. `gracias` renders `BookedSummary` above the gift cards when the key exists. On `gracias` for a paid order that has an appointment, fire `booking_completed` once (meta `payment: 'online'`).
- [ ] **Step 5: See it.** Local flag on, a bag with an appointment:
  - Signed out → the sign-in shows. Do not finish sign-in with a real number unless the owner does it.
  - Signed in → the choices follow the live settings (services off today → pay at the spa only).
  - Stub `/api/checkout/reserve` in the browser (`window.fetch` override in the console) to answer 200 and then 409, and confirm the confirmation page and the "Elige otra hora" state. Screenshot each.
- [ ] **Step 6: Commit** — `git add src/components/checkout src/lib/bookingPanel/afterReserve.ts src/lib/bookingPanel/afterReserve.test.ts "src/app/[locale]/checkout"` then `git commit -m "feat(checkout): sign-in, payment choice and pay at the spa for booked appointments"`

---

### Task 11: Entry points, promotion mode, reschedule mode, bag line

**Files:**
- Create: `src/components/bookingPanel/ReservarParams.tsx`
- Modify: `src/components/menu/BookingButton.tsx`, `src/components/promotions/PromotionBookingButton.tsx`, `src/app/[locale]/reservar/page.tsx`, `src/components/bag/BagDrawer.tsx`, `src/components/bookingPanel/StepDateTime.tsx` (reschedule submit)

**Interfaces:**
- Consumes: `useBookingPanel.open` (Task 6); `GET /api/promotions/[id]/with-services`; `GET /api/booking/appointment/[id]` (Task 5); `isPromoBookableOnline` (`src/lib/promotions/quantities.ts`); `POST /api/mindbody/book` with `replaceAppointmentId`.

- [ ] **Step 1: Buttons.** With the flag on: `BookingButton` calls `open({ treatment, allTreatments })` instead of navigating. `PromotionBookingButton` loads the promotion and calls `open({ promotion })`; a promotion refused by `isPromoBookableOnline` keeps its WhatsApp button; no sign-in redirect any more.
- [ ] **Step 2: `/reservar`.** With the flag on, the page renders the menu (`MenuCategories`, as `/menu` does) under a "Reservar" header plus `<ReservarParams>`:
  - `?serviceId=` opens the panel with that treatment
  - `?promotionId=` opens promotion mode
  - `?promo=` and `?gc=` are stored as today (`mimosa-promo`, `mimosa-gc`)
  - `?replace=` opens reschedule mode
  - Flag off: today's widget, untouched.
- [ ] **Step 3: Reschedule mode.** `ReservarParams` fetches `/api/booking/appointment/{id}`:
  - 401 → `SignIn` in the panel, then fetch again
  - 403 `paid` → "Para cambiar una cita pagada, escríbenos por WhatsApp" with `WhatsAppBookingLink`
  - other refusals → "Esta cita no se puede cambiar aquí" with WhatsApp
  - 200 → `open({ reschedule })`
  - **Cambiar mi cita** posts to `/api/mindbody/book` with the slot, the old treatments and `replaceAppointmentId`, then shows the confirmation inside the panel. No bag.
- [ ] **Step 4: Bag line.** With the flag on, the appointment line shows treatments, day and time, minutes, spa, therapist (when requested), **Cambiar** (reopens the panel at step 4 with the session's choice) and **Quitar**. A past appointment shows "Elige otra hora". The "Reservar" links show whatever `servicesEnabled` says.
- [ ] **Step 5: See it.** Local flag on:
  - Menu button → panel
  - `/es/reservar?serviceId=49` → panel on Mimosa Relax
  - A promotion card → promotion mode, pay at the spa only at checkout
  - `/es/reservar?replace=1` signed out → sign-in. Don't submit a reschedule.
  - Bag **Cambiar** → step 4
  - Screenshot each.
- [ ] **Step 6: Commit** — `git commit -m "feat(booking-panel): entry points, promotions, reschedule and the bag line"`

---

### Task 12: Policy line, whole-branch checks

**Files:**
- Modify: `src/content/legal.ts` (`LEGAL_CANCELLATION`, es and en)

- [ ] **Step 1: Policy line.** Add after the 24-hour line, es: "Si pagaste tu cita en línea y cancelas con al menos 24 horas de anticipación, el tratamiento pagado queda en tu cuenta para reagendar. Las cancelaciones con menos de 24 horas o las inasistencias consumen el tratamiento pagado." en: "If you paid for your appointment online and cancel at least 24 hours ahead, the paid treatment stays on your account to rebook. Cancellations with less than 24 hours' notice, or no-shows, use up the paid treatment."
- [ ] **Step 2: Full checks.** `npx vitest run` (all pass), `npx tsc --noEmit`, `npm run lint` (0 errors).
- [ ] **Step 3: Flag off check.** With `FEATURES.bookingPanel` false: `/es/reservar` shows today's widget, menu buttons navigate as today, checkout of a gift-card-only bag unchanged. Screenshot `/es/reservar`.
- [ ] **Step 4: Invariant check.** Confirm by test that a paid order with an appointment and a gift card posts the treatment sale without the gift card line (extend `src/lib/orders/pipeline` tests if no existing test asserts it).
- [ ] **Step 5: Commit** — `git commit -m "docs(legal): prepaid appointment cancellation rule"`

---

## Not in this plan (owner's steps from the spec's rollout)

Turning `FEATURES.bookingPanel` on and deploying; the test-mode and real paid bookings; the invoice check in Mindbody/efactura; turning `services_enabled` on; removing the old widget; the homepage redesign.
