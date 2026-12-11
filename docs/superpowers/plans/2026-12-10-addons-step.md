# Add-ons Step (Complementos) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add-ons get a step of their own in the booking panel, with the ones that suit the treatment first. For two people, the couple picks the extra time first and then one add-on each, so both finish together. Both are booked as one chain per person with that person's therapist.

**Architecture:**
- **Named steps.** Panel steps become names (`'treatment' | 'addons' | 'spa' | 'staff' | 'time'`). One pure module, `steps.ts`, decides which steps each mode has, behind `FEATURES.addonsStep` for singles. Couples always get the add-on step.
- **Where the add-ons live.** The booker's add-on sits in the store's existing `addons` list (one at most for two), just as the booker's treatment sits in `treatments[0]`. The companion's add-on is a separate field all the way down (panel → bag → reserve body → book route), the same pattern as the companion's treatment.
- **Server.** `bookCouple` books each person's treatment and add-on back to back with that person's therapist. Site rows are recognised by seat (2 or 4 ids). The WhatsApp links act on every appointment of an `MIM-` row.

**Tech Stack:** Next.js 16.3 App Router, React 19, TypeScript, zustand, Supabase (service role on the server), Mindbody API, vitest (node environment, no DOM library: components carry no unit tests, logic lives in `src/lib` with tests).

**Spec:** `docs/superpowers/specs/2026-12-10-addons-step-design.md`, approved by the owner on 2026-12-10 (commit `b22a5b628`). Section numbers (§) below refer to that document.

**Workspace:** worktree `.worktrees/addons-step`, branch `feat/addons-step`, cut from the tip of `feat/wati-ai-receptionist`. Run `npm ci` there first, because the tracked `node_modules` is stale. Local preview needs `TZ=UTC`.

## Global Constraints

- **Single bookings unchanged.** With `FEATURES.addonsStep` false, a single booking shows, costs, sends, books and tracks exactly what it does today. Existing tests are not weakened. Renaming numeric steps to names inside a test is not weakening.
- **Couples.** Couples mode always has the add-on step, whatever the switch says.
- **The companion's name** is never logged, never written to a `bookings` column, never kept in the bag (`localStorage`), and never sent to analytics.
- **Server logs** name a client by Mindbody id only.
- **No real effects.** No real booking, payment, cancellation or WhatsApp send. Every Mindbody, WATI, mail and Supabase call is stubbed in tests, and browser checks stop before "Reservar".
- **Copy** lives inline in components (`en ? '…' : '…'`). Every new string exists in Spanish and English. No emoji in the interface.
- **Exact strings (ES / EN):**
  - step name: "Complementos" / "Extras"
  - single step heading: "Complementa tu cita" / "Complete your visit"
  - single step sub-heading: "Opcional · suma minutos a tu tratamiento" / "Optional · add minutes to your treatment"
  - group label: "Recomendados para tu tratamiento" / "Recommended for your treatment"
  - fold: "Ver más complementos" / "See more extras", shown with the count in brackets: "Ver más complementos (2)"
  - main button with nothing picked: "Continuar sin complementos" / "Continue without extras"
  - main button with a pick: today's default "Siguiente" / "Next"
  - couples heading: "Complementos para dos" / "Extras for two"
  - couples sub-heading: "¿Quieren sumar tiempo?" / "Would you like to add time?"
  - tiles: "Sin complemento" / "No extra", then "+{n} min"
  - couples lists: "Para ti" / "For you", "Para tu acompañante" / "For your companion", "El mismo que yo" / "Same as mine" (already used in step 1)
  - load error: "No pudimos cargar los complementos." / "We couldn’t load the extras.", with "Reintentar" / "Try again"
- **Couples WhatsApp services text:**
  - with add-ons: `💑 Cita en pareja con {companion}: {A} + {a} / {B} + {b}`
  - without add-ons: today's text exactly, `💑 Cita en pareja con {companion}: {A} + {B}`
- **Funnel event** `booking_step_addons`, sent when leaving the add-on step. `meta`: `{ count, minutes }`, plus `mode: 'couples'` for two.
- **Release:**
  - `FEATURES.addonsStep` stays `false` in this branch.
  - The cancel/confirm link change (Task 11) and the book route's length guard (Task 10) are live at release on purpose (spec §12).
- **Next.js 16.3:** read the matching page in `node_modules/next/dist/docs/` before writing framework code.
- **Git:**
  - Never `git add` `.next/`, `node_modules/`, `.claude/launch.json`, `.superpowers/`, `.env.local`, `next-env.d.ts` or `tsconfig.tsbuildinfo`. Add files by explicit path.
  - Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - No push.
- **Checks for every task:** `npx vitest run <the task's test files>`, then `npx tsc --noEmit` and `npx eslint <changed files>`, all clean.

## Decisions this plan makes (spec §15 left them to the builder)

- **D1. Category lookup.** The category of a chosen treatment is looked up by id in the spa's treatment list at the add-on step. It is not stored on `PanelTreatment`, so it also works on an appointment reopened from the bag. This has the same effect as spec §6.3's "kept with the treatment".
- **D2. "Already gone" in the links.** A link must succeed on the asked appointment and, for two, on the other person's treatment, or it answers with today's error. Any other appointment of the booking (add-ons, a second treatment) is attempted too. If that attempt fails, the failure is logged by appointment id and booking number and does not turn the client's answer into an error, because it may already have been removed at the desk.
- **D3. Old couples rows.** Couples rows written before this build (2 ids, no `isAddon`) are read exactly as today.

## Review Focus

1. **Same add-on for both, or same treatment and different add-ons.**
   - The price counts each add-on once per person and the length is counted once.
   - No list is keyed by id alone.
   - Tests: Task 4 (`couplesTotals`, store), Task 6 (`sessionPrice`, `couplesLines`).
2. **Changing the length tile or a treatment after add-ons were picked.** Both picks and the extra time clear. A stale add-on never reaches the bag.
   - Tests: Task 4 (store), Task 7 (`couplesStalePicks`).
