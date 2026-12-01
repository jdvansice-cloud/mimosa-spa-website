# Promotion Quantities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can put the same treatment more than once in a promotion; the site shows the quantities, and such promotions are WhatsApp-only (not bookable in the widget or by Camila) until couples booking exists.

**Architecture:** Quantity is repetition: a treatment's id and name appear N times in `promotions.mindbody_service_ids` and `promotions.services`, the same convention gift cards use. One pure module (`src/lib/promotions/quantities.ts`) owns collapsing, totals and the "bookable online" rule; the admin form, the public cards, the booking widget, the `with-services` route and Camila all ask it. No migration.

**Tech Stack:** Next.js 16.3 App Router, React 19, Tailwind, Supabase (service role), next-intl, vitest (node environment, `src/**/*.test.ts` only — no component tests).

**Spec:** `docs/superpowers/specs/2026-12-01-promotion-quantities-design.md`

## Global Constraints

- **No database migration.** `mindbody_service_ids INTEGER[]` and `services TEXT[]` already accept repeats.
- Repeats are stored **grouped**: all copies of a treatment adjacent, treatments in first-added order.
- "Has quantities" is decided on **ids only** (`mindbody_service_ids`), never on names. Supabase may hand ids back as strings; always normalise with `Number()`.
- The Mindbody import (`importPromoCode`) keeps bringing **one of each**.
- Duration counts each **distinct** treatment once. Original price counts every copy.
- The block is its own rule in `isPromoBookableOnline`; do **not** read `FEATURES.parejas`.
- Quantity per treatment is an integer from 1 to `MAX_PROMO_QTY = 10`.
- Admin and booking-widget copy is hardcoded Spanish; public promotion cards use next-intl (`src/messages/es.json`, `en.json`).
- Reuse `collapseTreatmentNames` / `formatTreatmentLine` / `formatTreatmentNames` from `src/lib/giftcards/treatments.ts` for names ("2× Name"); do not write a second name collapser.
- Never `git add` `.next/`, `node_modules/`, or files with a space in the name. Never push. Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Before each commit: `npx vitest run <the task's test files>`, `npx tsc --noEmit`, `npm run lint` (0 errors).

## Review Focus

1. **A promotion saved before this change (no repeats)** opens in the form with quantity 1 on every treatment and the same original price and duration as before. → Task 1 test `promoTotals without repeats equals the plain sums`.
2. **Ids arriving as strings** (`["49","49"]`) are still detected as a repeat. → Task 1 test `treats string ids as numbers`.
3. **A treatment retired from the Mindbody catalogue** but still listed on a promotion does not crash the totals and does not hide a repeat. → Task 1 test `skips ids missing from the catalogue`.
4. **A promotion imported with names only (no matched ids)** stays bookable-as-today and never shows a stepper. → Task 1 test `no ids means no quantities`.
5. **Camila calls `book` for a quantity promotion anyway** (by title, or with repeated `promo_service_ids`). → Task 5 tests `book refuses a reception-only promotion` and `book refuses repeated promo_service_ids`.

---

## File structure

| File | Responsibility |
|---|---|
| `src/lib/promotions/quantities.ts` (+ `quantities.test.ts`) | Pure rules: collapse/expand ids, set a quantity, totals, has-quantities, bookable-online |
| `src/app/admin/promociones/page.tsx` | `−  n  +` per treatment, totals via the module, WhatsApp-only note |
| `src/components/promotions/PromotionCard.tsx`, `PromotionBookingButton.tsx` | "2× Name" lines; WhatsApp button for quantity promotions |
| `src/messages/es.json`, `en.json` | Prefilled WhatsApp message |
| `src/components/admin/giftcards/GiftCardForm.tsx` | Promotion rows show the collapsed text |
| `src/app/api/promotions/[id]/with-services/route.ts`, `src/components/booking/steps/ServiceStep.tsx` | Online-booking block |
| `src/lib/wati-agent/promotions.ts`, `knowledge.ts`, `prompt.ts`, `tools/execute.ts` (+ their tests) | Camila sees quantities and hands the booking off |

