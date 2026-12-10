# Booking Panel Step 1: Sections and Price Tiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Step 1 of the booking panel offers promotions, the recommended treatments and the categories as price tiles with a description one tap away, as the old widget did.

**Architecture:** The rules (which treatments are recommended, what a tile says, the count lines) are pure functions beside the step's existing ones. The recommended ids come from one small route over the menu's cached list. `StepTreatment` keeps its behaviour (what a tap does) and changes only how the list is laid out; the tile and the details view are two small components.

**Tech Stack:** Next.js 16.3 App Router, React 19, TypeScript, zustand, vitest (node environment), Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-09-booking-panel-step1-sections-design.md` (approved 2026-12-09).

**Workspace:** worktree `.worktrees/panel-sections`, branch `feat/panel-sections`, cut from `feat/wati-ai-receptionist` at `947c60c07`; `npm ci` done.

## Global Constraints

- What a tap does is unchanged: a treatment tile calls `addTreatment(toPanelTreatment(row))`; a promotion card calls the step's `pickPromotion`; reschedule mode shows no list. Existing tests are not weakened.
- Copy stays inline (`en ? '…' : '…'`). No emoji. Exact strings (ES / EN):
  - "Promociones activas" / "Active promotions"; "1 oferta especial", "{n} ofertas especiales" / "1 special offer", "{n} special offers"
  - "Nuestras recomendaciones" / "Our recommendations"; "1 tratamiento destacado", "{n} tratamientos destacados" / "1 featured treatment", "{n} featured treatments"
  - categories: "1 tratamiento", "{n} tratamientos" / "1 treatment", "{n} treatments"
  - "Desde $79" / "From $79"; lengths "60 · 90 min"
  - "Ver {n} tratamientos incluidos" ("Ver 1 tratamiento incluido") / "See the {n} treatments included" ("See the 1 treatment included"); "Ocultar los tratamientos incluidos" / "Hide the treatments included"
  - ⓘ label "Detalles de {name}" / "Details of {name}"; "Incluye" / "Includes"; "Elegir este tratamiento" / "Choose this treatment"; "Elegir esta promoción" / "Choose this promotion"; "Cerrar" / "Close"
  - kinds: "Masaje", "Facial", "Ritual" / "Massage", "Facial", "Ritual"
- Tap targets at least 44 px; every toggle has `aria-expanded` and `aria-controls`; the details view keeps Tab inside itself and closes on Escape without closing the panel.
- Next.js 16.3: read the matching page in `node_modules/next/dist/docs/` before writing framework code.
- Never `git add` `.next/`, `node_modules/`, `.claude/launch.json`, `.env.local`, `tsconfig.tsbuildinfo`; add by explicit path. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. No push.
- Checks for every task: `npx vitest run <the task's test files>`, then `npx tsc --noEmit` and `npx eslint <changed files>` clean.

## Review Focus

1. **No recommendations to show** (none starred, the read failed, or the route answers 503): the section is absent and promotions and categories behave as today. Tests: Task 1 (`recommendedRows` with no ids), Task 2 (route 503).
2. **A starred treatment the spa's list lacks** (hidden since, or not bookable online): no tile, no gap. Test: Task 1.
3. **A treatment already chosen** is not offered again as a recommendation, in any length. Test: Task 1.
4. **A category tile never promises a price for a length not picked:** more than one length says "Desde". Test: Task 1 (`tileOffer`).
5. **A promotions answer from before this change** (no `includes`, no descriptions) still lists the promotions. Test: Task 1 (`toPromotionRows`).

---

### Task 1: The rules

**Files:**
- Modify: `src/lib/bookingPanel/treatmentStep.ts`, `treatmentStep.test.ts`, `src/lib/bookingPanel/promotionList.ts`, `promotionList.test.ts`

**Interfaces — Produces:**