3. **The companion's chain fails after the booker's chain was booked.** Every appointment of that attempt is removed. Any that cannot be removed is listed on the `FAIL-` row and logged by id.
   - Tests: Task 9 (`bookCouple`), Task 10 (route).
4. **A cancel link on a single booking with an add-on already removed at the desk.** The client sees "cancelada", not an error.
   - Tests: Task 11 (cancel route).
5. **A couples total of 70–115 minutes.** It passes every length guard, while a treatment of 75 is still refused.
   - Tests: Task 8 (reserve), Task 10 (`readCouples`).

---

### Task 1: Named panel steps and the switch

**Files:**
- Create: `src/lib/bookingPanel/steps.ts`, `src/lib/bookingPanel/steps.test.ts`
- Modify: `src/lib/nav.ts`
- Modify: `src/lib/bookingPanel/store.ts`: `PanelStep` moves to `steps.ts` and is re-exported; resume → `'time'`, reschedule → `'staff'`, `dropStaleCouples` → `'treatment'`; `next`/`back`/`goTo`
- Modify: `src/lib/bookingPanel/store.test.ts`: number steps become names
- Modify: `src/lib/bookingPanel/couplesStep.ts` and `couplesStep.test.ts`: remove `panelStepNumber` and its tests, which `stepCounter` replaces
- Modify: `src/components/bookingPanel/BookingPanel.tsx`

**Interfaces — Produces:**

```ts
// src/lib/bookingPanel/steps.ts
export type PanelStep = 'treatment' | 'addons' | 'spa' | 'staff' | 'time'
/** The steps a mode shows, in order. book / promotion / reschedule: treatment, [addons when addonsStep], spa, staff, time. couples: treatment, spa, time (Task 5 adds addons for couples, so every commit keeps couples working). */
export function panelSteps(mode: PanelMode, addonsStep: boolean): PanelStep[]
/** The step to draw: `step` itself when the mode has it, else the next one it has, in the order above (couples 'staff' → 'time'; 'addons' with the switch off → 'spa'). Reschedule never shows before 'staff'. */
export function shownStep(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep
export function stepAfter(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep   // the last stays
export function stepBefore(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep  // first stays; reschedule floor 'staff'
/** "Paso n de of": the shown step's place in panelSteps. */
export function stepCounter(mode: PanelMode, step: PanelStep, addonsStep: boolean): { n: number; of: number }
// src/lib/nav.ts — FEATURES gains:
addonsStep: false, // Complementos as their own panel step for one person (spec 2026-12-10). Couples always have it.
```

- [ ] **Step 1: Write the failing tests** in `steps.test.ts`:

```ts
expect(panelSteps('book', false)).toEqual(['treatment', 'spa', 'staff', 'time'])
expect(panelSteps('book', true)).toEqual(['treatment', 'addons', 'spa', 'staff', 'time'])
expect(panelSteps('promotion', true)).toEqual(['treatment', 'addons', 'spa', 'staff', 'time'])
expect(panelSteps('couples', true)).toEqual(['treatment', 'spa', 'time'])   // today's; Task 5 adds 'addons'
expect(shownStep('couples', 'staff', false)).toBe('time')
expect(shownStep('book', 'addons', false)).toBe('spa')
expect(shownStep('reschedule', 'treatment', true)).toBe('staff')
expect(stepAfter('book', 'treatment', false)).toBe('spa')
expect(stepAfter('book', 'treatment', true)).toBe('addons')
expect(stepAfter('couples', 'spa', false)).toBe('time')
expect(stepAfter('book', 'time', true)).toBe('time')
expect(stepBefore('couples', 'time', false)).toBe('spa')
expect(stepBefore('reschedule', 'staff', true)).toBe('staff')
expect(stepBefore('book', 'spa', true)).toBe('addons')
expect(stepCounter('book', 'time', false)).toEqual({ n: 4, of: 4 })   // today's counter
expect(stepCounter('book', 'time', true)).toEqual({ n: 5, of: 5 })
expect(stepCounter('couples', 'time', false)).toEqual({ n: 3, of: 3 })   // today's
expect(stepCounter('reschedule', 'staff', false)).toEqual({ n: 3, of: 4 }) // today's counter
```

- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/steps.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `steps.ts`.** Add `addonsStep: false` to `FEATURES` in `src/lib/nav.ts`. Then change the store:
  - `step` holds a `PanelStep`, starting at `'treatment'`.
  - `next()` = `stepAfter(mode, step, FEATURES.addonsStep)`; `back()` = `stepBefore(…)`, keeping the reschedule lock.
  - `open({ resume })` → `'time'`; `open({ reschedule })` → `'staff'`; `dropStaleCouples` → `'treatment'`.
  - Re-export `PanelStep` from `store.ts`, so existing imports keep working.
- [ ] **Step 4: Update `BookingPanel.tsx`.**
  - `shown = shownStep(mode, step, FEATURES.addonsStep)`, and the counter comes from `stepCounter`.
  - `STEP_EVENTS` is keyed by name: `treatment: 'booking_step_services'`, `spa: 'booking_step_location'`, `time: 'booking_step_datetime'`.
  - Render by name: treatment (StepCouples or StepTreatment), spa, staff (not couples), time.
  - `onBack` shows when `shown` is not the mode's first step (reschedule: `'staff'`) and the panel is not locked.
  - `'addons'` renders nothing yet: no mode reaches it with the switch off (single) or before Task 5 (couples).
  - Convert `store.test.ts` and `couplesStep.test.ts` assertions from numbers to names.
- [ ] **Step 5: Run** `npx vitest run src/lib/bookingPanel`, then `npx tsc --noEmit`, then eslint on the changed files. Expected: all pass. tsc must show no use of a numeric step anywhere in `src/` (`grep -rn "step: [1-4]\b\|step === [1-4]" src/components/bookingPanel src/lib/bookingPanel` prints nothing).
- [ ] **Step 6: Commit** `refactor(panel): named steps; FEATURES.addonsStep (off)`.

