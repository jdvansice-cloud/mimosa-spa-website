# Couples Booking in the Booking Panel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two people book side-by-side treatments in the booking panel (a "Para mí / Para dos" switch on step 1), paid at the spa, booked as two Mindbody appointments made together or not at all.

**Architecture:** Couples is a fourth panel mode. The booker's treatment sits where a single booking's does (`treatments = [mine]`); the companion's is a separate field all the way down (panel state → bag → reserve body → booking route), because the same treatment for both is the common case and the code assumes an id never repeats. One pure pairing rule (`src/lib/booking/couples.ts`) is used by the panel to filter times and by the booking route to choose therapists. The booking route's couples path lives in its own module with injected Mindbody calls; the single-booking path is not touched except for one refusal.

**Tech Stack:** Next.js 16.3 App Router, React 19, TypeScript, zustand, Supabase (service role on the server), Mindbody API, vitest (node environment).

**Spec:** `docs/superpowers/specs/2026-12-09-couples-in-booking-panel-design.md` (approved 2026-12-09). Section numbers below (§) are that document's.

**Workspace:** a worktree `.worktrees/couples-booking`, branch `feat/couples-booking`, cut from the tip of `feat/wati-ai-receptionist`. Run `npm ci` there first (the tracked `node_modules` is stale).

## Global Constraints