---

### Task 1: Quantity rules module

**Files:**
- Create: `src/lib/promotions/quantities.ts`
- Test: `src/lib/promotions/quantities.test.ts`

**Interfaces:**
- Produces:
  - `MAX_PROMO_QTY = 10`
  - `interface ServiceLine { id: number; qty: number }`
  - `type IdList = ReadonlyArray<number | string> | null | undefined`
  - `collapseServiceIds(ids: IdList): ServiceLine[]` — first-seen order, non-numeric entries dropped
  - `expandServiceLines(lines: readonly ServiceLine[]): number[]` — grouped repetition
  - `setServiceQuantity(ids: IdList, id: number, qty: number): number[]` — `qty` is truncated and clamped to `0..MAX_PROMO_QTY`; 0 removes the treatment; an unknown id is appended; other treatments keep their position
  - `promoHasQuantities(p: { mindbody_service_ids?: IdList }): boolean`
  - `isPromoBookableOnline(p: { mindbody_service_ids?: IdList }): boolean` — `!promoHasQuantities(p)`; the single place to lift the block later
  - `interface CatalogService { Id: number; Name: string; Price: number; Duration: number }`
  - `promoTotals(ids: IdList, catalog: readonly CatalogService[]): { totalPrice: number; totalDuration: number; serviceNames: string[] }` — `totalPrice` = Σ Price × qty; `totalDuration` = Σ Duration over distinct ids; `serviceNames` = each name repeated qty times, in id order; ids missing from `catalog` are skipped

- [ ] **Step 1: Write the failing tests** in `quantities.test.ts`

```ts
const CATALOG = [
  { Id: 49, Name: 'Mimosa Relax 60', Price: 79, Duration: 60 },
  { Id: 174, Name: 'Exfoliación Corporal', Price: 35, Duration: 20 },
]

it('collapses repeats in first-seen order', () => {
  expect(collapseServiceIds([49, 174, 49])).toEqual([{ id: 49, qty: 2 }, { id: 174, qty: 1 }])
})
it('expands grouped', () => {
  expect(expandServiceLines([{ id: 49, qty: 2 }, { id: 174, qty: 1 }])).toEqual([49, 49, 174])
})
it('treats string ids as numbers', () => {
  expect(promoHasQuantities({ mindbody_service_ids: ['49', '49'] })).toBe(true)
  expect(collapseServiceIds(['49', 'x', 49])).toEqual([{ id: 49, qty: 2 }])
})
it('no ids means no quantities', () => {
  expect(promoHasQuantities({})).toBe(false)
  expect(promoHasQuantities({ mindbody_service_ids: null })).toBe(false)
  expect(isPromoBookableOnline({ mindbody_service_ids: [] })).toBe(true)
})
it('one of each is bookable online, a repeat is not', () => {
  expect(isPromoBookableOnline({ mindbody_service_ids: [49, 174] })).toBe(true)
  expect(isPromoBookableOnline({ mindbody_service_ids: [49, 49, 174] })).toBe(false)
})
it('setServiceQuantity adds, changes in place, removes and clamps', () => {
  expect(setServiceQuantity([49], 174, 1)).toEqual([49, 174])
  expect(setServiceQuantity([49, 174], 49, 2)).toEqual([49, 49, 174])
  expect(setServiceQuantity([49, 49, 174], 49, 0)).toEqual([174])
  expect(setServiceQuantity([49], 49, 99)).toHaveLength(MAX_PROMO_QTY)
  expect(setServiceQuantity([49], 49, 2.9)).toEqual([49, 49])
  expect(setServiceQuantity([49], 49, -3)).toEqual([])
})
it('promoTotals counts every copy for price and each treatment once for duration', () => {
  expect(promoTotals([49, 49, 174, 174], CATALOG)).toEqual({
    totalPrice: 228, totalDuration: 80,
    serviceNames: ['Mimosa Relax 60', 'Mimosa Relax 60', 'Exfoliación Corporal', 'Exfoliación Corporal'],
  })
})
it('promoTotals without repeats equals the plain sums', () => {
  expect(promoTotals([49, 174], CATALOG)).toEqual({
    totalPrice: 114, totalDuration: 80, serviceNames: ['Mimosa Relax 60', 'Exfoliación Corporal'],
  })
})
it('skips ids missing from the catalogue', () => {
  expect(promoTotals([49, 999, 999], CATALOG)).toEqual({ totalPrice: 79, totalDuration: 60, serviceNames: ['Mimosa Relax 60'] })
  expect(promoHasQuantities({ mindbody_service_ids: [49, 999, 999] })).toBe(true)
})
```