### Task 2: Which add-ons suit a treatment (pure)

**Files:**
- Create: `src/lib/bookingPanel/addonMatch.ts`, `src/lib/bookingPanel/addonMatch.test.ts`

**Interfaces — Produces:**

```ts
// src/lib/bookingPanel/addonMatch.ts
/** Lower case, accents removed ("Exfoliación" → "exfoliacion"). */
export function fold(s: string): string
/** The category all `ids` share in `main` (by id), else '' (mixed, or an id not in the list). */
export function sharedCategory(ids: readonly number[], main: readonly ServiceRow[]): string
/** §6.3: add-ons that suit `category` first, the rest after; each group in `addons`' own order. */
export function addonGroups(addons: readonly ServiceRow[], category: string): { first: ServiceRow[]; more: ServiceRow[] }
/** The add-on lengths offered for two, ascending, each with at least one add-on (0-minute add-ons never). */
export function couplesExtraLengths(addons: readonly ServiceRow[]): number[]
/** The first sentence of Mindbody's description as plain text, at most 140 characters (cut at a word, "…" added). '' when none. */
export function addonBlurb(html: string | null | undefined): string
/** Today's step-1 rule, lifted: the spa's add-ons, plus any chosen one the list lacks (so it can be taken off), minus any chosen treatment's id. */
export function offeredAddons(offered: readonly ServiceRow[], chosen: readonly PanelTreatment[], treatments: readonly PanelTreatment[]): ServiceRow[]
```

Rule (case and accents folded):
- `faciales`: first if the name contains `craneo facial` or `mascarilla`.
- `masajes`: first if the name contains any of `piedras`, `masaje`, `pies`, `piernas`, `exfoliaci`, `craneo facial`.
- Any other category, or `''`: everything is first.
- In `faciales` and `masajes`, an add-on that matches nothing goes to `more`.

- [ ] **Step 1: Write the failing tests.** Use rows built with the live names: "Exfoliacion de pies (10min)", "Extra Craneo Facial (15 min)", "Extra Masaje (10 min)", "Extra Masaje de Pies (10min)", "Extra Mascarilla Hidratante", "Extra Piedras Calientes (25 min)", "Masaje Piernas Cansadas 20 min".
  - `addonGroups(rows, 'Faciales').first` names = ['Extra Craneo Facial (15 min)', 'Extra Mascarilla Hidratante'], in menu order.
  - `addonGroups(rows, 'Masajes').more` names = ['Extra Mascarilla Hidratante'].
  - `addonGroups(rows, 'Rituales Mimosa').more` = [].
  - `addonGroups(rows, '').more` = [].
  - `addonGroups(rows, 'MASAJES')` equals the `'Masajes'` result.
  - A row named "Extra Aromaterapia" is in `more` for `Masajes` and in `first` for `Rituales Mimosa`.
  - `sharedCategory([1, 2], main)` = 'Masajes' when both are Masajes, and '' when mixed or an id is missing.
  - `couplesExtraLengths` of rows of 10, 10, 15, 25, 0 minutes = [10, 15, 25].
  - `addonBlurb('<p>Prolonga el calor. Diez minutos más.</p>')` = 'Prolonga el calor.'
  - A 200-character sentence comes back at most 141 characters long, ending in '…'.
  - `addonBlurb(null)` = ''.
  - `offeredAddons([p15, c15], [x10], [])` = [p15, c15, x10] (x10 with `category: ''` and `description: ''`). `offeredAddons([p15], [], [p15 as a treatment])` = [].
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/addonMatch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `addonBlurb` reuses `plainText` from `services.ts`.
- [ ] **Step 4: Run** the test, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(panel): add-on matching rule by treatment category`.

### Task 3: The single add-on step

**Files:**
- Create: `src/components/bookingPanel/StepAddons.tsx`
- Modify: `src/components/bookingPanel/BookingPanel.tsx`: `'addons'` renders `StepAddons` outside couples mode
- Modify: `src/components/bookingPanel/StepTreatment.tsx`: with `FEATURES.addonsStep` on, the "Complementa tu cita · opcional" list is not rendered; with it off, exactly as today
- Modify: `src/lib/bookingPanel/funnelMeta.ts` and `funnelMeta.test.ts`

**Interfaces:**
- Consumes: `addonGroups`, `sharedCategory`, `addonBlurb` (Task 2); `toggleAddon`, `next`, `back` (store); `useServices` and `retryServices` (`usePanelData.ts`); `addonSpaId` and `readRememberedSpa` (`spas.ts`); `panelTotals` (`treatmentStep.ts`).
- Produces, in `src/lib/bookingPanel/funnelMeta.ts`:

```ts
/** booking_step_addons: how many add-ons were chosen (both people for two) and the minutes they add (once for two). */
export function addonsStepMeta(addons: readonly PanelTreatment[], couples: { companionAddon: PanelTreatment | null } | null): { count: number; minutes: number; mode?: 'couples' }
```

- [ ] **Step 1: Write the failing tests.**
  - `addonsStepMeta([], null)` = `{ count: 0, minutes: 0 }`.
  - Two add-ons of 10 and 15 → `{ count: 2, minutes: 25 }`.
  - Couples with a booker add-on of 15 and a companion add-on of 15 → `{ count: 2, minutes: 15, mode: 'couples' }`.
  - Couples with nothing → `{ count: 0, minutes: 0, mode: 'couples' }`.
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/funnelMeta.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `addonsStepMeta`.**
- [ ] **Step 4: Build `StepAddons` (§6.1).**
  - It reads the spa's add-on list and treatment list from `addonSpaId(locationId, remembered)`, as `StepTreatment` does today.
  - The category is `sharedCategory(treatments ids, main)` (D1).
  - The offered list is `offeredAddons(spa add-ons, addons, treatments)` (Task 2). `StepTreatment`'s own `addonRows` switches to it too, with the same result.
  - Rows (today's row style): name (`displayName`), "{n} min · +$x" (`usdWhole`), the blurb in `line-clamp-2`, and the ⊕/✓ mark. A tap calls `toggleAddon`.
  - The group label "Recomendados para tu tratamiento" shows above `first` only when `more` is not empty. The fold "Ver más complementos (n)" opens `more`; it starts closed, and starts open when a chosen add-on is in `more`.
  - Footer: summary `{minutes} min` / `{price} + ITBMS` from `panelTotals(treatments, addons, promotion)`. Main button: "Continuar sin complementos" with nothing picked, else the default. `onBack` = `back`.
  - On the main button: `track('booking_step_addons', { locale, locationId, meta: addonsStepMeta(addons, null) })`, then `next()`.
  - Loading: today's spinner line. Failed: the error line and "Reintentar"; the main button stays enabled and reads "Continuar sin complementos".
- [ ] **Step 5: Run** the funnel test, tsc and eslint on the changed files. Then `npx vitest run src/lib/bookingPanel` (Task 1's step test already covers the step order). Expected: PASS.
- [ ] **Step 6: Commit** `feat(panel): Complementos step for one person (behind FEATURES.addonsStep)`.

### Task 4: Add-ons for two in the panel's state (pure)

**Files:**
- Modify: `src/lib/bookingPanel/types.ts`: `PanelChoice.couples` becomes `{ companion: PanelTreatment; companionAddon?: PanelTreatment }`
- Modify: `src/lib/bookingPanel/store.ts` and `store.test.ts`
- Modify: `src/lib/bookingPanel/couplesStep.ts` and `couplesStep.test.ts`

**Interfaces — Produces:**

```ts
// store state (couples mode; the booker's add-on is addons[0], at most one)
couplesExtra: number            // 0 = "Sin complemento"; else the add-on length in minutes
companionAddon: PanelTreatment | null
companionAddonSame: boolean     // "El mismo que yo" for the add-on
setCouplesExtra(minutes: number): void        // clears both add-ons and the time; companionAddonSame = true
pickMineAddon(a: PanelTreatment): void        // addons = [a]; companionAddon follows while companionAddonSame
pickCompanionAddon(a: PanelTreatment | 'same'): void
// couplesStep.ts
export function couplesTotals(mine: PanelTreatment | null, companion: PanelTreatment | null,
  extras?: { mine: PanelTreatment | null; companion: PanelTreatment | null }): { minutes: number; priceCents: number } | null
