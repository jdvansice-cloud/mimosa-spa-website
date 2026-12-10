# Homepage Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Reserva directo" strip under a shorter homepage photo, with the owner's picked treatments and the active promotions, each showing its next free time and opening the booking panel; one sticky "Reservar" (+ "Regalar" in gift season) button instead of the mobile bottom menu; all behind `FEATURES.homeRedesign`.

**Architecture:** The free-time rule of `/api/mindbody/availability` moves into pure functions (`src/lib/booking/slots.ts`) that both that route and a new cached route `/api/home/next-times` call. The new route reads a spa's staff and schedule once, applies each card's length and the qualified-therapist filter the panel uses (`qualifiedOnly` + `getQualifiedStaff`), and keeps the answer 5 minutes per spa. The strip is a client component fed server-side lists (`src/lib/home/strip.ts`); taps build `OpenOptions` for the existing panel store. The owner's picks are two new columns on `treatment_settings`, edited in a new `/admin/inicio` page.

**Tech Stack:** Next.js 16.3 App Router, React 19, zustand, next-intl, Supabase (service role, `unstable_cache`), Mindbody API v6 helpers in `src/lib/booking/mindbody.ts`, vitest (node environment, `src/**/*.test.ts` only: no component tests; UI is checked in the browser).

**Spec:** `docs/superpowers/specs/2026-12-09-homepage-redesign-design.md` (approved Dec 9 2026). Read it before any task.

## Global Constraints

- Next.js 16.3 App Router (params are Promises), React 19, next-intl (es and en copy for every new string), Tailwind with the brand tokens (gold `#FCCF08`, cream `#FDFAF5`, beige `#F5EFE7`, dark `#333`, Cormorant Garamond display, Lato body).
- Dev talks to the production database and Mindbody: the next-time lookup is read-only; nothing in this work books, pays or sends. Never call `/api/checkout/reserve`, `/api/mindbody/book` or `/api/checkout` for real; never finish a sign-in with a real number.
- Migrations are run by the owner by hand. Write the file; never run it.
- Server logs name a client by Mindbody id only (no names, phones, emails).
- Hero: no dollar figure, no percentage. Cards show menu prices (they are below the hero).
- Release only on the owner's word, typed in the session that pushes. No push in this plan.
- `FEATURES.homeRedesign` is `false` in code. Off = today's homepage and bottom menu, byte-for-byte in behaviour.
- Times, "Reservar de nuevo" and the two new `/api/home/*` routes work only while `FEATURES.bookingPanel` is on too; otherwise the routes answer 404 and the strip shows no times.
- Never `git add` files with spaces in their names, `.next/`, `node_modules/`, `.claude/launch.json`, `.superpowers/`, `tsconfig.tsbuildinfo`, `.env.local`. Add files by explicit path. Other sessions have uncommitted work in this checkout: touch only this plan's files.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commands: tests `npx vitest run <path>`, all tests `npm test`, lint `npx eslint <paths>`, types `npx tsc --noEmit -p .`.

## Review Focus

1. **Midnight in Panama while the server runs on UTC:** at 23:30 Panama (04:30 UTC next day) a slot at 9:00 the next Panama day must read "Mañana 9:00 am", never "Hoy". Pinned in Task 2.
2. **A promotion that ends before its first free time:** the card shows "Ver horarios", never a time after `valid_until`. Pinned in Task 2.
3. **A picked treatment later hidden on the menu (or gone from Mindbody):** it drops off the strip; the others keep their order; with all picks hidden, the most-booked fallback fills in. Pinned in Task 3.
4. **Mindbody's schedule read fails:** nothing is kept in the 5-minute cache, the route answers 503, the next request asks again; the strip shows cards with no time chips, still bookable. Pinned in Task 4.
5. **The visitor taps a time that someone just took:** the panel opens on that day with a line saying the time was just taken, and no time selected. Pinned in Task 7.

---

## File structure

- `src/lib/booking/slots.ts` (new): the free-time rule, pure. Used by `/api/mindbody/availability` and `/api/home/next-times`.
- `src/lib/home/nextTimes.ts` (new): first free slot per card, chip label, `computeNextTimes` with injected Mindbody readers.
- `src/lib/home/strip.ts` (new): server reads for the strip (picks or fallback, promotions, photos).
- `src/lib/home/stripActions.ts` (new): pure builders of panel `OpenOptions` / `/reservar` links from strip taps.
- `src/lib/home/currentGiftHero.ts` (new): the gift-season inputs the homepage gathers today, shared with the layout.
- `src/lib/home/stickyBar.ts` (new): pure visibility rules of the sticky bar.
- `src/lib/home/homePicks.ts` (new): validation of the admin's picks.
- `src/app/api/home/next-times/route.ts`, `src/app/api/home/again/route.ts`, `src/app/api/admin/home-strip/route.ts` (new routes).
- `src/components/home/BookDirectStrip.tsx`, `src/components/layout/StickyBookBar.tsx`, `src/app/admin/inicio/page.tsx` (new UI).
- Modified: `src/app/api/mindbody/availability/route.ts`, `src/lib/booking/lastTherapist.ts`, `src/lib/bookingPanel/store.ts`, `src/lib/bookingPanel/dateTimeStep.ts`, `src/components/bookingPanel/StepDateTime.tsx`, `src/lib/track-events.ts`, `src/lib/nav.ts`, `src/components/admin/adminNav.ts`, `src/components/home/HeroSection.tsx`, `src/components/home/GiftHero.tsx`, `src/components/home/GiftingCouplesSection.tsx`, `src/app/[locale]/page.tsx`, `src/app/[locale]/layout.tsx`, `src/messages/es.json`, `src/messages/en.json`.
- Database: `supabase/migrations/20261209_home_strip.sql`, read-only check `supabase/checks/home_strip.sql`.

---

### Task 1: The free-time rule as shared pure functions