- [ ] **Step 2: Run** `npx vitest run src/lib/promotions/quantities.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement the module** with the signatures above. Header comment states the storage convention and points at `src/lib/giftcards/treatments.ts` as the name-side twin.
- [ ] **Step 4: Run** the same command — Expected: PASS (9 tests).
- [ ] **Step 5: Commit** `feat(promotions): quantity rules for repeated treatments`

---

### Task 2: Admin form — quantity per treatment

**Files:**
- Modify: `src/app/admin/promociones/page.tsx` (`calculateTotals` 235-241, `importPromoCode` 256-332, `toggleService` 346-367, list column 597-601, mobile card 636, selected-services summary 990-1021, service list 1047-1068)

**Interfaces:**
- Consumes: `collapseServiceIds`, `setServiceQuantity`, `promoTotals`, `promoHasQuantities`, `MAX_PROMO_QTY` from `@/lib/promotions/quantities`.

- [ ] **Step 1: Totals through the module.** `calculateTotals(serviceIds)` returns `promoTotals(serviceIds, mindbodyServices)` (same three field names, so its callers do not change).
- [ ] **Step 2: One state updater.** Replace the body of `toggleService` with a call to a new `changeQuantity(serviceId: number, qty: number)` that does what `toggleService` does today (recompute `original_price`, `price` unless `manual_price`, `duration_minutes`, `services`, default `description_es`) from `setServiceQuantity(prev.mindbody_service_ids, serviceId, qty)`. `toggleService(id)` becomes: quantity 0 if the id is selected, else 1.
- [ ] **Step 3: Import stays one of each.** In `importPromoCode`, skip an applicable item whose matched service id is already in `matchedServiceIds`.
- [ ] **Step 4: Stepper in the selected-services summary.** Render one chip per `collapseServiceIds(formData.mindbody_service_ids)` line: name, then `−`, the quantity, `+`, then the existing `X` (remove = quantity 0). `−` at quantity 1 removes; `+` is disabled at `MAX_PROMO_QTY`. Buttons are `type="button"`, at least 28px square, with `aria-label` "Quitar uno de {name}" / "Agregar otro {name}". The quantity is plain text with `aria-live="polite"`.
- [ ] **Step 5: WhatsApp-only note.** Under the chips, when `promoHasQuantities(formData)`, show (amber, `text-sm`): "Esta promoción incluye más de uno del mismo tratamiento: se mostrará en la página, pero no se podrá reservar en línea. El botón llevará al cliente a WhatsApp." Next to "Duración" in the summary line and under the read-only duration input, when the note shows, the helper text reads "Cada tratamiento cuenta una vez: se atienden al mismo tiempo."
- [ ] **Step 6: Service list and table.** In the list, a selected row shows `×{qty}` beside the check when qty > 1 (clicking the row still toggles). The "Servicios" column and mobile card keep the count of all copies and append " · solo WhatsApp" when `promoHasQuantities(p)`.
- [ ] **Step 7: Verify** `npx tsc --noEmit` and `npm run lint` — Expected: 0 errors. Then in the dev preview at `/admin/promociones`: create a promotion, add a treatment, press `+` → chip shows 2, "Precio original" doubles, duration unchanged, note appears; save, reopen → quantity 2 is still there.
- [ ] **Step 8: Commit** `feat(promotions): add more than one of a treatment in the admin form`

---

### Task 3: Show quantities; WhatsApp button on quantity promotions

**Files:**
- Modify: `src/components/promotions/PromotionCard.tsx:69-79`
- Modify: `src/components/promotions/PromotionBookingButton.tsx`
- Modify: `src/messages/es.json`, `src/messages/en.json` (`promotions` namespace)
- Modify: `src/components/admin/giftcards/GiftCardForm.tsx:723,826`

**Interfaces:**
- Consumes: `isPromoBookableOnline` (Task 1); `collapseTreatmentNames`, `formatTreatmentLine`, `formatTreatmentNames` from `@/lib/giftcards/treatments`; `WhatsAppBookingLink` from `@/components/shared/WhatsAppBookingLink` (props `message`, `cta`, `className`).

- [ ] **Step 1: Messages.** Add `promotions.whatsappMessage`: es "Hola, quiero reservar la promoción {title}." / en "Hi, I'd like to book the {title} promotion."
- [ ] **Step 2: Card lines.** The services list maps over `collapseTreatmentNames(promotion.services)` and prints `formatTreatmentLine(line)`; the `+` separators stay between lines.
- [ ] **Step 3: Button.** At the top of `PromotionBookingButton`'s render: when `!isPromoBookableOnline(promotion)`, return `<WhatsAppBookingLink message={t('whatsappMessage', { title })} cta="promotion_card" className={className} />` where `title` is the localized promotion title (`getLocalizedContent(promotion, 'title', locale)`), and never call `with-services`. Hooks stay above the early return.
- [ ] **Step 4: Gift-card form.** Both places that print `promo.services.join(' · ')` / `selectedPromo.services.join(' · ')` use `formatTreatmentNames(...)`.
- [ ] **Step 5: Verify** `npx tsc --noEmit`, `npm run lint`; in the preview `/es/promociones` shows "2× …" and a "Reservar por WhatsApp" button whose `href` starts with `https://wa.me/` and contains the encoded title; a one-of-each promotion still shows "Reservar".
- [ ] **Step 6: Commit** `feat(promotions): show quantities and send quantity promotions to WhatsApp`