/** "Siguiente" on the add-on step for two: no extra, or both add-ons chosen at exactly that length. */
export function couplesAddonsReady(extra: number, mine: PanelTreatment | null, companion: PanelTreatment | null): boolean
```

- [ ] **Step 1: Write the failing tests** in `store.test.ts`:
  - `open({ couples })` starts with `couplesExtra === 0`, `companionAddon === null`, `addons` = [].
  - `setCouplesExtra(15)`, then `pickMineAddon(piedras15)` → `addons` = [piedras15] and `companionAddon` = piedras15. Then `pickCompanionAddon(craneo15)` → `companionAddonSame` false and `companionAddon` = craneo15. Then `pickMineAddon(other15)` leaves `companionAddon` = craneo15.
  - `setCouplesExtra(10)` after picks → `addons` = [], `companionAddon` null, `companionAddonSame` true, `date`/`time` null.
  - Each of `setCouplesMinutes`, `pickMine`, `pickCompanion`, `setParty('one')` and `dropStaleCouples` → `couplesExtra` 0 and both add-ons cleared.
  - `toggleAddon` in couples mode still changes nothing.
  - `setLocation(newSpa, offeredIds)` in couples mode, when `companionAddon` or `addons[0]` is not in `offeredIds` → `couplesExtra` 0, both cleared, `notice` = `LOCATION_NOTICE`. When both are offered: kept.
  - `choice()` in couples mode with `couplesExtra` 15 and only the booker's add-on → null. With both → `{ addons: [piedras15], couples: { companion, companionAddon: craneo15 } }`. With `couplesExtra` 0 → today's object exactly (no `companionAddon` key).
  - `open({ resume })` with `couples: { companion, companionAddon }` and `addons: [a]` → `couplesExtra` = a's minutes and `companionAddonSame` = (ids equal).

  In `couplesStep.test.ts`:
  - `couplesTotals(relax60, relax60)` = `{ minutes: 60, priceCents: 2 × price }` (unchanged).
  - With extras piedras15 and craneo15 → minutes 75, and the price adds all four.
  - Same treatment and same add-on for both → price = 2 × (treatment + add-on).
  - `couplesAddonsReady(0, null, null)` = true; `(15, p15, null)` = false; `(15, p15, c15)` = true; `(15, p15, c10)` = false.
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/store.test.ts src/lib/bookingPanel/couplesStep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the state, actions and helpers above. `fresh` gains `couplesExtra: 0`, `companionAddon: null`, `companionAddonSame: true`.
- [ ] **Step 4: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(couples): add-ons for two in the panel state`.

### Task 5: The add-on step for two

**Files:**
- Create: `src/components/bookingPanel/StepCouplesAddons.tsx`
- Modify: `src/components/bookingPanel/BookingPanel.tsx`: `'addons'` in couples mode renders `StepCouplesAddons`
- Modify: `src/lib/bookingPanel/steps.ts` and `steps.test.ts`: couples gains `'addons'`

**Interfaces — Consumes:** `couplesExtraLengths`, `addonGroups`, `sharedCategory`, `addonBlurb` (Task 2); `setCouplesExtra`, `pickMineAddon`, `pickCompanionAddon`, `couplesExtra`, `companionAddon`, `companionAddonSame` (Task 4); `couplesTotals`, `couplesAddonsReady` (Task 4); `addonsStepMeta` (Task 3).