The route's slot computation (lines ~115–560 of `src/app/api/mindbody/availability/route.ts`) moves, unchanged in behaviour, into `src/lib/booking/slots.ts`. The route keeps validation, rate limit, the Mindbody reads, the rooms-eligibility read and both fallbacks, and calls the new functions. Its JSON answer must not change (including `debug`).

**Files:**
- Create: `src/lib/booking/slots.ts`, `src/lib/booking/slots.test.ts`, `src/app/api/mindbody/availability/route.test.ts`
- Modify: `src/app/api/mindbody/availability/route.ts`

**Interfaces:**
- Produces:
  - `type TimeBlock = { start: Date; end: Date }`
  - `interface FreeItem { Id: number; StartDateTime: string; EndDateTime: string; Staff: { Id: number; FirstName: string; LastName: string }; Location: { Id: number; Name: string }; SessionType: { Id: number; Name: string } }` (the route's `availableItems` element type)
  - `interface SlotDay { date: string; displayDate: string; hasAvailability: true; slotsCount: number; slots: { time: string; displayTime: string; available: true; availableStaffIds: number[] }[] }`
  - `mergeTimeBlocks(blocks: TimeBlock[]): TimeBlock[]`, `subtractBlockedPeriods(availability: TimeBlock, blocked: TimeBlock[]): TimeBlock[]`, `formatTime(time: string): string`, `formatDate(dateStr: string): string` (moved as they are)
  - `freeItemsFromSchedule(scheduleItems: ScheduleStaff[], o: { locationId: number; firstServiceId: number; trackResources: boolean }): { items: FreeItem[]; staffBlockedPeriods: Map<number, TimeBlock[]>; resourceBusyPeriods: Map<number, TimeBlock[]>; staffDebug: StaffDebug[] }`: the body of today's schedule-items loop (`ScheduleStaff` = the element type `getScheduleItems` returns; `StaffDebug` = today's `staffDebugInfo` element).
  - `slotDaysFromItems(items: FreeItem[], o: { durationMinutes: number; now: Date; rooms?: { eligible: Set<number>; busy: Map<number, TimeBlock[]> } }): SlotDay[]`: today's grouping + 30-minute slot loop + date sort. `now` replaces the inline `new Date()`; the Panama-now computation stays exactly as it is. `rooms` present = today's `ROOMS_AWARE_AVAILABILITY` branch (an empty `eligible` set hides every slot, as today).