- The site must run correctly **before** the migration is run: a read or write that fails because `treatment_settings.couples_enabled` is missing means "no treatment is ticked" (PostgREST codes `42703` and `PGRST204`), never an error on a single booking or on the admin's save.
- Migrations and SQL are run by the owner by hand. Do not run them, and do not write to the live database from tests or scripts.
- No real booking, payment, cancellation or WhatsApp send: every Mindbody, WATI and mail call is stubbed in tests; browser checks stop before "Reservar".
- The server log names a client by Mindbody id only. The companion's name is never logged, never written to a `bookings` column, never kept in the bag (`localStorage`).
- A single booking must show, cost and book exactly what it does today. Existing tests are not weakened to make room.
- Copy lives inline in the panel and checkout components as they do today (`en ? '…' : '…'`); a component that already reads `src/messages/*.json` keeps doing so. Every new string exists in Spanish and English. No emoji in the interface (lucide `Heart` for the switch); the WhatsApp text keeps its existing "💑".
- Exact strings (ES / EN):
  - switch: "Para mí" / "For me", "Para dos" / "For two"; group label "¿Para quién es la cita?" / "Who is the appointment for?"
  - couples screen: heading "Para dos" / "For two"; sub "¿Cuánto quieren que dure su sesión?" / "How long would you like your session to be?"; tiles "60 min", "90 min"
  - pickers: "Para ti" / "For you"; "Para tu acompañante" / "For your companion"; "El mismo que yo" / "Same as mine"
  - footer left: "60 min · para dos" / "60 min · for two"
  - "Dos terapeutas del equipo" / "Two therapists from our team"
  - "Cita en pareja" / "Couples appointment"
  - field: "Nombre de tu acompañante" / "Your companion's name"; placeholder "Ej. María" / "E.g. María"; error "Escribe el nombre de tu acompañante" / "Enter your companion's name"
  - "La cita en pareja se paga en el spa." / "A couples appointment is paid at the spa."
  - "Ese horario ya no está disponible para dos. Elige otro horario." / "That time is no longer available for two. Choose another time."
  - "¡Cita en pareja confirmada!" / "Couples appointment confirmed!"; "{booker} y {companion}" / "{booker} and {companion}" (booker's first name; "Tú" / "You" when not known)
  - stale couples appointment: "Esta cita en pareja ya no está disponible así. Cámbiala desde tu bolsa." / "This couples appointment is no longer available as chosen. Change it from your bag."
  - WhatsApp services text: "💑 Cita en pareja con {companion}: {A} + {B}"
  - replacement refused: "Para cambiar una cita en pareja, escríbenos por WhatsApp"
- Next.js 16.3: read the matching page in `node_modules/next/dist/docs/` before writing framework code.
- Never `git add` `.next/`, `node_modules/`, `.claude/launch.json`, `.superpowers/`, `.env.local`; add by explicit path. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. No push.
- Checks for every task: `npx vitest run <the task's test files>`, then `npx tsc --noEmit` and `npx eslint <changed files>` clean.

## Review Focus

1. **The same treatment for both** (the common case): the total is twice the price, the length is counted once, nothing is deduplicated away, no list is keyed by treatment id alone. Tests: Task 4 (`sessionPrice`, `sessionMinutes`), Task 5 (store), Task 7 (`couplesDays` with `ableA === ableB`).
2. **Migration not run:** single bookings, the panel and the admin save behave as today; couples is simply absent. Tests: Task 2 (`couplesTreatmentIds`), Task 3 (`saveTreatmentSettings`), Task 9 (reserve refuses, nothing asked of Mindbody).
3. **The second appointment fails after the first was made:** the first is removed; if it cannot be, its id is recorded and logged. Tests: Task 10 (`bookCouple` and the route).
4. **A couples appointment gone stale in the bag** (treatment unticked, length changed in Mindbody): the reservation is refused with the plain message and the bag keeps the appointment. Tests: Task 9 (route), Task 8 (`reserveOutcome`).
5. **A name that is not a name** (empty, spaces, digits, emoji, 61 characters, a line break): refused in the browser and again on the server; never in a log line. Tests: Task 1 (`companionNameOk`), Task 9, Task 10 (log capture).

---

### Task 1: The couples rules (pure)

**Files:**
- Create: `src/lib/booking/couples.ts`, `src/lib/booking/couples.test.ts`
- Modify: `src/lib/booking/notes.ts`; Test: `src/lib/booking/notes.test.ts` (create if absent)

**Interfaces — Produces:**

```ts
// src/lib/booking/couples.ts
export const COUPLES_LENGTHS = [60, 90] as const
export type CouplesLength = (typeof COUPLES_LENGTHS)[number]
export type Seat = 'booker' | 'companion'
export const MAX_PAIR_ATTEMPTS = 3
export function isCouplesLength(n: unknown): n is CouplesLength
/** Ordered pairs [a, b]: a free and able to do A, b free and able to do B, a !== b. Order: `free`'s order for a, then for b. */
export function couplePairs(free: readonly number[], ableA: readonly number[], ableB: readonly number[]): Array<[number, number]>
/** The pairs that use none of the refused therapists, in either seat. */
export function pairsWithout(pairs: ReadonlyArray<[number, number]>, refused: ReadonlySet<number>): Array<[number, number]>
/** Trimmed, inner whitespace collapsed to one space; 1–60 chars of letters (any language, with marks), space, ' ’ - . and at least one letter. Else null. */
export function companionNameOk(raw: unknown): string | null
export interface PairRowLike {
  confirmation_number: string | null
  is_couples: boolean | null
  mindbody_appointment_ids: Array<number | string> | null
  services: unknown
}
/** Both appointment ids of a pair the site made (§7), else null. */
export function sitePairIds(row: PairRowLike | null | undefined): [number, number] | null

// src/lib/booking/notes.ts — new optional field
buildAppointmentNotes({ …, couples?: { seat: Seat; companionName: string; bookerFirstName: string } })
```

- [ ] **Step 1: Write the failing tests** (`couples.test.ts`)

```ts
expect(couplePairs([1, 2, 3], [1, 2], [2, 3])).toEqual([[1, 2], [1, 3], [2, 3]])
expect(couplePairs([5], [5], [5])).toEqual([])                    // one person cannot take both seats
expect(couplePairs([1, 2], [1, 2], [1, 2])).toEqual([[1, 2], [2, 1]]) // same treatment both sides
expect(couplePairs([1, 1, 2], [1], [2])).toEqual([[1, 2]])        // a repeated id counts once
expect(couplePairs([], [1], [2])).toEqual([])
expect(pairsWithout([[1, 2], [1, 3], [2, 3]], new Set([1]))).toEqual([[2, 3]])
expect(pairsWithout([[1, 2], [2, 1]], new Set([2]))).toEqual([])  // refused in either seat

expect(companionNameOk('  María   José ')).toBe('María José')
expect(companionNameOk("O'Neil-Smith Jr.")).toBe("O'Neil-Smith Jr.")
expect(companionNameOk('Ana\nBeatriz')).toBe('Ana Beatriz')
expect(companionNameOk('a'.repeat(60))).toBe('a'.repeat(60))
for (const bad of ['', '   ', 'Ana3', '😀', 'a'.repeat(61), '-.', null, 12, 'Ana <b>']) expect(companionNameOk(bad)).toBeNull()

const pair = { confirmation_number: 'MIM-ABC', is_couples: true, mindbody_appointment_ids: ['11', 12],
  services: [{ sessionTypeId: 1, seat: 'booker' }, { sessionTypeId: 1, seat: 'companion' }] }
expect(sitePairIds(pair)).toEqual([11, 12])
expect(sitePairIds({ ...pair, confirmation_number: 'MB-123' })).toBeNull()        // the sync cron's row
expect(sitePairIds({ ...pair, is_couples: false })).toBeNull()
expect(sitePairIds({ ...pair, mindbody_appointment_ids: [11, 12, 13] })).toBeNull()
expect(sitePairIds({ ...pair, services: [{ sessionTypeId: 1 }, { sessionTypeId: 2 }] })).toBeNull() // no seats: a Parejas-program booking or an older row
expect(sitePairIds({ ...pair, services: null })).toBeNull()
expect(sitePairIds(null)).toBeNull()
```

`notes.test.ts`:

```ts
const c = { companionName: 'María', bookerFirstName: 'Juan' }
expect(buildAppointmentNotes({ isPromoService: false, couples: { seat: 'booker', ...c } }))
  .toBe('Reservado en línea | Cita en pareja con María')
expect(buildAppointmentNotes({ isPromoService: false, giftCode: 'MO000023', couples: { seat: 'companion', ...c } }))
  .toBe('Reservado en línea | Gift card: MO000023 | Acompañante: María · cita en pareja de Juan')
expect(buildAppointmentNotes({ isPromoService: false, couples: { seat: 'companion', companionName: 'María', bookerFirstName: '' } }))
  .toBe('Reservado en línea | Acompañante: María · cita en pareja')
expect(buildAppointmentNotes({ isPromoService: false })).toBe('Reservado en línea')   // unchanged
```

- [ ] **Step 2: Run** `npx vitest run src/lib/booking/couples.test.ts src/lib/booking/notes.test.ts` — FAIL (module / field missing).
- [ ] **Step 3: Implement** the functions above; the couples part is always the last part of a note.
- [ ] **Step 4: Run** the same command — PASS; then the Global checks.
- [ ] **Step 5: Commit** `feat(couples): pairing rule, companion name rule, pair-row recognition, couples notes`.

---

### Task 2: Which treatments are for two (migration file, read, route)

**Files:**
- Create: `supabase/migrations/20261210_couples_enabled.sql`, `supabase/checks/couples_enabled.sql`
- Create: `src/lib/booking/couplesSettings.ts`, `src/lib/booking/couplesSettings.test.ts`
- Create: `src/app/api/booking/couples-treatments/route.ts`, `route.test.ts` (model both on `src/app/api/booking/promotions/route.ts` and its test)

**Interfaces — Produces:**

```ts
// couplesSettings.ts
export function isMissingColumn(error: { code?: string | null } | null | undefined): boolean // '42703' | 'PGRST204'
/** The ticked treatments' Mindbody ids. [] when the column does not exist yet; throws on any other read error. */
export async function couplesTreatmentIds(supabase: SupabaseClient): Promise<number[]>
// GET /api/booking/couples-treatments -> 200 { ids: number[] } | 404 (panel off) | 503 { error }
```

Migration (the whole file):

```sql
-- Treatments the owner offers for two in the booking panel ("Disponible en pareja").
alter table public.treatment_settings
  add column if not exists couples_enabled boolean not null default false;
```

`supabase/checks/couples_enabled.sql`: one read-only query giving whether the column exists and how many rows are ticked.

- [ ] **Step 1: Write the failing tests.** `couplesSettings.test.ts` with a hand-made supabase stand-in (`from().select().eq()` resolving `{ data, error }`):

```ts
expect(isMissingColumn({ code: '42703' })).toBe(true)
expect(isMissingColumn({ code: 'PGRST204' })).toBe(true)
expect(isMissingColumn({ code: '57014' })).toBe(false)
expect(isMissingColumn(null)).toBe(false)
// rows [{ mindbody_service_id: 12 }, { mindbody_service_id: '34' }] -> [12, 34]
// error { code: '42703' } -> []
// error { code: '57014', message: 'timeout' } -> rejects
```

Route test: 200 `{ ids: [12, 34] }`; `[]` with the column missing; 503 when the read throws; 404 when `FEATURES.bookingPanel` is false.

- [ ] **Step 2: Run** the two test files — FAIL.
- [ ] **Step 3: Implement.** The read is `select('mindbody_service_id').eq('couples_enabled', true)` on `treatment_settings` with the service-role client the promotions route uses.
- [ ] **Step 4: Run** — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(couples): the ticked treatments, readable before the migration exists`.

---

### Task 3: The admin switch "Disponible en pareja"

**Files:**
- Modify: `src/lib/booking/couplesSettings.ts` (+ test), `src/app/api/admin/treatments/route.ts` (GET merge ~100–124, POST upsert ~187–215), `src/app/admin/tratamientos/page.tsx`

**Interfaces:**
- Consumes: `isMissingColumn`, `COUPLES_LENGTHS`.
- Produces:

```ts
/** The admin's one save. Writes every row with couples_enabled; when the database says the column is missing, writes them again without it. */
export async function saveTreatmentSettings(
  supabase: SupabaseClient,
  rows: Array<Record<string, unknown> & { mindbody_service_id: number; couples_enabled?: boolean }>,
): Promise<{ data: unknown[] | null; error: { message: string } | null; couplesPending: boolean }>
```

- [ ] **Step 1: Write the failing tests** (stand-in recording each `upsert` payload):

```ts
// column present: one upsert, payload rows carry couples_enabled, couplesPending false
// first upsert answers { error: { code: 'PGRST204' } }: a second upsert whose rows have no couples_enabled key; result error null, couplesPending true
// first upsert answers { error: { code: '23505', message: 'x' } }: no second upsert; error returned; couplesPending false
```

- [ ] **Step 2: Run** `npx vitest run src/lib/booking/couplesSettings.test.ts` — FAIL.
- [ ] **Step 3: Implement** `saveTreatmentSettings` (same `onConflict: 'mindbody_service_id'`, `ignoreDuplicates: false`, `.select()` as today).
- [ ] **Step 4: Route.** GET: each merged treatment gains `couples_enabled: existingSetting?.couples_enabled ?? false` (the existing `select('*')` already tolerates the missing column). POST: `upsertData` rows gain `couples_enabled: !!t.couples_enabled` and go through `saveTreatmentSettings`; the JSON answer gains `couplesPending`.
- [ ] **Step 5: Page.** A toggle beside the "widget" one, same button pattern (`coupleBtn`, lucide `Heart`, `title` "Disponible en pareja", `aria-label` "Ofrecer {name} en pareja" / "Quitar {name} de pareja"), enabled only for a treatment that is online-bookable and lasts 60 or 90 minutes (otherwise the muted placeholder the widget column uses). After a save answered with `couplesPending: true`, show beside the save result: "Lo demás se guardó. «Disponible en pareja» necesita la migración 20261210_couples_enabled.sql." and put the couples switches back to off.
- [ ] **Step 6: Run** the test file — PASS; Global checks.
- [ ] **Step 7: Commit** `feat(admin): "Disponible en pareja" per treatment; the save never fails for the missing column`.

---

### Task 4: The bag's couples appointment

**Files:**
- Modify: `src/lib/bag/store.ts` (`BagSession`), `src/lib/bag/appointmentPrice.ts`, `src/lib/bookingPanel/types.ts`, `toBagSession.ts`, `bagLine.ts`, `appointmentView.ts`, `appointmentConflict.ts`, `afterReserve.ts`
- Modify: `src/components/bag/BagDrawer.tsx` (the appointment's list ~231), `src/components/bookingPanel/AppointmentConflictDialog.tsx`
- Tests: the `*.test.ts` beside each lib file above

**Interfaces — Produces:**

```ts
// bag/store.ts
export interface BagSession { /* … */ couples?: { companionService: BagService } }
// bag/appointmentPrice.ts
/** Every service of the appointment: `services`, then the companion's. */
export function sessionServices(s: Pick<BagSession, 'services' | 'couples'>): BagService[]
/** Couples: the booker's treatment's minutes, once. Otherwise the sum. null when a length is not known. */
export function sessionMinutes(s: Pick<BagSession, 'services' | 'couples'>): number | null
// sessionPrice(s): its `items` and `subtotalCents` include the companion's service (Pick gains 'couples')
// bookingPanel/types.ts
export interface PanelChoice { /* … */ couples?: { companion: PanelTreatment } }
// toBagSession(c, slotStaffIds): with c.couples -> services [c.treatments[0]], couples.companionService, no staffId, staffRequested false
// fromBagSession(s): with s.couples -> choice.couples.companion; choice.staff null
// bagLine.ts: BagLineView gains `couples: boolean`; title = both names joined ' + '; minutes = sessionMinutes
// appointmentView.ts: AppointmentView gains `couples: boolean`; treatments = [booker's name, companion's name]
// appointmentConflict.ts
/** "Añadir a esa cita" makes sense only between two single appointments. */
export function canAddToAppointment(existing: Pick<BagSession, 'couples'>, incoming: Pick<BagSession, 'couples'>): boolean
// conflictMessage: names both treatments of a couples appointment
// afterReserve.ts: BookedRecord gains `companionName?: string`; bookedRecord(confirmationNumber, session, now, companionName?); parseBooked keeps it only when it is a string
// AppointmentConflictDialog: `onAdd` becomes optional; without it the "Añadir a esa cita" button is not rendered
```

- [ ] **Step 1: Write the failing tests** (values: Mimosa Relax 60 = id 101, 7900 cents, 60 min; Piedras Calientes 60 = id 102, 8900 cents, 60 min):

```ts
const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
const same = { locationId: 1, locationName: 'Costa del Este', startDateTime: '2030-01-10T10:00:00', services: [relax], couples: { companionService: relax } }
expect(sessionPrice(same).subtotalCents).toBe(15800)          // the same treatment twice
expect(sessionPrice(same).items).toHaveLength(2)
expect(sessionMinutes(same)).toBe(60)                          // not 120
expect(sessionServices(same)).toHaveLength(2)
expect(sessionPrice({ ...same, couples: undefined }).subtotalCents).toBe(7900) // a single appointment is unchanged
expect(bagLineView(same, 'es', new Date('2030-01-01')).couples).toBe(true)
expect(bagLineView(same, 'es', new Date('2030-01-01')).minutes).toBe(60)
expect(appointmentView(same, 'es').treatments).toEqual(['Mimosa Relax - 60 min', 'Mimosa Relax - 60 min'])
// round trip: fromBagSession(toBagSession(choiceWithCouples, [7, 8])) gives the same treatments, couples.companion and staff null;
//   toBagSession(...).staffId is undefined and staffRequested is false
// a bag saved before this build (no `couples`): fromBagSession(...).choice.couples is undefined
expect(canAddToAppointment({}, {})).toBe(true)
expect(canAddToAppointment({ couples: same.couples }, {})).toBe(false)
expect(canAddToAppointment({}, { couples: same.couples })).toBe(false)
// parseBooked keeps companionName 'María'; drops companionName 42
```

- [ ] **Step 2: Run** the touched test files — FAIL.
- [ ] **Step 3: Implement** the lib changes.
- [ ] **Step 4: Components.** `BagDrawer`: for `couples`, a "Cita en pareja" label above the line, the two treatments listed with an index key (never the treatment id), the length once, "Dos terapeutas del equipo" where the therapist shows. `AppointmentConflictDialog`: optional `onAdd`.
- [ ] **Step 5: Run** — PASS; `npx vitest run src/lib/bag src/lib/bookingPanel` all green; Global checks.
- [ ] **Step 6: Commit** `feat(couples): the bag holds an appointment for two (companion's treatment kept apart)`.

---

### Task 5: The panel's couples state

**Files:**
- Modify: `src/lib/bookingPanel/store.ts`, `src/lib/bookingPanel/store.test.ts`
- Create: `src/lib/bookingPanel/couplesStep.ts`, `couplesStep.test.ts`

**Interfaces:**
- Consumes: `PanelChoice.couples` (Task 4), `CouplesLength`, `isCouplesLength` (Task 1).
- Produces:

```ts
// store.ts
export type PanelMode = 'book' | 'promotion' | 'reschedule' | 'couples'
interface OpenOptions { /* … */ couples?: { treatment?: PanelTreatment } }   // the /reservar?couples=1 entry
// state (in `fresh`): couplesMinutes: CouplesLength | null; companion: PanelTreatment | null; companionSame: boolean
// state (NOT in `fresh`, like rescheduleSending): couplesUnlocked: boolean — set true by open({ couples }), never reset
setParty(party: 'one' | 'two', eligible: readonly PanelTreatment[]): void
setCouplesMinutes(m: CouplesLength): void
pickMine(t: PanelTreatment): void
pickCompanion(t: PanelTreatment | 'same'): void
// couplesStep.ts
export function panelStepNumber(mode: PanelMode, step: PanelStep): { n: number; of: number } // couples: 1→1, 2→2, 4→3 of 3; otherwise step of 4
```

Rules:
- `setParty` does nothing in `promotion` or `reschedule` mode, and nothing when the party is already that one. Otherwise it clears treatments, add-ons, promotion, staff, staffMode, date, time, notice, askedTime and the three couples fields, and sets `mode` to `'couples'` or `'book'`. One kindness when going to `'two'`: if exactly one treatment was chosen, no add-on, and `eligible` contains its id, it stays as `treatments[0]` with `couplesMinutes` = its minutes.
- `setCouplesMinutes` clears `treatments`, `companion`, `companionSame`, `date`, `time`.
- `pickMine(t)`: `treatments = [t]`; when `companionSame`, `companion = t`; clears `date`, `time`.
- `pickCompanion('same')`: `companionSame = true`, `companion = treatments[0] ?? null`; `pickCompanion(t)`: `companionSame = false`, `companion = t`; both clear `date`, `time`.
- `next` / `back` in couples mode skip step 3 (2 → 4, 4 → 2).
- `choice()` in couples mode needs `companion`; it returns `treatments: [mine]`, `addons: []`, `staff: null`, `couples: { companion }`.
- `open({ couples })`: mode `'couples'`, step 1, `couplesUnlocked: true`; with a `treatment` whose minutes are 60 or 90: `treatments = [t]`, `companion = t`, `companionSame = true`, `couplesMinutes` set.
- `open({ resume })` with `choice.couples`: mode `'couples'`, step 4, `companion`, `couplesMinutes` from `treatments[0].durationMinutes`, `companionSame = companion.id === treatments[0].id`.
- `setLength`, `addTreatment`, `removeTreatment`, `toggleAddon`, `setStaffMode`, `setStaff` do nothing in couples mode.

- [ ] **Step 1: Write the failing tests** in `store.test.ts` (one `it` per rule above; names as the rules) and `couplesStep.test.ts`:

```ts
expect(panelStepNumber('couples', 4)).toEqual({ n: 3, of: 3 })
expect(panelStepNumber('couples', 2)).toEqual({ n: 2, of: 3 })
expect(panelStepNumber('book', 3)).toEqual({ n: 3, of: 4 })
expect(panelStepNumber('reschedule', 4)).toEqual({ n: 4, of: 4 })
```

Key store assertions: after `setParty('two', [relax60])` from a panel holding `[relax60]` → `mode 'couples'`, `treatments [relax60]`, `couplesMinutes 60`; from a panel holding `[relax60]` plus an add-on → everything empty; `pickMine(a)`, `pickCompanion('same')`, `pickMine(b)` → `companion` is `b`; `setCouplesMinutes(90)` → `treatments []`, `companion null`; step 2 `next()` → 4, `back()` → 2; `choice()` null until `companion`, date and time are set, then `couples.companion.id` equals the pick; `open({ entry: 'menu' })` after `open({ couples: {} })` keeps `couplesUnlocked` true; `setParty('two', …)` in promotion mode changes nothing.

- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/store.test.ts src/lib/bookingPanel/couplesStep.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS (every existing store test still green); Global checks.
- [ ] **Step 5: Commit** `feat(couples): panel state for two (mode, length, one treatment each, three steps)`.

---

### Task 6: Step 1 — the switch and the couples screen

**Files:**
- Modify: `src/lib/nav.ts` (`FEATURES`), `src/lib/bookingPanel/couplesStep.ts` (+ test), `src/components/bookingPanel/usePanelData.ts`, `PanelFrame.tsx`, `BookingPanel.tsx`, `StepTreatment.tsx`
- Create: `src/components/bookingPanel/PartySwitch.tsx`, `src/components/bookingPanel/StepCouples.tsx`

**Interfaces:**
- Consumes: Task 5 store, `GET /api/booking/couples-treatments` (Task 2), `ServiceRow`, `useServices`, `usdWhole`.
- Produces:

```ts
// nav.ts
couplesBooking: false,   // "Para mí / Para dos" in the booking panel (spec 2026-12-09 couples). /reservar?couples=1 works with it off.
// couplesStep.ts
/** Main treatments (not add-ons) of exactly 60 or 90 minutes whose id is ticked. */
export function couplesEligible(main: readonly ServiceRow[], tickedIds: readonly number[]): ServiceRow[]
export function couplesLengths(eligible: readonly ServiceRow[]): CouplesLength[]          // ascending, only lengths that have a treatment
export function couplesTotals(mine: PanelTreatment | null, companion: PanelTreatment | null): { minutes: number; priceCents: number } | null
/** The switch shows in book or couples mode, when the flag is on or the deep link unlocked it, and something is eligible. */
export function couplesOffered(i: { flag: boolean; unlocked: boolean; mode: PanelMode; eligibleCount: number }): boolean
// usePanelData.ts
export function useCouplesTreatments(wanted: boolean): Resource<number[]> | undefined    // cache key 'couples'; modelled on usePromotions
// PanelFrame: new optional prop `of?: number` (default 4) — "Paso {step} de {of}", bar width step / of
```

- [ ] **Step 1: Write the failing tests** (`couplesStep.test.ts`):

```ts
const rows = [row(101, 60), row(102, 60), row(103, 90), row(104, 75), { ...row(105, 60), isAddon: true }]
expect(couplesEligible(rows, [101, 103, 104, 105]).map((r) => r.id)).toEqual([101, 103])   // 104 is 75 min, 105 an add-on
expect(couplesLengths(couplesEligible(rows, [103]))).toEqual([90])
expect(couplesLengths([])).toEqual([])
expect(couplesTotals(t(101, 60, 7900), t(101, 60, 7900))).toEqual({ minutes: 60, priceCents: 15800 })
expect(couplesTotals(t(101, 60, 7900), null)).toBeNull()
expect(couplesOffered({ flag: false, unlocked: false, mode: 'book', eligibleCount: 3 })).toBe(false)
expect(couplesOffered({ flag: false, unlocked: true, mode: 'book', eligibleCount: 3 })).toBe(true)
expect(couplesOffered({ flag: true, unlocked: false, mode: 'couples', eligibleCount: 3 })).toBe(true)
expect(couplesOffered({ flag: true, unlocked: false, mode: 'book', eligibleCount: 0 })).toBe(false)
expect(couplesOffered({ flag: true, unlocked: true, mode: 'promotion', eligibleCount: 3 })).toBe(false)
expect(couplesOffered({ flag: true, unlocked: true, mode: 'reschedule', eligibleCount: 3 })).toBe(false)
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the pure functions, the hook and the flag.
- [ ] **Step 4: `PartySwitch`** `({ locale, eligible })`: a two-button group (`role="group"`, the group label, `aria-pressed`), calling `setParty`. It renders nothing unless `couplesOffered(...)`. `useCouplesTreatments` is asked only when the flag is on or `couplesUnlocked`.
- [ ] **Step 5: `StepCouples`** (§6.2): `PanelHeading` "Para dos" with the sub; `PartySwitch`; the length tiles (`couplesLengths`; a single length is chosen on mount through `setCouplesMinutes`); after a length, the two single-choice lists of that length's eligible treatments ("name · $79", `aria-pressed`, list items keyed by `${seat}-${id}`), the second starting with "El mismo que yo" (disabled until "Para ti" is chosen); `PanelFooter` with `summary` from `couplesTotals` (left "60 min · para dos", right `${usdWhole(priceCents)} + ITBMS`) and `nextDisabled` until both are chosen. While the services or ticked ids load, the step's existing loading look; if either failed, its existing error with retry.
- [ ] **Step 6: Wire.** `StepTreatment` renders `<PartySwitch>` under its heading. `BookingPanel` renders `StepCouples` instead of `StepTreatment` at step 1 in couples mode, never renders `StepTherapist` in couples mode, passes `panelStepNumber`'s `n` and `of` to `PanelFrame`, and adds `mode: 'couples'` to the meta of the step events (services = both treatments' names) in couples mode.
- [ ] **Step 7: Run** `npx vitest run src/lib/bookingPanel src/components/bookingPanel` — PASS; Global checks.
- [ ] **Step 8: Commit** `feat(couples): "Para mí / Para dos" and the couples screen in step 1 (hidden behind couplesBooking)`.

---

### Task 7: Spa and day-and-time steps for two

**Files:**
- Modify: `src/lib/bookingPanel/couplesStep.ts` (+ test), `src/lib/bookingPanel/dateTimeStep.ts` (+ test), `src/components/bookingPanel/StepSpa.tsx`, `StepDateTime.tsx`

**Interfaces:**
- Consumes: `couplePairs` (Task 1), `useTherapists`, `useAvailabilityWeek`, `toBagSession` (Task 4), `canAddToAppointment` (Task 4).
- Produces:

```ts
/** Only the times with at least one pair (§8.1). A day left without times goes. Slots keep their availableStaffIds. */
export function couplesDays(days: AvailabilityDay[], ableA: readonly number[], ableB: readonly number[]): AvailabilityDay[]
// dateTimeStep.ts — recapLine's input gains `couples?: { companion: PanelTreatment }`:
//   "Mimosa Relax 60 + Piedras Calientes 60 · 60 min · para dos · Dos terapeutas del equipo · Costa del Este"
```

- [ ] **Step 1: Write the failing tests:**

```ts
const days = [{ date: '2030-01-10', slots: [
  { time: '10:00', availableStaffIds: [1, 2] },
  { time: '11:00', availableStaffIds: [1] },
  { time: '12:00', availableStaffIds: [2, 3] } ] },
  { date: '2030-01-11', slots: [{ time: '10:00', availableStaffIds: [3] }] }]
expect(couplesDays(days, [1, 2], [1, 2])).toEqual([{ date: '2030-01-10', slots: [{ time: '10:00', availableStaffIds: [1, 2] }] }])
expect(couplesDays(days, [1], [3]).flatMap((d) => d.slots.map((s) => s.time))).toEqual([])      // 1 and 3 are never free together
expect(couplesDays(days, [2], [3]).flatMap((d) => d.slots.map((s) => s.time))).toEqual(['12:00'])
expect(couplesDays(days, [5], [5])).toEqual([])
// recapLine with couples, 'es' and 'en': the exact strings above ("for two", "Two therapists from our team")
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** both.
- [ ] **Step 4: `StepSpa`.** The ids given to `spasOffering` include the companion's treatment id in couples mode.
- [ ] **Step 5: `StepDateTime`, couples mode only** (every other mode keeps its code path):
  - two lists: `useTherapists(location.id, [mine.id])` and `useTherapists(location.id, [companion.id])` (one request when the ids are equal);
  - `days = couplesDays(availability, idsA, idsB)` once both lists are in; while either loads the step is `loading`; **if either list failed the step is `failed`** (its retry also calls `retryTherapists` for both) — times are never shown unfiltered;
  - the therapist recap reads "Dos terapeutas del equipo"; `timeStepView` is given `staffId: null`;
  - "Agregar a la bolsa": `toBagSession(choice, [])`;
  - the conflict dialog gets `onAdd` only when `canAddToAppointment(existing, incoming)`.
- [ ] **Step 6: Run** `npx vitest run src/lib/bookingPanel` — PASS; Global checks.
- [ ] **Step 7: Commit** `feat(couples): only times with two therapists who can each do their treatment`.

---

### Task 8: Checkout for two (browser side)

**Files:**
- Modify: `src/lib/bookingPanel/paymentChoices.ts`, `paymentNotes.ts`, `reserveOutcome.ts` (+ their tests), `src/lib/bag/checkoutPayload.ts` (+ test)
- Modify: `src/components/checkout/CheckoutClient.tsx`, `AppointmentLine.tsx`, `usePayAtSpa.ts`, `BookedSummary.tsx`

**Interfaces:**
- Consumes: `companionNameOk` (Task 1), `sessionServices`, `BookedRecord.companionName` (Task 4).
- Produces:

```ts
// paymentChoices.ts
export interface PaymentRulesInput { /* … */ isCouples?: boolean }
export type PaymentReason = 'online_off' | 'promotion' | 'couples' | 'peak' | 'spa_not_allowed' | null
// order: online_off, promotion, couples, peak, spa_not_allowed
// paymentNotes.ts: reasonLine('couples', …) -> "La cita en pareja se paga en el spa." / "A couples appointment is paid at the spa."
// reserveOutcome.ts
export interface ReserveRequestBody { /* … */ couples?: { companionName: string; companionService: { sessionTypeId: number; name: string } } }
export function reserveRequestBody(session: BagSession, giftCode: string | null, companionName?: string): ReserveRequestBody
// reserveOutcome: 400 { error: 'couples_invalid' } -> { kind: 'error', message: the "stale couples appointment" string }
//                 400 { error: 'companion_name' }  -> { kind: 'error', message: the field's error string }
// checkoutPayload.ts: the session payload carries `couples: true` when the bag appointment has one
// usePayAtSpa: reserve(opts?: { companionName?: string })
```

- [ ] **Step 1: Write the failing tests:**

```ts
const base = { checkoutEnabled: true, servicesEnabled: true, allowPayAtSpa: true, peakPrepayRequired: true, peakDays: [5, 6, 0], appointmentDate: '2030-01-11', isPromotion: false } // a Friday
expect(paymentChoices({ ...base, isCouples: true })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'couples' })
expect(paymentChoices({ ...base, isCouples: true, servicesEnabled: false }).reason).toBe('online_off')   // no line shows today
expect(paymentChoices(base).reason).toBe('peak')                                                       // singles unchanged
expect(reasonLine('couples', [5, 6, 0], false)).toBe('La cita en pareja se paga en el spa.')
// reserveRequestBody(couplesSession, null, 'María'): services has one entry, staffId absent, staffRequested false,
//   couples = { companionName: 'María', companionService: { sessionTypeId: 101, name: 'Mimosa Relax - 60 min' } }
// reserveRequestBody(singleSession, null) has no `couples` key
expect(reserveOutcome(400, { error: 'couples_invalid' })).toEqual({ kind: 'error', message: 'Esta cita en pareja ya no está disponible así. Cámbiala desde tu bolsa.' })
expect(reserveOutcome(400, { error: 'companion_name' }).message).toBe('Escribe el nombre de tu acompañante')
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** the lib changes.
- [ ] **Step 4: `CheckoutClient`.** `isCouples: !!session.couples` into `paymentChoices`. In the summary, for a couples appointment: the "Cita en pareja" label, both treatments with their prices (index keys), and under `AppointmentLine` the field "Nombre de tu acompañante" (a `<label>` tied to the input, `maxLength={60}`, `autoComplete="off"`, state in the component only). `pay()` for a couples appointment first runs `companionNameOk`; when null it shows the error under the field (`role="alert"`, `aria-describedby`), focuses the field and sends nothing. Otherwise `payAtSpa.reserve({ companionName })`. A 400 `companion_name` answer shows the same error under the field.
- [ ] **Step 5: `AppointmentLine` / `usePayAtSpa` / `BookedSummary`.** `AppointmentLine`: for couples, "Dos terapeutas del equipo" after the spa, and the lost-time text is the "para dos" string. `usePayAtSpa`: passes the name to `reserveRequestBody` and to `bookedRecord`; `booking_completed` meta gains `mode: 'couples'`. `BookedSummary`: for a couples record, "¡Cita en pareja confirmada!", "{booker} y {companion}" (booker's first name from the signed-in client when known, else "Tú"), one line per person; the Ads conversion effect is untouched.
- [ ] **Step 6: Run** `npx vitest run src/lib/bookingPanel src/lib/bag src/components/checkout` — PASS; Global checks.
- [ ] **Step 7: Commit** `feat(couples): checkout asks the companion's name and books for two at the spa`.

---

### Task 9: The server's gates (reserve route, paid orders)

**Files:**
- Modify: `src/app/api/checkout/reserve/route.ts`, `route.test.ts`; `src/app/api/checkout/route.ts`, `route.test.ts`

**Interfaces:**
- Consumes: `couplesTreatmentIds`, `companionNameOk`, `isCouplesLength`, `paymentChoices` (`isCouples`), `getServices(locationId)` from `@/lib/booking/mindbody` (rows with `Id`, `Name`, `Duration`).
- Produces — the reserve route's call to `/api/mindbody/book` for couples:

```ts
{ clientId, locationId, locationName, startDateTime, giftCode,
  services: [{ sessionTypeId, name, duration }],          // the booker's; name and duration from the server's catalogue
  staffRequested: false, totalDuration: duration,          // no staffId
  couples: { companionName, companionService: { sessionTypeId, name, duration } } }
```

Reserve route, with `couples` in the body, in this order, before anything is asked of Mindbody's booking: body shape (`companionService.sessionTypeId` a number, `services.length === 1`, no `promotion`) else 400 `couples_invalid`; `companionNameOk` else 400 `{ error: 'companion_name' }`; both ids in `couplesTreatmentIds` else 400 `couples_invalid`; both ids in `getServices(locationId)` with the same `Duration` that `isCouplesLength` else 400 `couples_invalid`; `paymentChoices({ …, isCouples: true })` (always pay-at-spa). A catalogue or settings read that throws: 500 "No pudimos verificar los tratamientos. Intenta de nuevo.", nothing booked. Any `staffId` in the body is dropped.

Paid orders (`/api/checkout`): a `session` with `couples` truthy → 400 `{ error: 'La cita en pareja se paga en el spa.', reason: 'couples' }`, before any order is created.

- [ ] **Step 1: Write the failing tests** in `reserve/route.test.ts` (its existing stubs; add `getServices` and the settings read):

```ts
// each refusal above: status and error code, and the booking route was NOT called
// the column missing (settings read answers code 42703): 400 couples_invalid, booking route not called
// a treatment unticked since (ids lack one): 400 couples_invalid
// durations 60 and 90, or both 75: 400 couples_invalid
// names: '' / 'Ana3' / 61 letters: 400 companion_name
// valid: the booking route is called once with exactly the body above — name and duration from the catalogue
//   even when the caller sent other ones, staffId absent although the caller sent one, companionName 'María José' from '  María   José '
// a Friday with peak prepay required and online payment on: still booked (couples pay at the spa)
// the log written during these tests never contains 'María'
// a single reservation (no couples) sends the body it sends today (existing tests untouched)
```

`checkout/route.test.ts`: a couples session → 400 `reason: 'couples'`, no order row written.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/app/api/checkout` — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(couples): the reserve route checks a booking for two on the server's own data; paid orders refuse one`.

---

### Task 10: Booking two appointments together

**Files:**
- Create: `src/lib/booking/bookCouple.ts`, `bookCouple.test.ts`
- Modify: `src/app/api/mindbody/book/route.ts`, `route.test.ts`; `src/lib/booking/rescheduleTarget.ts` (+ its test)

**Interfaces:**
- Consumes: `couplePairs`, `pairsWithout`, `MAX_PAIR_ATTEMPTS`, `sitePairIds`, `Seat` (Task 1); `buildAppointmentNotes` couples field (Task 1); `getQualifiedStaff(locationId, [id])`; the route's own `fetchSlotStaffCandidates`, `isRetryableStaffError`, `addMultipleAppointments`, `removeAppointment`.
- Produces:

```ts
// bookCouple.ts
export interface CoupleBookingInput {
  clientId: string; locationId: number; startDateTime: string
  mine: { sessionTypeId: number }; companion: { sessionTypeId: number }
  notes: { booker: string; companion: string }
}
export interface CoupleBookingDeps {
  freeStaff(): Promise<number[]>
  qualified(sessionTypeId: number): Promise<number[]>
  /** One appointment; the route passes addMultipleAppointments with a one-item list. */
  add(a: { ClientId: string; LocationId: number; StaffId: number; SessionTypeId: number; StartDateTime: string; Notes: string; StaffRequested: false }):
    Promise<{ success: boolean; appointment?: { Id: number; Staff?: { FirstName?: string; LastName?: string; DisplayName?: string } }; error?: string }>
  remove(appointmentId: number): Promise<boolean>
  retryable(error: string | undefined): boolean
}
export type CoupleBookingResult =
  | { ok: true; booker: { appointmentId: number; staffId: number; staffName: string | null }; companion: { appointmentId: number; staffId: number; staffName: string | null } }
  | { ok: false; reason: 'unavailable' | 'failed'; error?: string; leftoverAppointmentId?: number }
export async function bookCouple(input: CoupleBookingInput, deps: CoupleBookingDeps): Promise<CoupleBookingResult>
// rescheduleTarget.ts — the ok result gains `sitePair: boolean` (sitePairIds(row) !== null)
```

Algorithm (`bookCouple`): pairs = `couplePairs(free, ableMine, ableCompanion)`; none → `unavailable` without calling `add`. Up to `MAX_PAIR_ATTEMPTS` pairs: book the booker's; on a retryable refusal mark that therapist refused and take the next pair from `pairsWithout`; on any other refusal → `failed`. Then the companion's: on refusal, `remove` the booker's appointment (if `remove` answers false or throws, stop with `failed` and `leftoverAppointmentId`); retryable → mark the companion's therapist refused, next pair; otherwise `failed`. Pairs exhausted → `unavailable`.

Route, when the body has `couples`:
- not the site's own call (`!internal`) → 400; `replaceAppointmentId` present → 400; the existing client and service validations run as they are (the one service is the booker's).
- the two notes come from `buildAppointmentNotes` with its `couples` field (booker's first name = `mindbodyClient.FirstName`, the gift code on both);
- `deps.freeStaff` = `fetchSlotStaffCandidates`, `deps.qualified` = `getQualifiedStaff(locationId, [id])` mapped to ids (a throw → 500 "No pudimos verificar el equipo. Intenta de nuevo.", nothing booked).
- `unavailable` → 409 `{ error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true }`. `failed` → the failed-attempt row the route writes today, with `mindbody_appointment_ids: leftoverAppointmentId ? [leftoverAppointmentId] : []`, `is_couples: true`; with a leftover also `console.error('Couples booking: an appointment could not be removed', { appointmentId, clientId })` (ids only); the answer is the route's existing 409 `timeUnavailable` one.
- success → one `bookings` row: a `MIM-` number, `is_couples: true`, `mindbody_appointment_ids: [bookerId, companionId]`, `services: [{ sessionTypeId, name, duration, seat: 'booker', therapistName }, { …, seat: 'companion', therapistName }]`, `total_duration` = the length once, `staff_id` the booker's therapist, `staff_requested: false`, `total_requested: 2`, `total_booked: 2`. One `sendBookingConfirmation` with `services: ['💑 Cita en pareja con {companion}: {A} + {B}']`, `totalDuration` the length, `therapistName: 'Por asignar'`; the email fallback as today with `isCouples: true`. The JSON answer keeps today's shape (`confirmationNumber`, `appointments`, `totalBooked: 2`, `totalRequested: 2`, `whatsappSent`, `replaced: false`).
- Outside the couples path, one change: a replacement whose `rescheduleTarget` answers `sitePair: true` → 409 `{ error: 'Para cambiar una cita en pareja, escríbenos por WhatsApp', reason: 'multi_visit' }`.

- [ ] **Step 1: Write the failing tests.** `bookCouple.test.ts` with fake deps (`add` scripted per call):

```ts
// first pair works: add called twice — same StartDateTime, same ClientId, StaffRequested false, StaffId 1 then 2, the two notes
// booker's therapist refused (retryable) then next pair works: no remove; the refused id appears in no later add
// companion's refused (retryable): remove(bookerAppointmentId) called once, then a pair without that therapist, success
// three pairs refused: { ok: false, reason: 'unavailable' }, add never called for a fourth pair, every booker appointment removed
// companion's refused, not retryable: remove called, { ok: false, reason: 'failed', error }
// remove answers false: { ok: false, reason: 'failed', leftoverAppointmentId: <booker's id> }, no further add
// no pair at all (free [5], able [5]/[5]): 'unavailable', add never called
```

`book/route.test.ts`, new `describe('a booking for two')`: a browser call with `couples` → 400; internal + `replaceAppointmentId` → 400; success → exactly one `bookings` row with the fields above and one WhatsApp whose services text is `'💑 Cita en pareja con María: Mimosa Relax - 60 min + Piedras Calientes - 60 min'`; `unavailable` → 409 `timeUnavailable`, no row with status `confirmed`; leftover → the failed row holds the leftover id; **the captured log of every case contains neither `'María'` nor the client's name, email or phone** (`captureLog`, `PERSONAL`); a single booking's existing tests untouched. `rescheduleTarget` test: a pair row → `sitePair: true`; a `MB-` couples row and a single row → `false`. Route: a replacement with `sitePair: true` → 409 `reason: 'multi_visit'`, nothing booked.

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** `bookCouple`. **Step 4: Implement** the route branch (after the client and service checks, before the single path's staff resolution) and the `rescheduleTarget` field.
- [ ] **Step 5: Run** `npx vitest run src/lib/booking src/app/api/mindbody/book` — PASS; Global checks.
- [ ] **Step 6: Commit** `feat(couples): both appointments are made together or neither is`.

---

### Task 11: Confirm and cancel links act on both

**Files:**
- Create: `src/lib/booking/pairLookup.ts`, `pairLookup.test.ts`
- Modify: `src/app/api/cita/cancelar/route.ts`, `src/app/api/cita/confirmar/route.ts`; Create: `route.test.ts` beside each

**Interfaces:**
- Consumes: `sitePairIds` (Task 1).
- Produces:

```ts
/** Both appointment ids when `appointmentId` belongs to a confirmed pair the site made, else null. Throws when the read fails. */
export async function pairIdsFor(supabase: SupabaseClient, appointmentId: number): Promise<[number, number] | null>
```

Routes: for a numeric id, `pairIdsFor`; a pair → the action on both, the asked id first, and the "cancelada" / "confirmada" result only when both succeeded (otherwise each route's existing error result); null → today's single action; a throw → today's single action plus `console.error('Cita link: the pair lookup failed', { appointmentId })`. The UUID forward to the other platform stays first and unchanged.

- [ ] **Step 1: Write the failing tests:**

```ts
// pairIdsFor: a pair row -> [11, 12]; an MB- row holding the id -> null; no row -> null; a read error -> rejects
// cancelar?id=11 on a pair: removeAppointment called with 11 then 12; redirect to status=cancelada
// cancelar on a pair where the second removal answers false: the error result
// cancelar?id=11 on an MB- couples row (a client's whole day): removeAppointment called once, with 11 only
// cancelar when the lookup throws: removeAppointment(11) once, cancelada, the error line names 11
// confirmar: the same four cases with confirmAppointment / status=confirmada
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/lib/booking/pairLookup.test.ts src/app/api/cita` — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(couples): the confirm and cancel links act on both appointments of a pair the site made`.

---

### Task 12: The crons and a pair

**Files:**
- Modify: `src/app/api/cron/sync-appointments/route.ts` (cancellation phase ~120–135), `route.test.ts`; `src/app/api/cron/reminders/route.ts` (~136–147, ~176–190), `route.test.ts`

**Interfaces — Consumes:** `sitePairIds` (Task 1). Both crons' selects gain `confirmation_number, is_couples, services` where they lack them.

Rule, only for a row where `sitePairIds(row)` is not null: the booking counts as gone from Mindbody only when **neither** id is live. The reminder's link id is the first of the two that is live. Every other row: exactly as today (first id).

- [ ] **Step 1: Write the failing tests** (each file's existing stand-ins):

```ts
// sync: a pair row whose first id is gone and second is live -> not marked cancelled, no cancellation message
// sync: a pair row with both gone -> marked cancelled, one message
// sync: an MB- couples row whose first id is gone -> cancelled as today
// reminders: a pair row, first id gone, second live -> a reminder is sent with appointmentId = the second id
// reminders: a pair row, both gone -> marked cancelled, no reminder
// reminders: a single row -> as today
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/app/api/cron` — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(couples): a pair counts as cancelled only when both appointments are gone`.

---

### Task 13: `/reservar?couples=1`

**Files:**
- Modify: `src/lib/bookingPanel/reservarParams.ts`, `reservarParams.test.ts`, `src/components/bookingPanel/ReservarParams.tsx`

**Interfaces:**
- Consumes: `open({ couples })` (Task 5), `couplesEligible` (Task 6), `loadServices`, `addonSpaId`, `readRememberedSpa`.
- Produces: `ReservarOpen` gains `{ kind: 'couples'; serviceId: number | null }`. Precedence: `replace`, `promotionId`, `couples`, `serviceId`. Only `couples=1` counts.

- [ ] **Step 1: Write the failing tests:**

```ts
const q = (s: string) => parseReservarParams(new URLSearchParams(s)).open
expect(q('couples=1')).toEqual({ kind: 'couples', serviceId: null })
expect(q('couples=1&serviceId=101')).toEqual({ kind: 'couples', serviceId: 101 })
expect(q('couples=1&serviceId=abc')).toEqual({ kind: 'couples', serviceId: null })
expect(q('couples=true&serviceId=101')).toEqual({ kind: 'service', serviceId: 101 })
expect(q('couples=1&promotionId=3f2b6c1e-0000-4000-8000-000000000001')?.kind).toBe('promotion')
expect(q('couples=1&replace=55')?.kind).toBe('reschedule')
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** the parser.
- [ ] **Step 4: `ReservarParams`.** For `kind: 'couples'`: read the main list of the spa step 1 would use and the ticked ids (`/api/booking/couples-treatments`). Something eligible → `open({ couples: { treatment }, entry: 'reservar' })`, `treatment` being the eligible row with `serviceId` when there is one. Nothing eligible, or either read failed → `open({ entry: 'reservar' })` (the normal panel).
- [ ] **Step 5: Run** `npx vitest run src/lib/bookingPanel/reservarParams.test.ts` — PASS; Global checks.
- [ ] **Step 6: Commit** `feat(couples): /reservar?couples=1 opens the panel for two`.

---

### Task 14: The whole thing, checked

**Files:** none new.

- [ ] **Step 1:** `npm test` — every test passes. `npx tsc --noEmit` — exit 0. `npm run lint` — no new warning or error.
- [ ] **Step 2: In the browser** (local preview of the worktree, `TZ=UTC`, `.env.local` symlinked to the root's; 375 px wide, then desktop). The live database has no `couples_enabled` column yet, so first confirm what that gives: `/reservar` and the sticky "Reservar" open the panel exactly as today, and `/reservar?couples=1` opens the normal panel. Then make the page believe two or three real 60-minute treatments are ticked by answering `/api/booking/couples-treatments` from a fetch shim in the page (nothing is written anywhere), reload `/reservar?couples=1`, and walk: switch, length tiles, both pickers, "El mismo que yo", footer total, spa, day and time (times fewer than or equal to a single booking's for the same treatment), "Agregar a la bolsa", the bag line, checkout up to the name field and its error. **Stop before "Reservar".** No console errors.
- [ ] **Step 3:** The single path once more on the same preview: one treatment, add-on, therapist, time, bag — unchanged.
- [ ] **Step 4:** Report what was seen (screens checked, anything that differs from §6) and what remains the owner's: run `supabase/migrations/20261210_couples_enabled.sql`, tick the treatments, one live booking through `/reservar?couples=1` and its cancellation (§10, §11).