- [ ] **Step 1: Write the failing test** in `steps.test.ts`, replacing Task 1's couples lines: `panelSteps('couples', false)` = `['treatment', 'addons', 'spa', 'time']`, `stepAfter('couples', 'treatment', false)` = `'addons'`, `stepBefore('couples', 'spa', false)` = `'addons'`, `stepCounter('couples', 'time', false)` = `{ n: 4, of: 4 }`. Run `npx vitest run src/lib/bookingPanel/steps.test.ts`. Expected: FAIL. Then add `'addons'` to the couples list.
- [ ] **Step 1b: Build the component (§6.2), in the same style as `StepCouples`** (single-choice rows, `aria-pressed`, rows keyed `${seat}-${id}`).
  - Tiles "Sin complemento" and "+{n} min" for each `couplesExtraLengths(spa add-ons)`, in a `role="group"` labelled with the sub-heading.
  - With a length chosen, there are two lists of that length's add-ons. "Para ti" uses the booker's treatment category. "Para tu acompañante" opens with "El mismo que yo · {booker's pick}" and then its own list, using the companion's treatment category. Each list puts `first` before a "Ver más complementos (n)" fold.
  - Footer: left "{minutes} min · para dos" / "{minutes} min · for two"; right "{price} + ITBMS", from `couplesTotals(mine, companion, { mine: addons[0] ?? null, companion: companionAddon })`.
  - The main button is disabled until `couplesAddonsReady`. On press: `track('booking_step_addons', … addonsStepMeta(addons, { companionAddon }))`, then `next()`.
  - Load failure: the error line and "Reintentar". "Sin complemento" stays selectable and "Siguiente" stays enabled with it.
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel`, tsc and eslint on the changed files. Expected: PASS and clean.
- [ ] **Step 3: Commit** `feat(couples): Complementos step for two`.

### Task 6: Add-ons for two in the bag, the times and the recap

**Files:**
- Modify: `src/lib/bag/store.ts`: `BagSession.couples` becomes `{ companionService: BagService; companionAddon?: BagService }`
- Modify: `src/lib/bookingPanel/toBagSession.ts` and `toBagSession.test.ts`
- Modify: `src/lib/bag/appointmentPrice.ts` and `appointmentPrice.test.ts`
- Modify: `src/lib/bookingPanel/dateTimeStep.ts` (`recapLine`) and `dateTimeStep.test.ts`
- Modify: `src/components/bag/BagDrawer.tsx`
- Modify: `src/components/bookingPanel/StepDateTime.tsx`

**Interfaces — Produces:**

```ts
// src/lib/bag/appointmentPrice.ts
/** A couples appointment's two lines, one per person: their treatment, then " + " and their add-on when there is one. */
export function couplesLines(s: Pick<BagSession, 'services' | 'couples'>): [string, string] | null
// recapLine's c.couples becomes { companion: PanelTreatment; companionAddon?: PanelTreatment }
```

- [ ] **Step 1: Write the failing tests.**
  - `toBagSession` for two with `addons: [p15]` and `companionAddon: c15` → `services` = [mine, p15], and `couples` = `{ companionService, companionAddon: c15 }` as `BagService`s. `fromBagSession` gives back the same choice.
  - A bag saved before this build (no `companionAddon`) round-trips with no `companionAddon` key.
  - `sessionServices` for two = [mine, p15, companion, c15].
  - `sessionMinutes` for two with add-ons = 75; without = 60, as today.
  - `sessionPrice` for two = the sum of all four.
  - `couplesLines` = ['Mimosa Relax - 60 min + Extra Piedras Calientes (15 min)', 'Mimosa Relax - 60 min + Extra Craneo Facial (15 min)']; without add-ons, ['Mimosa Relax - 60 min', 'Mimosa Relax - 60 min'].
  - `recapLine` for two with add-ons = '{A} + {a} · {B} + {b} · 75 min · para dos · Dos terapeutas del equipo · {spa}'. Without add-ons, today's string exactly.
- [ ] **Step 2: Run** `npx vitest run src/lib/bag/appointmentPrice.test.ts src/lib/bookingPanel/toBagSession.test.ts src/lib/bookingPanel/dateTimeStep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `sessionMinutes` for two = the sum of the booker's `services` minutes (null when one is unknown).
- [ ] **Step 4: Wire the components.**
  - `BagDrawer` renders `couplesLines(session)` in its couples `<ul>`, keyed by position.
  - `StepDateTime` in couples mode:
    - The companion's therapists are asked with `[companion.id, companionAddon.id]` when there is an add-on, else `[companion.id]` as today.
    - `forTwo` = `couplesTotals(mine, companion, { mine: addons[0] ?? null, companion: companionAddon })`.
    - The recap passes `companionAddon`.
    - The times request already uses `availabilityQuery(location, [mine], addons)`, which gives the total minutes and the booker's ids. Leave it.
- [ ] **Step 5: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 6: Commit** `feat(couples): add-ons for two in the bag, times and recap`.

### Task 7: A couples choice gone stale (includes the parked 60↔90 loop)

**Files:**
- Modify: `src/lib/bookingPanel/couplesStale.ts` and `couplesStale.test.ts`
- Modify: `src/lib/bookingPanel/store.ts` (`dropStaleCouples`) and `store.test.ts`
- Modify: `src/components/bookingPanel/StepDateTime.tsx`

**Interfaces — Produces:**

```ts
export function couplesStalePicks(i: {
  mine: { id: number; durationMinutes: number } | null
  companion: { id: number; durationMinutes: number } | null
  mineAddon: { id: number; durationMinutes: number } | null
  companionAddon: { id: number; durationMinutes: number } | null
  main: Resource<ServiceRow[]> | undefined
  addons: Resource<ServiceRow[]> | undefined   // only read when an add-on is chosen
  ticked: Resource<number[]> | undefined
}): { mine: boolean; companion: boolean; addons: boolean } | null
// store
dropStaleCouples(stale: { mine: boolean; companion: boolean; addons: boolean }): void
```