```ts
// treatmentStep.ts
/** The starred treatments the spa lists, each in the length starred, highest price first; none already chosen in any length; never an add-on. */
export function recommendedRows(main: ServiceRow[], ids: readonly number[], chosen: PanelTreatment[]): ServiceRow[]
/** "Masaje" / "Facial" / "Ritual" for the tile of a mixed list; null for any other category. */
export function kindLabel(category: string, en: boolean): string | null
/** What a category tile says: every length offered (ascending, each once) and whether the price is a "from" price (more than one length). */
export function tileOffer(row: ServiceRow, all: PanelTreatment[]): { minutes: number[]; from: boolean }
/** "60 · 90 min"; "60 min"; '' when no length is known. */
export function minutesLabel(minutes: readonly number[]): string
export type SectionKind = 'promotions' | 'recommended' | 'category'
export function countLabel(kind: SectionKind, n: number, en: boolean): string
/** `key` added to the open list, or taken out of it. */
export function toggled(open: readonly string[], key: string): string[]

// promotionList.ts — PanelPromotionRow gains
descriptionEs: string   // '' when missing
descriptionEn: string   // '' when missing
includes: string[]      // [] when missing; only non-empty strings kept
export function promotionDescription(p: Pick<PanelPromotionRow, 'descriptionEs' | 'descriptionEn'>, en: boolean): string // EN falls back to ES
```

- [ ] **Step 1: Write the failing tests**

```ts
const main = [
  row(1, 'Mimosa Relax - 60 min', 60, 7900, 'Masajes'),
  row(2, 'Mimosa Relax - 90 min', 90, 10900, 'Masajes'),
  row(3, 'Day Spa - 150 min', 150, 16900, 'Rituales Mimosa'),
  row(4, 'Facial Profundo', 60, 7900, 'Faciales'),
]
expect(recommendedRows(main, [2, 4, 3], []).map((r) => r.id)).toEqual([3, 2, 4])       // highest price first, the starred length
expect(recommendedRows(main, [4, 1], []).map((r) => r.id)).toEqual([4, 1])             // same price: the list's order... (4 before 1 only if main lists it so; assert with main order)
expect(recommendedRows(main, [], [])).toEqual([])
expect(recommendedRows(main, [99, 3], []).map((r) => r.id)).toEqual([3])               // not in the spa's list
expect(recommendedRows(main, [2, 3], [t(1, 'Mimosa Relax - 60 min', 60, 7900)]).map((r) => r.id)).toEqual([3]) // chosen in another length
expect(recommendedRows([{ ...main[0], isAddon: true }], [1], [])).toEqual([])

expect(kindLabel('Masajes', false)).toBe('Masaje');           expect(kindLabel('Masajes', true)).toBe('Massage')
expect(kindLabel('Faciales', false)).toBe('Facial')
expect(kindLabel('Rituales Mimosa', false)).toBe('Ritual');   expect(kindLabel('Paquetes de Masajes', false)).toBe('Ritual')
expect(kindLabel('Eventos', false)).toBeNull();               expect(kindLabel('', true)).toBeNull()

expect(tileOffer(main[0], main)).toEqual({ minutes: [60, 90], from: true })
expect(tileOffer(main[3], main)).toEqual({ minutes: [60], from: false })
expect(tileOffer({ ...main[3], durationMinutes: 0 }, [])).toEqual({ minutes: [], from: false })
expect(minutesLabel([60, 90])).toBe('60 · 90 min'); expect(minutesLabel([60])).toBe('60 min'); expect(minutesLabel([])).toBe('')

expect(countLabel('promotions', 1, false)).toBe('1 oferta especial');   expect(countLabel('promotions', 2, false)).toBe('2 ofertas especiales')
expect(countLabel('promotions', 1, true)).toBe('1 special offer');      expect(countLabel('promotions', 3, true)).toBe('3 special offers')
expect(countLabel('recommended', 6, false)).toBe('6 tratamientos destacados'); expect(countLabel('recommended', 1, false)).toBe('1 tratamiento destacado')
expect(countLabel('recommended', 6, true)).toBe('6 featured treatments')
expect(countLabel('category', 11, false)).toBe('11 tratamientos');      expect(countLabel('category', 1, true)).toBe('1 treatment')

expect(toggled(['a'], 'b')).toEqual(['a', 'b']); expect(toggled(['a', 'b'], 'a')).toEqual(['b'])

// promotionList
expect(toPromotionRows({ promotions: [row] })[0]).toMatchObject({ descriptionEs: '', descriptionEn: '', includes: [] })   // an answer from before this change
expect(toPromotionRows({ promotions: [{ ...row, descriptionEs: 'Texto', includes: ['Relax', '', 7, 'Facial ×2'] }] })[0])
  .toMatchObject({ descriptionEs: 'Texto', includes: ['Relax', 'Facial ×2'] })
expect(promotionDescription({ descriptionEs: 'Texto', descriptionEn: '' }, true)).toBe('Texto')
expect(promotionDescription({ descriptionEs: 'Texto', descriptionEn: 'Text' }, true)).toBe('Text')
```