- [ ] **Step 1: Pin today's route answer.** Write `route.test.ts` that mocks `@/lib/booking/mindbody` (`getStaff`, `getScheduleItems`, `getBookableItems`, `getStaffAppointmentAvailability`), `@/lib/booking/eligibility` and `@/lib/booking/rate-limit` (always allows), sets `process.env.TZ = 'UTC'` at the top (Vercel runs UTC), freezes time with `vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T13:00:00Z'))` (8:00 Panama), and asserts the full JSON for a fixture: two staff (ids 11, 12) working `2026-12-10T09:00:00`–`17:00:00` and `2026-12-11T09:00:00`–`13:00:00` (Mindbody local times, no offset); staff 11 has an appointment `2026-12-10T10:00:00`–`11:00:00`; staff 12 an unavailability `2026-12-10T12:00:00`–`14:00:00`; `duration=60`. Tests: `it('answers the slots of the schedule fixture', …)` with `expect(body.availableDates).toEqual([...])` (write the expected array by running the current code once and reviewing it by hand: on 10 Dec 09:00 lists both, 09:30–10:30 only staff 12, 11:00 both, 11:30–13:30 only staff 11, 14:00–16:00 both, no 16:30; on 11 Dec 09:00–12:00 both), `it('falls back to bookable items when the schedule has nobody', …)`, `it('400s without serviceIds', …)`.
- [ ] **Step 2: Run it against today's code.** `npx vitest run src/app/api/mindbody/availability/route.test.ts`. Expected: PASS (it describes current behaviour).
- [ ] **Step 3: Write `slots.test.ts`.** `mergeTimeBlocks` merges overlapping and touching blocks and keeps gaps; `subtractBlockedPeriods` splits a 09:00–17:00 block around 10:00–11:00 into 09:00–10:00 and 11:00–17:00 and drops pieces under 15 minutes; `freeItemsFromSchedule` on the Step 1 fixture returns staff 11's free blocks 09:00–10:00 and 11:00–17:00 on 10 Dec and skips `Status: 'Cancelled'` appointments; `slotDaysFromItems` with `now` = `2026-12-10T15:20:00Z` (10:20 Panama) drops today's slots before 10:20 and keeps 11 Dec whole; with `rooms: { eligible: new Set(), busy: new Map() }` returns `[]`. Same `TZ = 'UTC'` line.
- [ ] **Step 4: Run it.** Expected: FAIL (module missing).
- [ ] **Step 5: Create `slots.ts` by moving the code** (functions above; no logic change), and make the route call `freeItemsFromSchedule` and `slotDaysFromItems` (passing `now: new Date()` and `rooms` only when `ROOMS_AWARE_AVAILABILITY`). The fallbacks keep using `subtractBlockedPeriods` and `staffBlockedPeriods` from the new return value.
- [ ] **Step 6: Run both test files.** Expected: PASS, the route test unchanged.
- [ ] **Step 7: Lint and types.** `npx eslint src/lib/booking/slots.ts src/app/api/mindbody/availability/route.ts && npx tsc --noEmit -p .` Expected: no new errors.
- [ ] **Step 8: Commit.** `git add src/lib/booking/slots.ts src/lib/booking/slots.test.ts src/app/api/mindbody/availability/route.ts src/app/api/mindbody/availability/route.test.ts && git commit -m "refactor(availability): free-time rule in src/lib/booking/slots.ts, route answer unchanged"`

---

### Task 2: Next free time per card, and its label

**Files:**
- Create: `src/lib/home/nextTimes.ts`, `src/lib/home/nextTimes.test.ts`

**Interfaces:**
- Consumes: `freeItemsFromSchedule`, `slotDaysFromItems`, `SlotDay` (Task 1); `qualifiedOnly` from `src/lib/bookingPanel/dateTimeStep.ts`; `AvailabilityDay` from `src/lib/bookingPanel/types.ts`.
- Produces:
  - `type NextTime = { date: string; time: string }` (`YYYY-MM-DD`, `HH:MM`, Panama)
  - `firstFreeSlot(days: AvailabilityDay[], qualifiedIds: readonly number[] | null, until?: string): NextTime | null`: earliest slot after `qualifiedOnly`; `until` inclusive.
  - `lookaheadDates(now: Date): { start: string; end: string }`: Panama today and today + 6.
  - `timeChipLabel(t: NextTime, now: Date, locale: 'es' | 'en'): string`: "Hoy 3:00 pm" / "Mañana 10:00 am" / "Jue 11 · 9:00 am"; en "Today 3:00 pm" / "Tomorrow 10:00 am" / "Thu 11 · 9:00 am". Days compared on the Panama calendar (UTC-5, no DST).
  - `export const HOME_TIMES_TAG = 'home-next-times'`
  - `interface NextTimesDeps { getStaff(locationId: number): Promise<{ Id: number; AppointmentTrn?: boolean }[]>; getScheduleItems(p: { locationIds: number[]; staffIds: number[]; startDate: string; endDate: string }): Promise<ScheduleStaff[]>; getOffered(locationId: number): Promise<{ id: number; minutes: number }[]>; getQualifiedIds(locationId: number, serviceIds: number[]): Promise<number[]>; now(): Date }`
  - `interface NextTimesInput { locationId: number; treatments: { id: number; minutes: number }[]; promotions: { id: string; serviceIds: number[]; fallbackMinutes: number | null; validUntil: string }[] }`
  - `interface NextTimesAnswer { locationId: number; at: string; offered: number[] | null; treatments: Record<string, NextTime | null>; promotions: Record<string, NextTime | null> }`
  - `computeNextTimes(deps: NextTimesDeps, input: NextTimesInput): Promise<NextTimesAnswer>`: staff and schedule read **once** (staff filtered as the route filters: `Id > 0 && AppointmentTrn !== false`); each card: `slotDaysFromItems(items, { durationMinutes: minutes, now })` → `AvailabilityDay[]` → `firstFreeSlot(days, qualified, until)`. `getStaff`/`getScheduleItems` errors propagate (the caller must not cache). `getQualifiedIds` error for one card → `null` qualified list for that card (the panel's rule). `getOffered` error → `offered: null`. **Minutes, as the panel counts them** (`panelTotals` = the sum of the treatments' lengths): a treatment's `minutes` when > 0, else its length in the spa's offered list (the panel fills a missing length from that list too); a promotion's minutes = the sum of its `serviceIds`' lengths in the offered list when every id is there with a length > 0, else `fallbackMinutes`. A card whose minutes stay unknown or ≤ 0 → `null`.

- [ ] **Step 1: Write the failing tests.** `timeChipLabel`: now `2026-12-10T19:00:00Z` (14:00 Panama) with `{date:'2026-12-10',time:'15:00'}` → `'Hoy 3:00 pm'`; `{date:'2026-12-11',time:'10:00'}` → `'Mañana 10:00 am'`; `{date:'2026-12-12',time:'09:00'}` → `'Sáb 12 · 9:00 am'`; en → `'Today 3:00 pm'`, `'Tomorrow 10:00 am'`, `'Sat 12 · 9:00 am'`; **Review Focus 1:** now `2026-12-11T04:30:00Z` (23:30 Panama on 10 Dec) with `{date:'2026-12-11',time:'09:00'}` → `'Mañana 9:00 am'`. `firstFreeSlot`: skips slots whose only staff is unqualified; `null` qualified keeps them; **Review Focus 2:** `until: '2026-12-10'` with the first slot on 11 Dec → `null`. `computeNextTimes` with fake deps: `getScheduleItems` called once for 3 cards; a promotion of ids 5 (60 min) and 6 (30 min) in the offered list is looked up with 90 minutes; with id 6 missing from the list it uses `fallbackMinutes`, and with that null it answers `null`; a treatment with `minutes: 0` takes its offered length; `getQualifiedIds` rejecting for one card leaves that card computed on all staff; `getOffered` rejecting → `offered: null`; `getScheduleItems` rejecting → the promise rejects. Top of file: `process.env.TZ = 'UTC'`.
- [ ] **Step 2: Run them.** `npx vitest run src/lib/home/nextTimes.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `src/lib/home/nextTimes.ts`** (signatures above). Short weekday names: es `Dom Lun Mar Mié Jue Vie Sáb`, en `Sun Mon Tue Wed Thu Fri Sat`; hour `h:mm am/pm`, lower case.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/home/nextTimes.ts src/lib/home/nextTimes.test.ts && git commit -m "feat(home): next free time per card and its chip label"`

---

### Task 3: The owner's picks in the database, and the strip's server lists

**Files:**
- Create: `supabase/migrations/20261209_home_strip.sql`, `supabase/checks/home_strip.sql`, `src/lib/home/strip.ts`, `src/lib/home/strip.test.ts`

**Interfaces:**
- Produces:
  - Migration: `alter table public.treatment_settings add column if not exists home_rank smallint null check (home_rank between 1 and 6), add column if not exists home_image_url text null;` a partial unique index on `home_rank` where not null; function `public.home_most_booked(p_since timestamp, p_limit int) returns table(session_type_id int, visits bigint)` counting `mb_appointments` with `start_datetime >= p_since` and `status not in ('Cancelled','LateCancelled','NoShow')`, grouped, ordered by visits desc, limited; `security invoker`; `revoke execute … from public, anon, authenticated; grant execute … to service_role`. Header comment: what it adds, that the owner runs it, that the admin's Mindbody sync (`src/app/api/admin/treatments/route.ts` upsert lists its columns explicitly) leaves both columns alone.
  - Check file: read-only SQL showing both columns exist, the function exists and who may execute it (pattern of `supabase/checks/*.sql`).
  - `export const HOME_STRIP_TAG = 'home-strip'`
  - `interface StripTreatment { id: number; name: string; durationMinutes: number; priceCents: number; photo: string | null; rank: number | null }`
  - `interface StripPromotion { id: string; titleEs: string; titleEn: string | null; priceCents: number; durationMinutes: number | null; photo: string | null; serviceIds: number[]; validUntil: string; bookableOnline: boolean }`
  - `categoryPhotoKey(category: string | null): 'category_body_treatments' | 'category_facial_treatments' | 'category_packages'`: `'Tratamientos Faciales'` → facial; `'Paquetes Deluxe'` → packages; everything else (`'Tratamientos Corporales'`, `'TAI'`, null) → body.
  - `pickStripTreatments(rows: (TreatmentRow & { home_rank: number | null; home_image_url: string | null })[], mostBookedIds: number[], photos: Record<string, string | undefined>): StripTreatment[]`: pure. Visible rows with a rank, in rank order, max 6; none → the visible rows of `mostBookedIds` in that order, max 6. Photo = `home_image_url` ?? the category photo. Price/duration as the menu shows them (`price` dollars → cents, `duration` minutes).
  - `getStripTreatments(): Promise<StripTreatment[]>`: `unstable_cache` (tags `[HOME_STRIP_TAG, TREATMENTS_TAG]`, revalidate 3600) reading visible `treatment_settings` with the two new columns and, only when no pick exists, `rpc('home_most_booked', { p_since: <now − 90 days, Panama local, as start_datetime is written>, p_limit: 20 })`; site photos via `getSiteImages`. Throws inside the cached reader on a read error (pattern of `readAllVisibleTreatments`); the exported function answers `[]` for that call. Before the migration runs, the select of the new columns fails: answer `[]` and log once.
  - `getStripPromotions(): Promise<StripPromotion[]>`: active promotions with `valid_until >=` Panama today, `sort_order` ascending (as `/api/promotions?active=true`), `bookableOnline = isPromoBookableOnline(row)`, `photo = image_url ??` the `category_promotions` site photo; `unstable_cache` tags `[HOME_STRIP_TAG]`, revalidate 300.

- [ ] **Step 1: Write the failing tests** for the pure parts. `categoryPhotoKey` per category above. `pickStripTreatments`: ranks 2,1 come out 1,2; a ranked row with `is_visible` false is absent (**Review Focus 3**) and the rest keep order; no ranked rows → most-booked order, invisible ids skipped, max 6; `home_image_url` beats the category photo; `price: 109` → `priceCents: 10900`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Write the migration and check file.** Verify the migration on PGlite in the scratchpad (no Docker here; stub `service_role`, `anon`, `authenticated` roles and the two tables' needed columns): it applies twice without error, the function counts only non-cancelled rows since `p_since`, and `anon` cannot execute it. Do not run it against Supabase.
- [ ] **Step 4: Implement `src/lib/home/strip.ts`.** The read selects only visible rows; `pickStripTreatments` still checks visibility (it is also fed by tests).
- [ ] **Step 5: Run the tests.** Expected: PASS.
- [ ] **Step 6: Commit.** `git add supabase/migrations/20261209_home_strip.sql supabase/checks/home_strip.sql src/lib/home/strip.ts src/lib/home/strip.test.ts && git commit -m "feat(home): picks columns, most-booked function, strip lists"`

---

### Task 4: `GET /api/home/next-times`

**Files:**
- Create: `src/app/api/home/next-times/route.ts`, `src/app/api/home/next-times/route.test.ts`
- Modify: `src/lib/nav.ts` (add `homeRedesign: false` to `FEATURES`, with a one-line comment pointing to the spec); `src/app/api/promotions/route.ts` and `src/app/api/promotions/route.test.ts` (a successful `POST`, `PUT` or `DELETE` calls `revalidateTag(HOME_STRIP_TAG, { expire: 0 })` and `revalidateTag(HOME_TIMES_TAG, { expire: 0 })`, so a promotion change reaches the strip at once, as the spec asks)

**Interfaces:**
- Consumes: `computeNextTimes`, `NextTimesAnswer`, `HOME_TIMES_TAG` (Task 2); `getStripTreatments`, `getStripPromotions`, `HOME_STRIP_TAG` (Task 3); `getStaff`, `getScheduleItems`, `getServices` from `src/lib/booking/mindbody.ts`; `getQualifiedStaff`, `BOOKABLE_LOCATION_IDS` from `src/lib/booking/qualifiedStaff.ts`; `PROGRAM_IDS` from `src/lib/booking/constants.ts`; `checkRateLimit`, `getClientIdentifier`, `RATE_LIMIT_STANDARD`.
- Produces: `GET ?locationId=1|2` → 200 `NextTimesAnswer`; 400 unknown spa; 404 when `!FEATURES.homeRedesign || !FEATURES.bookingPanel`; 429 rate limit; 503 `{ error }` when the lookup failed or `process.env.ROOMS_AWARE_AVAILABILITY === 'true'` (rooms-aware times are per treatment; the homepage shows none rather than times the panel may refuse; the setting is not set in production today).
- The cached reader: `unstable_cache(async (locationId: number) => computeNextTimes(deps, input), ['home-next-times'], { revalidate: 300, tags: [HOME_TIMES_TAG, HOME_STRIP_TAG] })`, where `input` is built inside from `getStripTreatments()` (`minutes = durationMinutes`) and the `bookableOnline` promotions (`serviceIds`, `fallbackMinutes = durationMinutes`, `validUntil`). Nothing from the request but `locationId` reaches it. `getOffered` = `getServices(locationId)` without `PROGRAM_IDS.ADICIONALES`, as `{ id: Id, minutes: Duration }` (the list the panel's spa step and length fill read, through `/api/mindbody/services?type=main`); `getQualifiedIds` = `getQualifiedStaff(locationId, ids).then(s => s.map(p => p.id))` (it caches 1 hour itself; more than 8 ids → `null`).
- Log on failure: one line, no client data: `console.error('home next-times failed:', locationId, message)`.

- [ ] **Step 1: Write the failing tests** (mock `@/lib/nav`, `@/lib/home/strip`, `@/lib/booking/mindbody`, `@/lib/booking/qualifiedStaff`, `next/cache` with an `unstable_cache` that calls through and records calls): 404 with either flag off and no Mindbody read; 400 for `locationId=3` and for missing; 200 shape for spa 1 with one treatment and one promotion; a WhatsApp-only promotion (`bookableOnline: false`) is not looked up; **Review Focus 4:** `getScheduleItems` rejecting → 503 and the next request calls Mindbody again (the cache wrapper got a thrown error, not a value); rooms env `'true'` → 503 without Mindbody reads. Promotions route: a successful `PUT` revalidates both tags; a failed one revalidates nothing.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the route and the flag.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/app/api/home/next-times/route.ts src/app/api/home/next-times/route.test.ts src/lib/nav.ts src/app/api/promotions/route.ts src/app/api/promotions/route.test.ts && git commit -m "feat(home): shared next-times lookup per spa, kept 5 minutes"`

---

### Task 5: `GET /api/home/again` ("Reservar de nuevo")

**Files:**
- Create: `src/app/api/home/again/route.ts`, `src/app/api/home/again/route.test.ts`
- Modify: `src/lib/booking/lastTherapist.ts`, `src/lib/booking/lastTherapist.test.ts` (create the test file if absent)

**Interfaces:**
- Consumes: `sessionClientId()` (`src/lib/portal/ownClient.ts`), `getQualifiedStaff`, `BOOKABLE_LOCATION_IDS`, and a new `getVisibleTreatmentById(id: number): Promise<TreatmentRow | null>` in `src/lib/treatments.ts` built on the existing cached read of visible treatments (add it here, with a test in `src/lib/treatments.test.ts`).
- Produces:
  - `lastVisitFor(supabase, clientId: number, locationId: number, now: Date): Promise<{ sessionTypeId: number; staffId: number | null; staffName: string | null } | null>`: same filters as `lastTherapistFor` but keeps rows with no staff and returns `session_type_id`; `lastTherapistFor` unchanged.
  - Route: `GET ?locationId=1|2` → `{ again: { treatment: { id, name, durationMinutes, priceCents }, staff: { id, name } | null } | null }`. 404 when either flag is off; 400 unknown spa; `{ again: null }` when not signed in, no past visit, or the treatment is not visible on the menu. `staff` is null when the therapist is not in `getQualifiedStaff(locationId, [id])` (or that read fails). Response header `Cache-Control: private, no-store`. Logs: Mindbody client id only.

- [ ] **Step 1: Write the failing tests.** `lastVisitFor` (fake supabase builder, as `lastTherapistFor`'s tests do): returns the latest non-cancelled past visit with `sessionTypeId`; `null` when none. Route: 404 flags; not signed in → `{again:null}` without a DB read; visible treatment + qualified therapist → both; unqualified therapist → `staff: null`; hidden treatment → `{again:null}`; header `private, no-store`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/app/api/home/again/route.ts src/app/api/home/again/route.test.ts src/lib/booking/lastTherapist.ts src/lib/booking/lastTherapist.test.ts src/lib/treatments.ts src/lib/treatments.test.ts && git commit -m "feat(home): Reservar de nuevo lookup for signed-in clients"`

---

### Task 6: Admin page "Inicio · Reserva directo"

**Files:**
- Create: `src/lib/home/homePicks.ts`, `src/lib/home/homePicks.test.ts`, `src/app/api/admin/home-strip/route.ts`, `src/app/api/admin/home-strip/route.test.ts`, `src/app/admin/inicio/page.tsx`
- Modify: `src/components/admin/adminNav.ts` (item `{ href: '/admin/inicio', label: 'Inicio · Reserva directo', icon: Home }` first in the "Sitio web" group)

**Interfaces:**
- Consumes: `requireAdmin()` (`src/lib/auth/require-admin.ts`), `HOME_STRIP_TAG`, `HOME_TIMES_TAG`, `TREATMENTS_TAG`; image upload `POST /api/admin/site-images/upload` with `key = home_strip_<mindbodyServiceId>` (a key with no `site_images` row just stores the file and returns `{ url }`).
- Produces:
  - `parseHomePicks(body: unknown): { ok: true; picks: { id: number; imageUrl: string | null }[] } | { ok: false; error: string }`: an array of at most 6, unique positive integer ids, `imageUrl` null or an `https://` URL on the Supabase storage host of `NEXT_PUBLIC_SUPABASE_URL`.
  - `GET /api/admin/home-strip` → `{ picks: { id, name, imageUrl }[], treatments: { id, name, category, durationMinutes, priceCents }[] }` (visible treatments for the search). `PUT` with `{ picks }` → clears `home_rank`/`home_image_url` on rows no longer picked, writes rank 1..n and image on the picked ones (ids must be visible treatments; else 400), then `revalidateTag` for the three tags with `{ expire: 0 }` (the pattern in `src/app/api/admin/treatments/route.ts`). Both require admin. Before the migration ran, GET answers 503 with "Falta correr la migración 20261209_home_strip.sql".
  - Page: search box over the treatments list, "Añadir" (disabled at 6), drag to reorder (reuse the drag pattern of `src/app/admin/tratamientos/page.tsx`), "Quitar", per pick a photo upload with a small card preview (photo, name, "{min} min · ${price}"), "Guardar". Copy in Spanish (admin is Spanish-only). A note under the title: "Hasta 6 tratamientos, en este orden. Sin selección, se muestran los más reservados."

- [ ] **Step 1: Write the failing tests.** `parseHomePicks`: 7 picks → error; duplicate id → error; `imageUrl` on another host → error; valid → picks in order. Route (mock `requireAdmin`, Supabase, `next/cache`): non-admin → the denial response; PUT with a hidden treatment id → 400 and no write; valid PUT → clears old ranks, writes 1..n, revalidates the three tags.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement validation, route, page, nav item.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Check the page in the built-in browser** on the dev server (the owner signs in himself in the pane; never his Chrome). Before the migration exists, confirm the 503 message shows. Do not save picks to production: saving writes the production database; that is the owner's step after his migration.
- [ ] **Step 6: Commit.** `git add src/lib/home/homePicks.ts src/lib/home/homePicks.test.ts src/app/api/admin/home-strip/route.ts src/app/api/admin/home-strip/route.test.ts src/app/admin/inicio/page.tsx src/components/admin/adminNav.ts && git commit -m "feat(admin): Inicio · Reserva directo picks page"`

---

### Task 7: Panel: opened from the homepage, and "that time was just taken"

**Files:**
- Modify: `src/lib/bookingPanel/store.ts`, `src/lib/bookingPanel/store.test.ts`, `src/lib/bookingPanel/dateTimeStep.ts`, `src/lib/bookingPanel/dateTimeStep.test.ts`, `src/components/bookingPanel/StepDateTime.tsx`

**Interfaces:**
- Produces:
  - `PanelEntry` gains `'home'`. `open()` keeps every current branch; `entry: 'home'` is recorded like the others (so `booking_start` carries `meta.entry = 'home'`).
  - A new store field `askedTime: { date: string; time: string } | null`, set by `open()` from `resume.date`/`resume.time` when `entry === 'home'`, else null; cleared by `setDate`, `setTime` and `close`.
  - `pickedTimeGone(view: TimeStepView, asked: { date: string; time: string } | null, loading: boolean): boolean`: true when not loading, `asked` is set, and the view shows `asked.date` without `asked.time` offered (or `asked.date` is not open).
  - `StepDateTime` shows, above the times, "Ese horario se acaba de ocupar. Elige otro." / "That time was just taken. Pick another." when `pickedTimeGone(...)`.

- [ ] **Step 1: Write the failing tests.** store: `open({ treatment, entry: 'home' })` → `entry 'home'`, step 1; `open({ resume: { choice, date: '2026-12-11', time: '10:00' }, entry: 'home' })` → step 4, `askedTime` set; the same with `entry: 'bag'` → `askedTime` null; `setTime('11:00')` clears it. `pickedTimeGone` (**Review Focus 5**): asked time absent from the shown day → true; present → false; loading → false; asked null → false.
- [ ] **Step 2: Run them.** `npx vitest run src/lib/bookingPanel/store.test.ts src/lib/bookingPanel/dateTimeStep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** (store field, helper, the line in `StepDateTime`).
- [ ] **Step 4: Run all panel tests.** `npx vitest run src/lib/bookingPanel`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/bookingPanel/store.ts src/lib/bookingPanel/store.test.ts src/lib/bookingPanel/dateTimeStep.ts src/lib/bookingPanel/dateTimeStep.test.ts src/components/bookingPanel/StepDateTime.tsx && git commit -m "feat(booking-panel): home entry and the just-taken time line"`

---

### Task 8: The "Reserva directo" strip

**Files:**
- Create: `src/lib/home/stripActions.ts`, `src/lib/home/stripActions.test.ts`, `src/components/home/BookDirectStrip.tsx`
- Modify: `src/lib/track-events.ts` (+ its test if one exists, else create `src/lib/track-events.test.ts`), `src/messages/es.json`, `src/messages/en.json` (new `home.strip` keys)

**Interfaces:**
- Consumes: `StripTreatment`, `StripPromotion` (Task 3); `NextTimesAnswer`, `NextTime`, `timeChipLabel` (Task 2); `OpenOptions`, `useBookingPanel` (Task 7, entry `'home'`); `panelTreatmentOf`, `loadPromotionForPanel` (`src/lib/bookingPanel/entryOptions.ts`); `KNOWN_SPAS`, `DEFAULT_SPA_ID`, `readRememberedSpa`, `rememberSpa` (`src/lib/bookingPanel/spas.ts`); `usePortalStore`, `selectIsAuthenticated`; `track`; `WhatsAppBookingLink`.
- Produces:
  - `openForCard(t: StripTreatment): OpenOptions` → `{ treatment: panelTreatmentOf({ Id: t.id, Name: t.name, Duration: t.durationMinutes, Price: t.priceCents / 100 }), entry: 'home' }`. The chip's spa is "already chosen" because the chip writes `rememberSpa`: the panel's spa step pre-marks the remembered spa (`StepSpa.tsx`), so no location goes in these options.
  - `openForTime(t: StripTreatment, spa: { id: number; name: string }, at: NextTime): OpenOptions` → `{ resume: { choice: { location: spa, treatments: [treatment], addons: [], staff: null }, date: at.date, time: at.time }, entry: 'home' }`.
  - `openForSeeTimes(t, spa): OpenOptions` → the same `resume` without date/time.
  - `openForPromotionTime(p: PanelPromotion, spa, at): OpenOptions` → `resume` with `treatments: p.treatments`, `promotion: { id, name, serviceIds, priceCents }`.
  - `openForAgain(a: { treatment; staff: { id: number; name: string } | null }, spa): OpenOptions` → `resume` with `staff: a.staff ? { ...a.staff, imageUrl: null } : null`, no date.
  - `reservarHref(locale: string, card: { kind: 'treatment'; id: number } | { kind: 'promotion'; id: string }): string` → `/${locale}/reservar?serviceId=` / `?promotionId=` (panel off).
  - `visibleCards<T extends { id: number }>(cards: T[], offered: number[] | null): T[]`: `offered` null → all.
  - `ALLOWED_EVENTS` gains `'home_strip_click'` and `'sticky_click'`.
  - `BookDirectStrip` (client): props `{ locale: string; treatments: StripTreatment[]; promotions: StripPromotion[]; panelOn: boolean }`. Section id `reserva-directo` and attribute `data-sticky-hide`. Spa chip (state from `readRememberedSpa() ?? DEFAULT_SPA_ID` after mount; changing it calls `rememberSpa`). Tabs "Tratamientos" / "Promociones" (the second only when `promotions.length > 0`). Times: when `panelOn`, `fetch('/api/home/next-times?locationId=')` per spa, answers kept in `timesBySpa[locationId]` (a late answer for another spa never shows on this one). Chip: placeholder of fixed width while loading; `timeChipLabel` when a time; "Ver horarios" when `null`; nothing when the request failed. "Reservar de nuevo" line: when `panelOn` and signed in, `fetch('/api/home/again?locationId=')`. Promotion taps: `loadPromotionForPanel` then open (as `PromotionBookingButton` does); WhatsApp-only promotions render `WhatsAppBookingLink` and no chip. Panel off: cards are links to `reservarHref`. Every tap: `track('home_strip_click', { locale, locationId, meta: { kind, tab, id, position } })` with `kind` in `card | time | again | whatsapp | see_times`. Under the cards: "Ver todo el menú →" (`/${locale}/menu`). Layout: rows as in the mockup on phones; a 2–3 column grid from `md`.
  - Copy (`home.strip`): `title` "Reserva directo" / "Book now", `treatments` "Tratamientos" / "Treatments", `promotions` "Promociones" / "Promotions", `seeTimes` "Ver horarios" / "See times", `again` "Reservar de nuevo" / "Book again", `with` "con" / "with", `menu` "Ver todo el menú" / "See the full menu", `minutes` "{n} min".

- [ ] **Step 1: Write the failing tests** for every `stripActions` builder (exact objects), `visibleCards`, and `ALLOWED_EVENTS.has('home_strip_click') && ALLOWED_EVENTS.has('sticky_click')`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `stripActions.ts`, the events, the copy, and `BookDirectStrip.tsx`.**
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/home/stripActions.ts src/lib/home/stripActions.test.ts src/components/home/BookDirectStrip.tsx src/lib/track-events.ts src/lib/track-events.test.ts src/messages/es.json src/messages/en.json && git commit -m "feat(home): Reserva directo strip"`

---

### Task 9: The new homepage order and the shorter heroes

**Files:**
- Create: `src/lib/home/currentGiftHero.ts`, `src/lib/home/currentGiftHero.test.ts`
- Modify: `src/app/[locale]/page.tsx`, `src/components/home/HeroSection.tsx`, `src/components/home/GiftHero.tsx`, `src/components/home/GiftingCouplesSection.tsx`, `src/messages/es.json`, `src/messages/en.json`

**Interfaces:**
- Consumes: `homeGiftHero` (unchanged), `BookDirectStrip` (Task 8), `getStripTreatments`, `getStripPromotions` (Task 3), `FEATURES.homeRedesign`, `FEATURES.bookingPanel`.
- Produces:
  - `currentGiftHero(now?: Date): Promise<{ season: GiftSeason; treatments: boolean } | null>`: exactly the inputs `page.tsx` passes to `homeGiftHero` today (lines ~49–60), moved here; `page.tsx` calls it in both layouts.
  - Both compact heroes carry the attribute `data-sticky-hide` (Task 10's bar stays hidden while they are on screen).
  - `HeroSection` prop `compact?: boolean`: compact = about 300 px tall on phones (`h-[300px] md:h-[55vh]`), keeps the photo's subject in view (`bg-[position:65%_center]`), "Mimosa Spa Retreat" line, title, `rating` node (new optional prop, `<RatingBadge tone="light" />` from the page), and a text link `home.hero.allTreatments` "Ver todos los tratamientos" / "See all treatments" to `/${locale}/menu` sending `hero_click { hero: 'booking', button: 'menu' }`; no buttons, no scroll arrow. Not compact = today's hero, untouched.
  - `GiftHero` prop `compact?: boolean`: compact = same height rule, season line, title, one gold "Regalar ahora" (`hero_click` `button: 'gift'`), rating; no "Reservar mi cita", no steps row. Not compact = today's.
  - `GiftingCouplesSection` prop `giftSteps?: string[]`: when given, the three numbered steps render under the Gift Cards tile (today's step markup from `GiftHero`).
  - `page.tsx` with `FEATURES.homeRedesign`: compact hero (gift or booking) → `BookDirectStrip` (`panelOn = FEATURES.bookingPanel`) → `ReviewsStrip` → categories → `GiftingCouplesSection` (with `giftSteps` in a gift season) → `FirstVisitBanner` → locations → `BookingCTA`. No `PromotionsPreview`. Without the flag: today's page exactly.

- [ ] **Step 1: Write the failing test** for `currentGiftHero`: with mocked `getShopSettings`, `isTilopayConfigured`, `isCheckoutEnabled`, `treatmentCardsEnabled` and `FEATURES`, it passes `homeGiftHero` the same object today's page builds (assert the call's argument), and returns its answer.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** `currentGiftHero`, the `compact` props, `giftSteps`, the page branch and the copy.
- [ ] **Step 4: Run it.** Expected: PASS. Then `npx tsc --noEmit -p .` and `npx eslint` on the changed files.
- [ ] **Step 5: Commit.** `git add src/lib/home/currentGiftHero.ts src/lib/home/currentGiftHero.test.ts "src/app/[locale]/page.tsx" src/components/home/HeroSection.tsx src/components/home/GiftHero.tsx src/components/home/GiftingCouplesSection.tsx src/messages/es.json src/messages/en.json && git commit -m "feat(home): redesigned order behind FEATURES.homeRedesign"`

---

### Task 10: Sticky button instead of the bottom menu

**Files:**
- Create: `src/lib/home/stickyBar.ts`, `src/lib/home/stickyBar.test.ts`, `src/components/layout/StickyBookBar.tsx`
- Modify: `src/app/[locale]/layout.tsx`, `src/components/layout/index.ts`, `src/messages/es.json`, `src/messages/en.json`

**Interfaces:**
- Consumes: `currentGiftHero` (Task 9), `HomeBookingButton`, `GIFT_SHOP_PATH` (`src/lib/nav.ts`), `useBookingPanel` (`isOpen`), `useBagStore` (`isOpen`), `track`.
- Produces:
  - `stickyHiddenOnPath(pathname: string): boolean`: true for `/{locale}/reservar…`, the gift shop (`/{locale}/giftcards` exactly, not `/{locale}/menu/giftcards`, the rule `MobileBottomNav` uses today), and `/{locale}/checkout…`.
  - `stickyVisible(s: { pathname: string; panelOpen: boolean; bagOpen: boolean; hideMarkerInView: boolean }): boolean`.
  - `StickyBookBar` (client, `lg:hidden`): props `{ locale: string; giftSeason: boolean }`. Watches every element with `data-sticky-hide` with one `IntersectionObserver` (re-scanned on route change); `hideMarkerInView` = any of them intersects. Bar: cream background, top border, safe-area bottom padding; gold full-width "Reservar"; with `giftSeason`, gold "Reservar" plus a quiet underlined "Regalar" link to the gift shop. On the homepage (`pathname === /{locale}`) "Reservar" scrolls smoothly to `#reserva-directo`; elsewhere it is a `HomeBookingButton`. Taps: `track('sticky_click', { locale, meta: { button: 'book' | 'gift', path } })`. Copy `stickyBar.book` "Reservar" / "Book", `stickyBar.gift` "Regalar" / "Gift".
  - Layout: `{FEATURES.homeRedesign ? <StickyBookBar locale={locale} giftSeason={!!gift} /> : <MobileBottomNav />}` with `gift = FEATURES.homeRedesign ? await currentGiftHero() : null`. `<main>` keeps `pb-20 lg:pb-0`. The compact heroes (Task 9) and the strip (Task 8) already carry `data-sticky-hide`. The floating `WhatsAppWidget` is not mounted anywhere today, so nothing else sits at the bottom of the screen.

- [ ] **Step 1: Write the failing tests.** `stickyHiddenOnPath`: `/es/reservar` true, `/es/reservar?serviceId=1` true, `/es/giftcards` true, `/es/menu/giftcards` false, `/en/checkout` true, `/es` false, `/es/menu/corporales` false. `stickyVisible`: false when the panel or the bag is open, false while a marker is in view, true otherwise on `/es/menu`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the rules, the bar, the layout switch, the markers and the copy.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.** `git add src/lib/home/stickyBar.ts src/lib/home/stickyBar.test.ts src/components/layout/StickyBookBar.tsx "src/app/[locale]/layout.tsx" src/components/layout/index.ts src/messages/es.json src/messages/en.json && git commit -m "feat(layout): sticky Reservar button instead of the bottom menu, behind FEATURES.homeRedesign"`

---

### Task 11: Whole check in the browser, and the owner's list

**Files:**
- Create: `docs/superpowers/plans/2026-12-09-homepage-redesign-owner-steps.md`

- [ ] **Step 1: Full suite.** `npm test`, `npx tsc --noEmit -p .`, `npx eslint .`. Expected: all pass; no new lint warnings in the touched files.
- [ ] **Step 2: Flags off.** On the dev server (reuse the root's running one, or port 3200 with a symlinked `.env.local` for an unlanded worktree), open `/es` at 375×812 and at desktop width in the built-in browser: the page and the bottom menu are today's. Screenshot.
- [ ] **Step 3: Flags on, locally only.** Turn `homeRedesign` and `bookingPanel` on in a local, uncommitted edit of `src/lib/nav.ts`. Check at 375×812: the first screen shows the compact hero and at least the first card with a time chip; spa chip switches times; Promociones tab; tapping a card and a time opens the panel as specified (go no further than step 4, never "Agregar a la bolsa" → checkout); the sticky bar appears after the hero, hides over the strip, hides with the panel and bag open; `/es/reservar`, `/es/giftcards`, `/es/checkout` have no bar. In gift season (today's live campaign) the hero shows only "Regalar ahora" and the bar shows "Regalar". Desktop: grid layout, no bar. Screenshots of each.
- [ ] **Step 4: Measure Mindbody calls.** With a temporary local counter (not committed) around the Mindbody fetch helper, request `/api/home/next-times?locationId=1` twice within 5 minutes: the first answer costs the staff + schedule + offered list + qualified-staff reads (report the number), the second costs none. Remove the counter.
- [ ] **Step 5: Revert the local flag edit.** `git diff src/lib/nav.ts` shows nothing but the committed `homeRedesign: false`.
- [ ] **Step 6: Write the owner's steps** in the new file: run `supabase/migrations/20261209_home_strip.sql` in the Supabase SQL editor, then `supabase/checks/home_strip.sql`; pick up to 6 treatments in `/admin/inicio` (works with the switch off); when he says, a release turns `homeRedesign` on; times appear when the booking panel is turned on; compare phone `booking_start` four weeks before and after (`web_events.device = 'mobile'`); the measured Mindbody calls per refresh.
- [ ] **Step 7: Commit.** `git add docs/superpowers/plans/2026-12-09-homepage-redesign-owner-steps.md && git commit -m "docs(home): owner steps for the redesign"`