---

### Task 4: Block online booking

**Files:**
- Modify: `src/app/api/promotions/[id]/with-services/route.ts` (after the expiry check, line 49)
- Modify: `src/components/booking/steps/ServiceStep.tsx:510-516`

**Interfaces:**
- Consumes: `isPromoBookableOnline` (Task 1).
- Produces: `GET /api/promotions/[id]/with-services` answers `409 { error: 'Promotion is not bookable online', code: 'not_bookable_online' }` for a quantity promotion.

- [ ] **Step 1: Route.** Return the 409 above when `!isPromoBookableOnline(promotion)`, before any Mindbody call. (`BookingPageContent` already ignores a non-OK answer, so `/reservar?promotionId=` opens an empty cart.)
- [ ] **Step 2: Widget tiles.** The `activePromotions` filter also requires `isPromoBookableOnline(p)`.
- [ ] **Step 3: Verify** `npx tsc --noEmit`, `npm run lint`; in the preview `curl -s -o /dev/null -w '%{http_code}' localhost:3000/api/promotions/<quantity promo id>/with-services` prints `409`, a one-of-each promotion prints `200`, and `/es/reservar` does not list the quantity promotion.
- [ ] **Step 4: Commit** `feat(promotions): quantity promotions cannot be booked online`

---

### Task 5: Camila hands quantity promotions to reception

**Files:**
- Modify: `src/lib/wati-agent/promotions.ts`, `knowledge.ts:270-281`, `prompt.ts:80-81`, `tools/execute.ts` (`get_suggestions` 54-75, `book` 123-128)
- Test: `src/lib/wati-agent/promotions.test.ts`, `knowledge.test.ts`, `prompt.test.ts`, `tools/execute.test.ts`