- [ ] **Step 2: Run** `npx vitest run src/lib/bookingPanel/treatmentStep.test.ts src/lib/bookingPanel/promotionList.test.ts` — FAIL (not exported).
- [ ] **Step 3: Implement.** `recommendedRows` keeps `main`'s order among equal prices (stable sort) and uses `lengthStem` for "already chosen"; `tileOffer` uses `lengthOptions`.
- [ ] **Step 4: Run** — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(booking-panel): rules for step 1's sections (recommended, tile, counts)`.

---

### Task 2: The recommended ids, and what a promotion includes

**Files:**
- Modify: `src/lib/treatments.ts`, `src/lib/treatments.test.ts`
- Create: `src/app/api/booking/recommended/route.ts`, `route.test.ts`
- Modify: `src/app/api/booking/promotions/route.ts`, `route.test.ts`

**Interfaces — Produces:**

```ts
// treatments.ts
/** The treatments starred as recommended among the visible ones, in the menu's order. Throws when the menu cannot be read. */
export async function topPickIdsOrThrow(): Promise<number[]>
// GET /api/booking/recommended -> 200 { ids: number[] } | 404 (booking panel off) | 503 { error: 'No disponible' }
// GET /api/booking/promotions: each promotion also carries descriptionEs, descriptionEn, includes
```

- [ ] **Step 1: Write the failing tests.** `treatments.test.ts` (its existing stand-in for the cached read): rows `[{ id 1, is_top_pick true }, { id 2, is_top_pick false }, { id 3, is_top_pick true }]` → `[1, 3]`; a failed read → rejects. `recommended/route.test.ts`, modelled on the promotions route's test: 200 `{ ids: [1, 3] }`; 503 when `topPickIdsOrThrow` rejects (console.error stubbed); 404 and no read when `FEATURES.bookingPanel` is false. `promotions/route.test.ts`: the expected row gains `descriptionEs: 'Texto', descriptionEn: '', includes: ['Relax']` (the title of the first test becomes "…with what the panel's list and details show").
- [ ] **Step 2: Run** `npx vitest run src/lib/treatments.test.ts src/app/api/booking` — FAIL.
- [ ] **Step 3: Implement.** `topPickIdsOrThrow` reads through `readAllVisibleTreatments` (cached, cleared by an admin save). The route logs `booking panel recommendations not read: <message>` on failure.
- [ ] **Step 4: Run** — PASS; Global checks.
- [ ] **Step 5: Commit** `feat(booking-panel): the recommended treatments' ids; promotions carry their details`.

---

### Task 3: The sections, the tile, the details view

**Files:**
- Modify: `src/components/bookingPanel/usePanelData.ts`, `src/components/bookingPanel/StepTreatment.tsx`
- Create: `src/components/bookingPanel/TreatmentTile.tsx`, `src/components/bookingPanel/TreatmentDetailsDialog.tsx`

**Interfaces:**
- Consumes: Task 1's functions, `GET /api/booking/recommended`.
- Produces:

```ts
// usePanelData.ts — modelled on usePromotions (cache key 'recommended'); undefined while loading, { status: 'error' } when the read failed
export function useRecommended(wanted: boolean): Resource<number[]> | undefined
// TreatmentTile.tsx
export function TreatmentTile(p: { name: string; kind?: string | null; price: string; minutes: string; onPick(): void; info?: { label: string; onOpen(): void } }): JSX.Element
// TreatmentDetailsDialog.tsx — over the panel, like AppointmentConflictDialog (absolute inset-0 z-20, role="dialog", aria-modal, labelled by its title, focus on the first button, focus returned to the opener, Tab kept inside over buttons and links, Escape = onClose with the key handled)
export interface PanelDetails { title: string; meta: string; description: string; includes: string[] }
export function TreatmentDetailsDialog(p: { locale: string; details: PanelDetails; action?: ReactNode; onClose(): void }): JSX.Element
```

- [ ] **Step 1: `useRecommended`** — ids kept only when numbers; asked only in `book` and `promotion` mode.
- [ ] **Step 2: `TreatmentTile`** — a white card (`rounded-xl border border-beige-300`, gold border on hover); the name is the tile's button, stretched over the card (the strip's `CardButton` pattern); kind in 11 px gold-700; price `text-lg font-bold`; a clock and the minutes; the ⓘ above the stretched target with a 44 px hit area.
- [ ] **Step 3: `TreatmentDetailsDialog`.**
- [ ] **Step 4: `StepTreatment`.**
  - Open sections: `useState({ first: [PROMOTIONS_GROUP, RECOMMENDED_GROUP], more: [] as string[] })`, the phase being `treatments.length === 0 ? 'first' : 'more'`; toggles through `toggled`.
  - Order inside the list: promotions block (only when `offerPromotions` and there are some), recommendations block (when `recommendedRows(...)` is not empty), then `byCategory(addable)`.
  - The two blocks: `rounded-2xl border border-gold-200 bg-gold-50 p-2.5`, a header button (icon, title, `countLabel`, chevron) and, open, their content. Category headers keep today's look with `countLabel('category', n, en)` after the name.
  - Promotion card: white card; the name is the stretched pick button unless `!bookableOnline` (then plain text and the WhatsApp link, as today); price; "{min} min"; the includes toggle and its list when `includes.length > 0`; ⓘ when it has a description or includes. Loading spinner and the "No pudimos abrir esta promoción en línea." line as today.
  - Tiles: `grid grid-cols-2 gap-2`. Recommended: `kindLabel`, exact price and "{min} min". Category: `tileOffer` → "Desde $79" when `from`, `minutesLabel`.
  - Details: one `details` state (`{ kind: 'treatment', row } | { kind: 'promotion', promo }`); the dialog is rendered after `<PanelFooter>`. Its action is "Elegir este tratamiento" (adds and closes), "Elegir esta promoción" (closes, then `pickPromotion`), or the WhatsApp link for a promotion reception books.
- [ ] **Step 5: Run** `npx vitest run src/lib/bookingPanel src/components/bookingPanel src/app/api/booking` — PASS; Global checks.
- [ ] **Step 6: Commit** `feat(booking-panel): step 1 shows promotions, recommendations and categories as price tiles`.

---

### Task 4: The whole thing, checked

- [ ] **Step 1:** `npm test` — every test passes. `npx tsc --noEmit` — exit 0. `npm run lint` — no new warning or error.
- [ ] **Step 2: In the browser** (preview of the worktree on port 3200, `TZ=UTC`, `.env.local` symlinked to the root's; read-only pages; 375 px wide, then desktop): open the panel from `/es/reservar`. See the two open blocks and the closed categories; open a category; a tile with two lengths says "Desde"; ⓘ opens the details, Escape closes them and the panel stays; "Elegir este tratamiento" chooses it; the sections then sit closed under "Añade otro tratamiento · opcional" without the promotions; pick a promotion from its card; `/en/reservar` for the English strings. No console errors. **No booking is made.**
- [ ] **Step 3:** A fresh reviewer reads the whole branch against the spec.
- [ ] **Step 4:** Report what was seen and what is the owner's (landing it, deploying it).