Rules:
- A treatment is stale when it is no longer eligible, or when its catalogue minutes differ from the stored ones (the 60↔90 loop).
- The add-ons are stale when either chosen add-on is missing from the spa's add-on list, its catalogue minutes differ, or the two differ from each other.
- Null while a list it needs is loading or failed, or when nothing is stale.

`dropStaleCouples`:
- A stale treatment → step `'treatment'`, that pick cleared, extra and both add-ons cleared.
- Only add-ons stale → step `'addons'`, extra and both add-ons cleared, treatments kept.
- Date and time are cleared in every case.

- [ ] **Step 1: Write the failing tests.**
  - The same id with stored 60 against catalogue 90 → `{ mine: true, companion: false, addons: false }`.
  - Add-on id 148 missing from the add-on list → `addons: true`.
  - Add-on minutes 15 against catalogue 20 → `addons: true`.
  - No add-ons chosen and `addons` undefined → not null-blocked (it answers from main and ticked alone).
  - An add-on chosen and `addons` loading → null.
  - All good → null.
  - Store: `dropStaleCouples({ mine: false, companion: false, addons: true })` → step `'addons'`, `treatments` kept, `couplesExtra` 0.
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/couplesStale.test.ts src/lib/bookingPanel/store.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, and wire it in `StepDateTime`: load the spa's add-on list only when an add-on is chosen, and pass all three.
- [ ] **Step 4: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `fix(couples): a stale treatment length or add-on goes back to its step`.

### Task 8: Reserving for two with add-ons

**Files:**
- Modify: `src/lib/bookingPanel/reserveOutcome.ts` (`reserveRequestBody`) and `reserveOutcome.test.ts`
- Modify: `src/app/api/checkout/reserve/route.ts` (`checkCouples` and the body sent to booking) and `route.test.ts`

**Interfaces:**
- Body to `/api/checkout/reserve` for two:
  - `services`: [booker treatment] or [booker treatment, booker add-on].
  - `couples.companionAddon?: { sessionTypeId; name; duration? }`.
- Body sent on to `/api/mindbody/book`:
  - `services`: [mine, mineAddon?] with catalogue names and lengths.
  - `totalDuration` = treatment length + add-on length (0 when none).
  - `couples: { companionName, companionService, companionAddon? }`.
- `CouplesBooking` gains `mineAddon?: { sessionTypeId: number; name: string; duration: number }` and `companionAddon?: { … }`.

- [ ] **Step 1: Write the failing tests.**
  - `reserveRequestBody` for a couples bag with add-ons: `services` has two entries with durations, and `couples.companionAddon` = `{ sessionTypeId, name, duration }`. A bag without add-ons gives today's body exactly.
  - Route, with `getServices` and `getAddons` stubbed: valid add-ons of 15 for both → the book call's `services` = [mine 60, p15], `totalDuration` 75, and `couples.companionAddon` from the catalogue.
  - Each of these returns 400 `couples_invalid` and never calls the book route:
    - `services` of 3 entries
    - a booker add-on without `companionAddon`
    - a `companionAddon` without a booker add-on
    - an add-on id not in `getAddons`
    - add-ons of 15 and 10
    - a shown add-on duration of 15 against catalogue 20
    - an add-on id that is a treatment id
  - A treatment of 75 minutes is still refused. A total of 75 (60 + 15) is accepted.
  - `getAddons` throwing → today's 500 "No pudimos verificar los tratamientos. Intenta de nuevo."
- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/reserveOutcome.test.ts src/app/api/checkout/reserve/route.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `getAddons(locationId)` is read only when the body carries an add-on. The checks come after today's checks, in the order of spec §8.2.
- [ ] **Step 4: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(couples): reserve checks add-ons for two`.

### Task 9: `bookCouple` books a chain per person

**Files:**
- Modify: `src/lib/booking/bookCouple.ts` and `bookCouple.test.ts`

**Interfaces — Produces** (replaces today's `mine`/`companion`/`qualified`/result shapes):

```ts
export interface SeatChain { sessionTypeId: number; duration: number; addon?: { sessionTypeId: number } }
export interface CoupleBookingInput {
  clientId: string; locationId: number; startDateTime: string
  mine: SeatChain; companion: SeatChain
  notes: { booker: string; companion: string }
}
export interface CoupleBookingDeps {
  freeStaff(): Promise<number[]>
  /** Who can do every id of the list at that spa, with their names. */
  qualified(sessionTypeIds: number[]): Promise<{ id: number; name: string }[]>
  add(a: AddRequest): Promise<{ success: boolean; appointment?: BookedAppointment; error?: string }>
  remove(appointmentId: number): Promise<boolean>
  retryable(error: string | undefined): boolean
}
type Booked = { appointmentIds: number[]; staffId: number; staffName: string | null }
export type CoupleBookingResult =
  | { ok: true; booker: Booked; companion: Booked }
  | { ok: false; reason: 'unavailable' | 'failed'; error?: string; leftoverAppointmentIds?: number[] }