**Interfaces:**
- Consumes: `collapseServiceIds`, `promoHasQuantities` (Task 1).
- Produces:
  - `PromoTreatment` gains `cantidad: number` (1 when not repeated).
  - `PromoSuggestion` gains `solo_recepcion: boolean` and `cantidades: number[]` (parallel to `servicios`, same index); `servicios` holds **distinct** ids; `incluye` has one entry per distinct treatment; `duracion_total` sums each treatment once.
  - Readers tolerate suggestions built before this change (test fixtures, cached knowledge): a missing `cantidad` reads as 1 and a missing `solo_recepcion` as false.
  - `get_suggestions` promotions carry `incluye: string[]` formatted "2× Name" and `solo_recepcion`.

- [ ] **Step 1: Failing tests.**
  - `promotions.test.ts`: update the existing `toEqual` to include `cantidades: [1, 1], solo_recepcion: false`; add `marks a promotion with repeated treatments as reception-only`: a row with `mindbody_service_ids: [49, 49, 174, 174]` loads as `solo_recepcion === true`, `servicios` equal `[49, 174]`, `incluye` equal `[{ id: 49, nombre: 'Mimosa Relax 60', minutos: 60, cantidad: 2 }, { id: 174, nombre: 'Exfoliación Corporal', minutos: 20, cantidad: 2 }]`, `duracion_total === 80`.
  - `knowledge.test.ts`: a promo with `solo_recepcion: true` and `cantidad: 2` renders a line containing `incluye: 2× Masaje Mimosa Relax` and ending with ` — SOLO RECEPCIÓN`; the existing line assertion is unchanged.
  - `prompt.test.ts`: the prompt contains `solo_recepcion`.
  - `execute.test.ts`: `get_suggestions passes solo_recepcion and quantities through`; `book refuses a reception-only promotion` (deps `promotions` returns one promo `titulo: 'Para Dos'`, `solo_recepcion: true`; `book` with `promo_title: 'Para Dos'` → `isError: true`, result mentions `handoff`, `mb.book` not called); `book refuses repeated promo_service_ids` (`promo_service_ids: [49, 49]`, any title → same outcome, promotions loader not needed); the existing `book passes the chosen promotion through to the adapter` test still passes with a loader returning `solo_recepcion: false`.
- [ ] **Step 2: Run** `npx vitest run src/lib/wati-agent` — Expected: the new tests FAIL.
- [ ] **Step 3: `promotions.ts`.** `mapPromotion` sets `servicios` and `cantidades` from `collapseServiceIds` and `solo_recepcion` from `promoHasQuantities`; `resolvePromoTreatments` fills each `incluye[n].cantidad` from `cantidades`.
- [ ] **Step 4: `knowledge.ts`.** `incluye` text uses `2× nombre` when `cantidad > 1`; a `solo_recepcion` promo's line ends with ` — SOLO RECEPCIÓN`.
- [ ] **Step 5: `prompt.ts`.** After the promotion rules (line 81) add one rule: a promotion marked `solo_recepcion` / "SOLO RECEPCIÓN" includes more than one of the same treatment (for two or more people); Camila may describe and quote it, must not call `check_availability` or `book` for it, and calls `handoff` with motivo "promoción para más de una persona" and a summary with the promotion title, sucursal and preferred date.
- [ ] **Step 6: `execute.ts`.** `get_suggestions` adds `solo_recepcion` and formats `incluye`. In `book`, before `d.mb.book`: refuse (`isError: true`, "Esa promoción es para más de una persona y la reserva recepción: no la reserves, usa handoff con el resumen.") when `promo_service_ids` contains a repeat, or when `promo_title` is non-empty and the active promotions (same loader `get_suggestions` uses; a loader failure does not block the booking) contain a `solo_recepcion` promo whose `titulo` equals it ignoring case and surrounding spaces.
- [ ] **Step 7: Run** `npx vitest run src/lib/wati-agent` — Expected: PASS. Then `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 8: Commit** `feat(wati-agent): Camila hands quantity promotions to reception`

---

### Final check

- [ ] `npm test` — all suites pass.
- [ ] `npm run check-all` — 0 errors.
- [ ] Preview walk-through of Tasks 2-4 on one promotion with a repeated treatment and one without.