```

Behaviour:
- **Pairs.** `couplePairs(free, qualified(mine ids), qualified(companion ids))`. Ask once when both chains have the same ids.
- **Booking one attempt.** Book the booker's treatment at the start with x, then the booker's add-on at start + `mine.duration` with x, then the same for the companion with y. Every appointment of a person carries that person's note.
- **A refusal in the attempt.** Remove every appointment already added in this attempt, newest first.
  - If any removal fails: stop with `reason: 'failed'` and `leftoverAppointmentIds` = the ones not removed.
  - If the refusal is retryable: refuse the therapist whose chain was refused (x or y) and try the next pair, at most `MAX_PAIR_ATTEMPTS` pairs.
- **Names.** `staffName` comes from Mindbody's answer (today's `staffName(appointment)`), else the name in that seat's qualified list by staff id, else null.

- [ ] **Step 1: Write the failing tests**, keeping today's tests adapted to the new shapes:
  - Chain success: `add` is called four times in the order booker treatment, booker add-on, companion treatment, companion add-on. The add-on starts are start + 60 min (`'2026-12-14T11:30:00'` → `'2026-12-14T12:30:00'`). The result's `appointmentIds` are per seat in that order.
  - The companion's add-on is refused (retryable) → the three added are removed newest first, then the next pair books.
  - The companion's add-on is refused and the booker's add-on removal fails → `{ ok: false, reason: 'failed', leftoverAppointmentIds: [bookerAddonId] }`, and the others are still attempted.
  - Every pair is refused → `reason: 'unavailable'` after 3 attempts.
  - No add-ons → exactly two `add` calls, as today.
  - Mindbody's answer has no `Staff` → `staffName` = the name from the qualified list.
  - `qualified` is called with `[treatmentId, addonId]` per seat, and once when both seats are equal.
- [ ] **Step 2: Run** `npx vitest run src/lib/booking/bookCouple.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test and eslint. Expected: PASS. Then `npx tsc --noEmit`. Expected: errors only at `bookForTwo`'s call in `src/app/api/mindbody/book/route.ts`, which Task 10 updates. tsc must be clean at the end of Task 10.
- [ ] **Step 5: Commit** `feat(couples): bookCouple books each person's treatment and add-on`.

### Task 10: The booking route for two with add-ons

**Files:**
- Modify: `src/app/api/mindbody/book/route.ts`: `readCouples`, `bookForTwo`, rows, texts
- Modify: `src/app/api/mindbody/book/route.test.ts`
- Create: `src/lib/booking/couplesText.ts`, `src/lib/booking/couplesText.test.ts`

**Interfaces — Produces:**

```ts
// src/lib/booking/couplesText.ts
/** WhatsApp's services line for two (Global Constraints): today's text without add-ons. */
export function couplesServicesText(companionName: string, mine: string[], theirs: string[]): string
/** One line per person for the email and the reschedule notice: "A + a". */
export function couplesPersonLines(mine: string[], theirs: string[]): [string, string]
```

`readCouples(raw, services, totalDuration)`:
- `services` has 1 or 2 entries (the second is the booker's add-on).
- `couples.companionAddon` is present exactly when there are 2.
- Treatments are equal and `isCouplesLength`. Add-ons are equal, a positive length, and an id other than any treatment.
- `totalDuration`, when sent, = treatment + add-on.
- The 60/90 guard is on the treatment, never the total.

Rows:
- `services` written in the order booker treatment, booker add-on, companion treatment, companion add-on. Each entry has `seat`, add-on entries have `isAddon: true`, and `therapistName` is set once booked.
- `mindbody_appointment_ids` in the same order.
- `total_requested` and `total_booked` = the number of appointments.
- `total_duration` = treatment + add-on.
- The `FAIL-` row: `mindbody_appointment_ids` = `leftoverAppointmentIds ?? []`, and `total_booked` = their count. Each leftover is logged by id.

Texts:
- WhatsApp: `couplesServicesText`, with `totalDuration` = the total.
- Email fallback: `services: couplesPersonLines(…)`.

- [ ] **Step 1: Write the failing tests.**
  - `couplesServicesText('Ana', ['A'], ['B'])` = '💑 Cita en pareja con Ana: A + B'.
  - `couplesServicesText('Ana', ['A', 'a'], ['B', 'b'])` = '💑 Cita en pareja con Ana: A + a / B + b'.
  - `couplesPersonLines(['A', 'a'], ['B'])` = ['A + a', 'B'].
  - Route, with every dependency stubbed as in today's couples tests:
    - A body with add-ons → `bookCouple` gets chains with `duration` 60 and `addon` ids. The confirmed row has 4 ids, 4 services with seats, add-on entries `isAddon: true`, `total_duration` 75, `total_booked` 4, and both therapist names.
    - `readCouples` refuses a total of 70 with treatments of 60 and add-ons of 15, a 75-minute treatment, and add-ons of 15 and 10.
    - A failure with two leftovers → the `FAIL-` row has those 2 ids and `total_booked` 2.
    - The companion's name appears in no `console.*` call (capture them).
    - A couples body without add-ons → the same row and texts as today, except `therapistName` and `therapist_name` filled from the qualified list when Mindbody gives none.
- [ ] **Step 2: Run** `npx vitest run src/lib/booking/couplesText.test.ts src/app/api/mindbody/book/route.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `bookForTwo`'s `qualified` dep = `getQualifiedStaff(locationId, ids)` mapped to `{ id, name }`.
- [ ] **Step 4: Run** the tests, then `npx tsc --noEmit` (now clean with Task 9) and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(couples): book route books add-ons for two; therapist names kept`.

### Task 11: Site bookings recognised by seat; links act on every appointment

**Files:**
- Modify: `src/lib/booking/couples.ts` and `couples.test.ts`
- Modify: `src/lib/booking/pairLookup.ts` and `pairLookup.test.ts`
- Modify: `src/app/api/cita/cancelar/route.ts` and `route.test.ts`
- Modify: `src/app/api/cita/confirmar/route.ts` and `route.test.ts`

**Interfaces — Produces:**

```ts
// src/lib/booking/couples.ts
/** A couples row the site made (MIM-, is_couples, 2 or 4 ids, one service per id, every service with a seat, both seats, the same count per seat): each seat's ids in row order, its treatment first. Null otherwise. */
export function siteCouplesSeats(row: PairRowLike | null | undefined): { booker: number[]; companion: number[] } | null
/** The two treatments [booker, companion] of such a row (the first id of each seat); null otherwise. Same answer as today for 2-id rows. */
export function sitePairIds(row: PairRowLike | null | undefined): [number, number] | null
/** What a cita link does (D2): `required` must succeed (the asked id, then for two the other seat's treatment), `others` are attempted and only logged when they fail. Null when the row is not a confirmed MIM- row holding `askedId` (then: the single action, as today). */
export function linkActions(row: (PairRowLike & { status?: string }) | null | undefined, askedId: number): { required: number[]; others: number[] } | null
// src/lib/booking/pairLookup.ts — replaces pairIdsFor
/** The confirmed bookings row holding `appointmentId` (any of its ids), or null. Throws when the read fails. */
export async function siteBookingRowFor(supabase: SupabaseClient, appointmentId: number): Promise<(PairRowLike & { status: string }) | null>
```

- [ ] **Step 1: Write the failing tests.**
  - `siteCouplesSeats` on a 4-id row (seats booker, booker, companion, companion) → `{ booker: [1, 2], companion: [3, 4] }`. On a 2-id row → `{ booker: [1], companion: [2] }`.
  - Null for: 3 ids; ids not equal to the services count; an `MB-` number; `is_couples` false; seats 3 + 1.
  - `sitePairIds` on the 4-id row → [1, 3]. Every existing `sitePairIds` test stays and passes.
  - `linkActions`:
    - A single `MIM-` row [10, 11] asked 10 → `{ required: [10], others: [11] }`; asked 11 → `{ required: [11], others: [10] }`.
    - A couples 4-id row asked 1 → `{ required: [1, 3], others: [2, 4] }`; asked 2 → `{ required: [2, 1, 3], others: [4] }`.
    - The legacy 2-id pair asked 2 → `{ required: [2, 1], others: [] }`.
    - An `MB-` row → null. A `failed` row → null.
  - Cancel route, with Mindbody and Supabase stubbed:
    - A single row [10, 11] where removing 11 fails → redirect `status=cancelada`, and the log carries `{ appointmentId: 11 }` and the booking number, no client details.
    - Removing 10 fails → the error redirect.
    - Couples 4 ids → all four removed in order [1, 3, 2, 4]; if 3 fails → the error.
    - The lookup throws → only the asked id, as today.
  - Confirm route: the same four cases with `confirmAppointment`.
- [ ] **Step 2: Run** `npx vitest run src/lib/booking/couples.test.ts src/lib/booking/pairLookup.test.ts src/app/api/cita`. Expected: FAIL.
- [ ] **Step 3: Implement.** Both routes run `required` first in order, then `others`. The answer succeeds when every `required` action succeeded.
- [ ] **Step 4: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(booking): cita links act on every appointment of a site booking`.

### Task 12: The sync and reminder jobs read four-id pairs

**Files:**
- Modify: `src/app/api/cron/sync-appointments/route.ts` and `route.test.ts`
- Modify: `src/app/api/cron/reminders/route.ts` and `route.test.ts`

**Interfaces — Consumes:** `siteCouplesSeats`, `sitePairIds` (Task 11); `couplesServicesText`, `couplesPersonLines` (Task 10).

Changes:
- **Cancellation.** In both jobs, a site couples row counts as gone only when none of the ids of `siteCouplesSeats` is live. Single rows: unchanged.
- **Moved times (sync).** Unchanged code: it acts only when both treatments (`sitePairIds`) are live at the same new start. It now works for 4-id rows through `sitePairIds`.
- **Reschedule notice for two.** Services text `💑 Cita en pareja: ` + `couplesPersonLines(…).join(' / ')`. Length = the sum of the booker seat's service durations, once (today's `[...new Set(durations)].join(' y ')` stays only when no service is `isAddon`).
- **Reminder links** carry the first live treatment of `sitePairIds` (unchanged rule).

- [ ] **Step 1: Write the failing tests.**
  - Sync: a 4-id couples row where only the booker's add-on is live → not cancelled. None live → cancelled once. Both treatments live at a new start with the add-ons → rescheduled, and the notice's length is 75 and its services line names both people's chains.
  - Reminders: the same "only an add-on live" case → not cancelled, and the link id = the first live treatment.
  - Every existing test of both jobs stays and passes.
- [ ] **Step 2: Run** `npx vitest run src/app/api/cron/sync-appointments src/app/api/cron/reminders`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, tsc and eslint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(couples): sync and reminders read pairs with add-ons`.

### Task 13: Whole-branch checks and a local browser pass

**Files:** none changed unless a check finds a fault. A fault is fixed test-first in the task that owns it.

- [ ] **Step 1: Run the full checks.** `npx vitest run > <workspace>/vitest.txt 2>&1; tail -5 <workspace>/vitest.txt`, then `npx tsc --noEmit`, then `npx eslint .` Expected: all tests pass, tsc exits 0, and eslint shows 0 errors (warnings only in files this branch did not touch).
- [ ] **Step 2: Start a local copy** on port 3200 with `TZ=UTC` (memory: worktree-session-setup; a symlinked `.env.local`, removed afterwards). Feed it the couples list with a page fetch shim. Reserve nothing.
- [ ] **Step 3: Check, with the switch off:** plain `/reservar` is today's panel, with the add-on list under the treatment and "Paso N de 4".
- [ ] **Step 4: Check with the switch flipped locally** (do not commit the flip):
  - Step 2 "Complementos": matching add-ons first for a massage and for a facial, "Ver más complementos (n)", "Continuar sin complementos" changing to "Siguiente", the footer total, and "Paso N de 5".
- [ ] **Step 5: Check couples through `/reservar?couples=1`:**
  - The tiles, the two lists, "El mismo que yo", the footer "75 min · para dos" and its price.
  - The day-and-time step offering times for two.
  - The bag lines "A + a" / "B + b" at 75 min.
  - The bag's localStorage holding no name.
- [ ] **Step 6: Desktop and console.** Check desktop at 1280 px. The console may show nothing new beyond the known signed-out 401 from `/api/portal/client-id`.
- [ ] **Step 7: Clean up.** Restore anything the dev server rewrote (`next-env.d.ts`, `.next/types`), remove the symlink, and record the results in the ledger.
