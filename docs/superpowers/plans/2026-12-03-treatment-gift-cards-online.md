# Treatment Gift Cards Online Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the gift card shop a buyer builds a gift from treatments, add-ons or one promotion; the card is worth their prices plus ITBMS, registers itself in Mindbody as the open-value "Mimosa Gift Card", and reaches the recipient showing the treatments and no dollar figure.

**Architecture:** One pure module prices a selection; the builder screen and `POST /api/checkout` both use it, and only the server's result is charged. A treatment card is a gift-card line with no catalogue item that carries its treatment names; it then travels the existing path (order line → `gc_orders` child → `fulfillOrder` → gift email, one receipt). A single shop setting names the Mindbody card to sell and is also the on/off switch.

**Tech Stack:** Next.js 16.3 App Router, React 19, TypeScript, next-intl, zustand, Tailwind, Supabase (service role), Mindbody Public API v6, vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-treatment-gift-cards-online-design.md`

## Global Constraints

- Only the server's prices are charged. Nothing priced in the browser reaches Tilopay or Mindbody.
- The card is worth exactly what is paid: Mindbody sets this card's value from the amount paid (proven, spec 7.1), so the Mindbody payment amount is always the card's full total.
- ITBMS is 7% of the subtotal, rounded once on the whole subtotal. Rate: `Number(process.env.NEXT_PUBLIC_ITBM_RATE || '0.07')`.
- Limits: quantity 1 to 10 per treatment; at most 20 treatments on a card (sum of quantities, the promotion's own services not counted); at most one promotion, once; add-ons only alongside a treatment or a promotion.
- No dollar figure in the gift email or on the card page. No discount code on a treatment card. No WhatsApp delivery of a treatment card.
- The note, verbatim. ES: `Esta gift card equivale al valor de estos tratamientos el día de la compra. Si un precio cambia o la promoción termina, la diferencia se paga en el spa.` EN: `This gift card is worth the value of these treatments on the day it was bought. If a price changes or the promotion ends, the difference is paid at the spa.`
- Customer wording about a discount or bonus is in dollars, never a percentage. The tax line stays `ITBMS (7%)`.
- Migrations are run by hand by the owner, and the production database is shared with the local test server. No code path may read or write a new column unless the setting `treatments_mindbody_giftcard_id` is filled in. Never add a new column to an explicit `select(...)` list that runs for other cards or orders.
- Server code in this plan must not import `FEATURES` from `@/lib/nav` (tests mock that module with `SITE_URL` only). The client checks `FEATURES.bag`.
- Quantity of a treatment is repetition in the stored name list; show lists through `formatTreatmentNames` (`src/lib/giftcards/treatments.ts`).
- Branch `feat/wati-ai-receptionist`. Commit with `git commit -F <message file>`; end each message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Never commit `.claude/launch.json`, `src/lib/nav.ts`, `.next/`, `node_modules/`, `.DS_Store`, Finder duplicates ("… 2.md"), `src/app/api/cron/lifecycle/route.ts` or `src/lib/booking/birthday-select*`. No cherry-pick to `main` without the owner's word.
- Never `npm … --omit=dev`. Checks: `npx vitest run <files>`, `npx tsc --noEmit`, `npx eslint <files>`.

## Review Focus

1. **A treatment card that sat in the bag while a price changed or its promotion ended.** The bag keeps items for 24 hours. Paying must stop with the spec's message, charge nothing and create no order. → Task 4, steps 5 and 7.
2. **A promotion on its last day, bought in the evening.** After 7 pm in Panama the UTC date is already tomorrow; the promotion must still be offered and accepted. Today `GET /api/promotions` switches a promotion off by the UTC date, five hours early; that is corrected too. → Task 3, steps 1 and 5.
3. **The same treatment listed twice in `treatment_settings` (one Mindbody id per location), or listed with no price.** It must appear once, and never at $0. → Task 3, step 1.
4. **A fixed card and a treatment card in one purchase with a discount code for gift cards.** The code lowers the fixed card only; the treatment card is charged, and registered in Mindbody, at its full total. → Task 5, step 1.
5. **A finished purchase that is run again** (the buyer reopens the redirect, the cron picks the order up). Mindbody is sold to once and each email goes once. → Task 6, step 4.

## File Map

| File | Responsibility |
|---|---|
| `src/lib/giftshop/treatmentCard.ts` (new) | Types, limits, names, the note, pricing a selection. Pure; used by client and server. |
| `src/lib/giftshop/treatmentOptions.ts` (new) | What can be gifted today: maps `treatment_settings` and `promotions` rows to options; the loader; `treatmentCardsEnabled`. |
| `src/app/api/giftcards/treatment-options/route.ts` (new) | Public read of the options for the builder. |
| `src/app/api/promotions/route.ts` | "Today" is Panama's date, so a promotion lasts through its last evening. |
| `src/lib/giftshop/cardFace.ts` (new) | What the card page shows: treatments, amount or not, note or not. Pure. |
| `src/components/giftshop/TreatmentCardBuilder.tsx` (new) | The builder screen. |
| `supabase/checks/treatment_gift_cards_columns.sql`, `supabase/migrations/20261203_treatment_gift_cards.sql` (new) | Read-only check of today's columns; the new columns. |
| `src/lib/orders/giftCardItems.ts`, `types.ts`, `promo.ts`, `pipeline.ts`, `orderReceipt.ts`, `paidStatus.ts`, `attentionQuery.ts` | The line, its child row, what the admin list shows of a card, the code rule, the hand-off, the receipt, the attention rule. |
| `src/lib/giftshop/fulfillment.ts`, `mindbodyProducts.ts`, `data.ts`, `thankYouCards.ts` | Issuing and registering; open-value products; the setting; thank-you boxes. |
| `src/lib/email/templates/giftcard.ts`, `orderReceipt.ts`; `src/app/gift/[token]/page.tsx` | What the recipient and the buyer read. |
| `src/lib/bag/store.ts`, `checkoutPayload.ts`; `src/components/giftshop/GiftShopClient.tsx`, `src/components/bag/BagDrawer.tsx`, `src/components/checkout/CheckoutClient.tsx` | The bag item and the screens that show it. |
| `src/app/api/checkout/route.ts`, `validate-promo/route.ts`, `src/app/api/giftcards/catalog/route.ts`, `src/app/api/admin/giftcards/shop/route.ts`, `src/app/admin/giftcards/shop/page.tsx`, `src/app/api/admin/orders/route.ts`, `[id]/route.ts`, `src/app/admin/pedidos/page.tsx` | Routes and admin screens. |
| `src/components/promotions/PromotionCard.tsx`, `PromotionsList.tsx` | "Regalar esta promoción". |
| `src/messages/es.json`, `en.json` (`giftShop` block) | New strings. |
| `src/lib/testing/orderPipelineWorld.ts` | Test world: a treatment card purchase; what Mindbody was sold. |

---

### Task 1: Pricing a selection

**Files:**
- Create: `src/lib/giftshop/treatmentCard.ts`
- Test: `src/lib/giftshop/treatmentCard.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:

```ts
export type TreatmentGroup = 'body' | 'facial' | 'addon'
export interface TreatmentOption { id: number; name: string; priceCents: number; durationMinutes: number | null; group: TreatmentGroup }
export interface PromotionOption { id: string; titleEs: string; titleEn: string | null; services: string[]; priceCents: number }
export interface TreatmentCardOptions { treatments: TreatmentOption[]; promotions: PromotionOption[] }
export interface TreatmentSelection { treatments: Array<{ id: number; qty: number }>; promotionId?: string | null }
export interface TreatmentCardPrice {
  names: string[]            // promotion's services first, then chosen treatments, quantity as repetition
  subtotalCents: number
  itbmsCents: number
  totalCents: number
  promotionId: string | null
  promotionName: string | null     // titleEs
  promotionNameEn: string | null   // titleEn ?? titleEs
  promotionOnly: boolean           // a promotion and no chosen treatment
}
export type TreatmentCardError = 'empty' | 'unavailable' | 'addon_only' | 'bad_quantity' | 'too_many'
export const MAX_QTY_PER_TREATMENT = 10
export const MAX_TREATMENTS_PER_CARD = 20
export const TREATMENT_CARD_NAME = { es: 'Gift Card de tratamientos', en: 'Treatments gift card' } as const
export const TREATMENT_CARD_SUBJECT = { es: 'Tratamientos de spa', en: 'Spa treatments' } as const
export const TREATMENT_CARD_NOTE = { es: '…', en: '…' } as const   // Global Constraints, verbatim
export function priceTreatmentCard(selection: TreatmentSelection, options: TreatmentCardOptions):
  { ok: true; price: TreatmentCardPrice } | { ok: false; error: TreatmentCardError }
/** The card's name: the promotion's title when promotionOnly, otherwise TREATMENT_CARD_NAME. */
export function treatmentCardName(price: TreatmentCardPrice, locale: 'es' | 'en'): string
/** qty 0 removes the treatment; other values replace its quantity. Never mutates. */
export function setTreatmentQty(selection: TreatmentSelection, id: number, qty: number): TreatmentSelection
export function setPromotion(selection: TreatmentSelection, promotionId: string | null): TreatmentSelection
```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, it, expect } from 'vitest'
import { computeOrderTotals } from '@/lib/orders/totals'
import { priceTreatmentCard, treatmentCardName, setTreatmentQty, setPromotion, type TreatmentCardOptions } from './treatmentCard'

const options: TreatmentCardOptions = {
  treatments: [
    { id: 101, name: 'Masaje Relajante', priceCents: 7500, durationMinutes: 60, group: 'body' },
    { id: 102, name: 'Masaje Piedras', priceCents: 3333, durationMinutes: 60, group: 'body' },
    { id: 103, name: 'Masaje Deportivo', priceCents: 8000, durationMinutes: 60, group: 'body' },
    { id: 201, name: 'Facial Hidratante', priceCents: 6500, durationMinutes: 60, group: 'facial' },
    { id: 301, name: 'Aromaterapia', priceCents: 1000, durationMinutes: null, group: 'addon' },
  ],
  promotions: [{ id: 'p1', titleEs: 'Promo Navidad', titleEn: null, services: ['Masaje Relajante', 'Masaje Relajante'], priceCents: 9900 }],
}
const price = (s: Parameters<typeof priceTreatmentCard>[0]) => priceTreatmentCard(s, options)
const error = (s: Parameters<typeof priceTreatmentCard>[0]) => { const r = price(s); return r.ok ? null : r.error }

describe('priceTreatmentCard', () => {
  it('adds the treatments and 7% on the whole subtotal', () => {
    expect(price({ treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] })).toEqual({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
      subtotalCents: 21500, itbmsCents: 1505, totalCents: 23005,
      promotionId: null, promotionName: null, promotionNameEn: null, promotionOnly: false } })
  })
  it('prices a promotion alone at its promotion price', () => {
    expect(price({ treatments: [], promotionId: 'p1' })).toMatchObject({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante'], subtotalCents: 9900, itbmsCents: 693, totalCents: 10593,
      promotionId: 'p1', promotionName: 'Promo Navidad', promotionNameEn: 'Promo Navidad', promotionOnly: true } })
  })
  it('puts the promotion first, then the chosen treatments in the order chosen', () => {
    expect(price({ treatments: [{ id: 201, qty: 1 }, { id: 301, qty: 1 }], promotionId: 'p1' })).toMatchObject({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante', 'Aromaterapia'],
      subtotalCents: 17400, itbmsCents: 1218, totalCents: 18618, promotionOnly: false } })
  })
  it('rounds the tax once, not per treatment', () => {
    expect(price({ treatments: [{ id: 102, qty: 3 }] })).toMatchObject({ ok: true, price: { subtotalCents: 9999, itbmsCents: 700 } })
  })
  it('adds up the same treatment sent twice', () => {
    expect(price({ treatments: [{ id: 101, qty: 2 }, { id: 101, qty: 3 }] })).toMatchObject({ ok: true, price: { subtotalCents: 37500 } })
    expect(error({ treatments: [{ id: 101, qty: 2 }, { id: 101, qty: 9 }] })).toBe('bad_quantity')
  })
  it('refuses what the rules do not allow', () => {
    expect(error({ treatments: [] })).toBe('empty')
    expect(error({ treatments: [{ id: 301, qty: 1 }] })).toBe('addon_only')
    expect(error({ treatments: [{ id: 999, qty: 1 }] })).toBe('unavailable')
    expect(error({ treatments: [], promotionId: 'gone' })).toBe('unavailable')
    for (const qty of [0, 11, 1.5, -1, Number.NaN]) expect(error({ treatments: [{ id: 101, qty }] })).toBe('bad_quantity')
    expect(error({ treatments: [{ id: 101, qty: 10 }, { id: 103, qty: 10 }, { id: 201, qty: 1 }] })).toBe('too_many')
    expect(price({ treatments: [{ id: 101, qty: 10 }, { id: 103, qty: 10 }] }).ok).toBe(true)
  })
  it('agrees with the tax the order derives from the total', () => {
    for (let subtotal = 100; subtotal <= 100000; subtotal += 37) {
      const r = priceTreatmentCard({ treatments: [{ id: 1, qty: 1 }] },
        { treatments: [{ id: 1, name: 'x', priceCents: subtotal, durationMinutes: null, group: 'body' }], promotions: [] })
      if (!r.ok) throw new Error('unexpected')
      const order = computeOrderTotals([{ itemType: 'gift_card', quantity: 1, nameEs: 'x', unitPriceCents: r.price.totalCents, taxRateCode: '01' }])
      expect(order.taxCents).toBe(r.price.itbmsCents)
    }
  })
})

describe('names and editing', () => {
  it('names a card that is one promotion after it, and any other card generically', () => {
    const promo = price({ treatments: [], promotionId: 'p1' }); const mixed = price({ treatments: [{ id: 101, qty: 1 }] })
    if (!promo.ok || !mixed.ok) throw new Error('unexpected')
    expect(treatmentCardName(promo.price, 'es')).toBe('Promo Navidad')
    expect(treatmentCardName(mixed.price, 'es')).toBe('Gift Card de tratamientos')
    expect(treatmentCardName(mixed.price, 'en')).toBe('Treatments gift card')
  })
  it('edits a selection without changing the one it was given', () => {
    const start = { treatments: [{ id: 101, qty: 1 }] }
    expect(setTreatmentQty(start, 201, 2)).toEqual({ treatments: [{ id: 101, qty: 1 }, { id: 201, qty: 2 }] })
    expect(setTreatmentQty(start, 101, 0)).toEqual({ treatments: [] })
    expect(setPromotion(start, 'p1')).toEqual({ treatments: [{ id: 101, qty: 1 }], promotionId: 'p1' })
    expect(start).toEqual({ treatments: [{ id: 101, qty: 1 }] })
  })
})
```

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/lib/giftshop/treatmentCard.test.ts` → FAIL, module not found.
- [ ] **Step 3: Implement the module** with the exports above. Check order inside `priceTreatmentCard`: quantities (integers 1 to 10 after adding up repeated ids) → every id and the promotion exist in `options` → not empty → not add-ons only → at most 20. No import from `@/lib/giftshop/data` or any server module.
- [ ] **Step 4: Run and see them pass.** Same command → PASS.
- [ ] **Step 5: Commit.** `feat(giftcards): price a gift made of treatments`

---

### Task 2: The switch — columns, the setting, the admin field

**Files:**
- Create: `supabase/checks/treatment_gift_cards_columns.sql`, `supabase/migrations/20261203_treatment_gift_cards.sql`
- Modify: `src/lib/giftshop/data.ts` (`GcShopSettings`, `DEFAULT_SHOP_SETTINGS`), `src/lib/giftshop/mindbodyProducts.ts`, `src/app/api/admin/giftcards/shop/route.ts` (PUT), `src/app/admin/giftcards/shop/page.tsx`
- Test: `src/lib/giftshop/mindbodyProducts.test.ts`

**Interfaces:**
- Produces: `GcShopSettings.treatments_mindbody_giftcard_id?: number | null` (default `null`); in `mindbodyProducts.ts`:

```ts
/** Mindbody cards with no fixed value: the kind a treatment card is sold as. */
export function openValueProducts(products: MbGiftCardProduct[]): MbGiftCardProduct[]   // valueCents === 0 && priceCents === 0
/** What to store for the treatments-card setting, or why not. `products` is null when Mindbody did not answer. */
export function treatmentsCardSetting(raw: unknown, products: MbGiftCardProduct[] | null):
  { ok: true; value: number | null } | { ok: false; status: 400 | 503; error: string }
```

- [ ] **Step 1: Write the read-only check** `supabase/checks/treatment_gift_cards_columns.sql`: two selects, no writes. (a) from `information_schema.columns` for schema `public`: every column of `gc_shop_settings`; the `gc_%` columns of `order_items`; `catalog_item_id, item_kind, treatment_names, promotion_id, promotion_name` of `gc_orders`; `print_amount, print_treatments, promotion_id, promotion_name, gift_treatment_names, base_amount_cents, tax_cents` of `gift_cards` — with `data_type` and `is_nullable`. (b) from `pg_constraint`: the check constraints (`contype = 'c'`) on `gc_orders` and `order_items`, with `pg_get_constraintdef(oid)`. Head the file with what a good answer looks like: `gc_orders.catalog_item_id` and `order_items.gc_catalog_item_id` nullable; no check constraint naming `item_kind`; all seven `gift_cards` columns present.
- [ ] **Step 2: Write the migration**

```sql
-- Treatment gift cards sold online: the line's treatments and promotion, and
-- the Mindbody card they are sold as (empty = the feature is off).
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS gc_treatment_names TEXT[],
  ADD COLUMN IF NOT EXISTS gc_promotion_id UUID,
  ADD COLUMN IF NOT EXISTS gc_promotion_name TEXT;
ALTER TABLE public.gc_orders
  ADD COLUMN IF NOT EXISTS treatment_names TEXT[],
  ADD COLUMN IF NOT EXISTS promotion_id UUID,
  ADD COLUMN IF NOT EXISTS promotion_name TEXT;
ALTER TABLE public.gc_shop_settings
  ADD COLUMN IF NOT EXISTS treatments_mindbody_giftcard_id INTEGER;
```
No foreign key on the promotion ids: a promotion can be deleted, the name is kept as a snapshot.

- [ ] **Step 3: Write the failing tests** (append to `mindbodyProducts.test.ts`)

```ts
const open = { id: 10121, name: 'Mimosa Gift Card', valueCents: 0, priceCents: 0 }
const fixed = { id: 11252, name: 'Gift Card $50', valueCents: 5000, priceCents: 5000 }
const donated = { id: 10161, name: 'Certificados Donacion Bingos $50', valueCents: 5000, priceCents: 0 }

it('lists only the cards with no fixed value', () => {
  expect(openValueProducts([open, fixed, donated])).toEqual([open])
})
it('accepts an open-value card, or none, for the treatments setting', () => {
  expect(treatmentsCardSetting(10121, [open, fixed])).toEqual({ ok: true, value: 10121 })
  expect(treatmentsCardSetting('10121', [open, fixed])).toEqual({ ok: true, value: 10121 })
  for (const none of [null, '', undefined]) expect(treatmentsCardSetting(none, null)).toEqual({ ok: true, value: null })
})
it('refuses a card with a fixed value, an unknown card, and a choice Mindbody could not confirm', () => {
  expect(treatmentsCardSetting(11252, [open, fixed])).toMatchObject({ ok: false, status: 400 })
  expect(treatmentsCardSetting(999, [open, fixed])).toMatchObject({ ok: false, status: 400 })
  expect(treatmentsCardSetting(10121, null)).toMatchObject({ ok: false, status: 503 })
})
```
Errors: 400 `Elige una tarjeta de Mindbody sin valor fijo.`; 503 `No se pudo consultar Mindbody. Intenta de nuevo.`

- [ ] **Step 4: Run, fail, implement both functions, run, pass.** `npx vitest run src/lib/giftshop/mindbodyProducts.test.ts`
- [ ] **Step 5: The admin API.** In the PUT of `src/app/api/admin/giftcards/shop/route.ts`: only when the request's settings object has the key `treatments_mindbody_giftcard_id`, fetch the Mindbody products the way the GET does, run `treatmentsCardSetting`, answer its `status`/`error` on refusal, otherwise add the column to the update. A request without the key must produce the same update as today.
- [ ] **Step 6: The admin field.** In `src/app/admin/giftcards/shop/page.tsx`, under the notify-email input: a select labelled `Tarjeta de Mindbody para gift cards de tratamientos`, options `No vender gift cards de tratamientos` (empty) and `openValueProducts(mindbodyProducts)` by name; helper text `Es la tarjeta sin valor fijo que recepción usa para esta venta. Mientras esté vacío, "Regala tratamientos" no aparece en la tienda.` Render the field, and send the key on save, only when the loaded settings object has the key (the column exists). Add the key to the page's local `ShopSettings` interface as optional.
- [ ] **Step 7: Check and commit.** `npx tsc --noEmit` clean; `npx eslint` on the touched files clean. `feat(giftcards): a setting for the Mindbody card that treatment gift cards are sold as`

**Owner gate (do not block later tasks on it):** the owner runs the check file in the Supabase SQL editor and pastes the answer; if it differs from the expected answer, stop and report before he runs the migration. Tasks 3 to 11 are written so nothing breaks while the migration is not applied.

---

### Task 3: What can be gifted today

**Files:**
- Create: `src/lib/giftshop/treatmentOptions.ts`, `src/app/api/giftcards/treatment-options/route.ts`
- Modify: `src/app/api/giftcards/catalog/route.ts`, `src/app/api/promotions/route.ts`
- Test: `src/lib/giftshop/treatmentOptions.test.ts`

**Interfaces:**
- Consumes: Task 1 types; `PROGRAM_IDS` from `@/lib/booking/constants`.
- Produces:

```ts
export interface TreatmentSettingsRow { mindbody_service_id: number; service_name: string; program_id: number | null; price: number | string | null; duration: number | null; is_visible: boolean; sort_order: number | null }
export interface PromotionRow { id: string; title_es: string; title_en: string | null; services: string[] | null; price: number | string | null; valid_from: string; valid_until: string; is_active: boolean; sort_order: number | null }
export function panamaToday(now?: Date): string                      // YYYY-MM-DD in America/Panama
export function toTreatmentCardOptions(rows: TreatmentSettingsRow[], promos: PromotionRow[], todayIso: string): TreatmentCardOptions
export async function loadTreatmentCardOptions(supabase: SupabaseClient, todayIso: string): Promise<TreatmentCardOptions>
export function treatmentCardsEnabled(settings: { treatments_mindbody_giftcard_id?: number | null } | null | undefined): boolean  // a positive integer
```
- `GET /api/giftcards/treatment-options` → `{ enabled: boolean; treatments: TreatmentOption[]; promotions: PromotionOption[] }` (empty lists and no treatment read when not enabled).
- `GET /api/giftcards/catalog` gains `treatmentCards: boolean` (false for `?page=privilege`).

Rules for `toTreatmentCardOptions`: a treatment is offered when its price is above 0 and it is visible, or it belongs to program `ADICIONALES` or `ADICIONALES_EN_CABINA` (those are `group: 'addon'` and offered even when hidden); `TRATAMIENTOS_FACIALES` is `'facial'`; everything else `'body'`. Order by `sort_order` then name; one entry per name (the first). A promotion is offered when `is_active`, `valid_from <= todayIso <= valid_until`, price above 0 and at least one service; order by `sort_order`. Dollars to cents with `Math.round(Number(price) * 100)`.

- [ ] **Step 1: Write the failing tests**

```ts
const row = (o: Partial<TreatmentSettingsRow>): TreatmentSettingsRow =>
  ({ mindbody_service_id: 1, service_name: 'Masaje Relajante', program_id: 4, price: 75, duration: 60, is_visible: true, sort_order: 1, ...o })
const promo = (o: Partial<PromotionRow>): PromotionRow =>
  ({ id: 'p1', title_es: 'Promo Navidad', title_en: null, services: ['Masaje Relajante'], price: '99.00', valid_from: '2026-12-01', valid_until: '2026-12-24', is_active: true, sort_order: 0, ...o })
const names = (rows: TreatmentSettingsRow[]) => toTreatmentCardOptions(rows, [], '2026-12-03').treatments.map((t) => `${t.group}:${t.name}:${t.priceCents}`)
const offered = (p: Partial<PromotionRow>, today = '2026-12-03') => toTreatmentCardOptions([], [promo(p)], today).promotions.length === 1

it('offers what the public menu shows, in its order, once per name', () => {
  expect(names([
    row({ mindbody_service_id: 2, service_name: 'Facial Hidratante', program_id: 6, price: 65, sort_order: 2 }),
    row({ mindbody_service_id: 1, sort_order: 1 }),
    row({ mindbody_service_id: 9, sort_order: 5 }),                          // the same massage at the other location
  ])).toEqual(['body:Masaje Relajante:7500', 'facial:Facial Hidratante:6500'])
})
it('offers add-ons even though the public menu hides them', () => {
  expect(names([row({ service_name: 'Aromaterapia', program_id: 8, price: 10, is_visible: false }),
                row({ mindbody_service_id: 3, service_name: 'Exfoliación', program_id: 12, price: 15, is_visible: false, sort_order: 2 })]))
    .toEqual(['addon:Aromaterapia:1000', 'addon:Exfoliación:1500'])
})
it('never offers a hidden treatment or one without a price', () => {
  expect(names([row({ is_visible: false }), row({ mindbody_service_id: 2, service_name: 'Sin precio', price: null }),
                row({ mindbody_service_id: 3, service_name: 'Gratis', price: 0 })])).toEqual([])
})
it('offers a promotion from its first day to its last, inclusive', () => {
  expect(toTreatmentCardOptions([], [promo({})], '2026-12-03').promotions).toEqual(
    [{ id: 'p1', titleEs: 'Promo Navidad', titleEn: null, services: ['Masaje Relajante'], priceCents: 9900 }])
  expect(offered({}, '2026-12-01')).toBe(true)
  expect(offered({}, '2026-12-24')).toBe(true)
  expect(offered({}, '2026-12-25')).toBe(false)
  expect(offered({}, '2026-11-30')).toBe(false)
  expect(offered({ is_active: false })).toBe(false)
  expect(offered({ price: 0 })).toBe(false)
  expect(offered({ services: [] })).toBe(false)
})
it('still offers a promotion on its last evening in Panama', () => {
  const today = panamaToday(new Date('2026-12-25T01:30:00Z'))               // 8:30 pm on the 24th in Panama
  expect(today).toBe('2026-12-24')
  expect(offered({}, today)).toBe(true)
})
it('is switched on by a Mindbody card id and by nothing else', () => {
  expect(treatmentCardsEnabled({ treatments_mindbody_giftcard_id: 10121 })).toBe(true)
  for (const off of [null, undefined, {}, { treatments_mindbody_giftcard_id: null }, { treatments_mindbody_giftcard_id: 0 }])
    expect(treatmentCardsEnabled(off as never)).toBe(false)
})
```

- [ ] **Step 2: Run, fail.** `npx vitest run src/lib/giftshop/treatmentOptions.test.ts`
- [ ] **Step 3: Implement the module.** `loadTreatmentCardOptions` reads `treatment_settings` (`mindbody_service_id, service_name, program_id, price, duration, is_visible, sort_order`) and `promotions` (`id, title_es, title_en, services, price, valid_from, valid_until, is_active, sort_order`) with the client it is given and returns `toTreatmentCardOptions(...)`. A read error throws (the caller decides). No import from `@/lib/nav`.
- [ ] **Step 4: Run, pass.**
- [ ] **Step 5: The routes.** New route: `getShopSettings()` → not enabled: `{ enabled: false, treatments: [], promotions: [] }`; enabled: the loaded options with `giftshopAdminClient()` and `panamaToday()`; on a read error answer 503. Catalogue route: add `treatmentCards: treatmentCardsEnabled(settings)` for the gift cards page and `false` for the Privilege page. Promotions route (`GET /api/promotions`): its `today` is `new Date().toISOString().split('T')[0]`, the UTC date, and the route uses it both to switch expired promotions off and to filter the active ones, so a promotion is switched off at 7 pm in Panama on its last day. Replace that one value with `panamaToday()`; change nothing else in the route.
- [ ] **Step 6: Check and commit.** `npx tsc --noEmit`; `npx eslint` on touched files. `feat(giftcards): what can be put on a treatment gift card today`

---

### Task 4: The bag line, both ends

**Files:**
- Modify: `src/lib/bag/store.ts` (the `BagGiftCard` type only), `src/lib/bag/checkoutPayload.ts`, `src/lib/orders/types.ts`, `src/lib/orders/giftCardItems.ts`, `src/app/api/checkout/route.ts`
- Test: `src/lib/bag/checkoutPayload.test.ts`, `src/lib/orders/giftCardItems.test.ts`, `src/app/api/checkout/route.test.ts`

**Interfaces:**
- Consumes: Task 1 (`priceTreatmentCard`, `treatmentCardName`, types), Task 3 (`loadTreatmentCardOptions`, `treatmentCardsEnabled`, `panamaToday`).
- Produces:

```ts
// store.ts — BagGiftCard
catalogItemId?: string               // absent on a treatment card
selection?: TreatmentSelection       // present on a treatment card
treatmentNames?: string[]            // display
itbmsCents?: number                  // display; already inside amountCents

// types.ts — OrderItemInput
gcKind?: 'treatments'
gcTreatmentNames?: string[]
gcPromotionId?: string
gcPromotionName?: string

// giftCardItems.ts
export interface BagGiftCardInput { catalogItemId?: string; selection?: TreatmentSelection; expectedTotalCents?: number; /* rest unchanged */ }
export interface GiftCardLine { catalogItemId: string | null; kind: 'monetary' | 'experience' | 'treatments'; promotionId: string | null; promotionName: string | null; /* rest unchanged */ }
export const TREATMENT_CARD_UNAVAILABLE = 'Un tratamiento de tu regalo ya no está disponible. Vuelve a armarlo.'
export const TREATMENT_CARD_PRICE_CHANGED = 'Los precios cambiaron desde que armaste este regalo. Revísalo antes de pagar.'
export const TREATMENT_CARD_INVALID = 'Este regalo no es válido. Vuelve a armarlo.'
export const TREATMENT_CARD_NO_WHATSAPP = 'Las gift cards de tratamientos se entregan por correo o a ti.'
export function buildTreatmentCardLine(input: BagGiftCardInput, options: TreatmentCardOptions, opts: { todayIso: string }): GiftCardLineResult
// giftCardItemExtras also accepts gcTreatmentNames, gcPromotionId, gcPromotionName
// and writes gc_treatment_names, gc_promotion_id, gc_promotion_name only when set.
```
- Checkout payload for a treatment card: `{ selection, expectedTotalCents: g.amountCents, deliveryMethod, recipientName, recipientEmail?, designSlug?, message?, deliveryDate? }` — no `catalogItemId`, no `recipientPhone`.

- [ ] **Step 1: Failing payload test** (append to `checkoutPayload.test.ts`)

```ts
it('sends a treatment card as its selection and the total the bag showed', () => {
  const [out] = bagGiftCardsToCheckout([{ key: 'k', name: 'Gift Card de tratamientos', amountCents: 23005, itbmsCents: 1505,
    selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] },
    treatmentNames: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
    recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email' }])
  expect(out).toEqual({ selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
    deliveryMethod: 'email', recipientName: 'Ana', recipientEmail: 'ana@example.com' })
})
```
- [ ] **Step 2: Run, fail, change the type and the mapper, run, pass.** `npx vitest run src/lib/bag/checkoutPayload.test.ts`. A fixed card's output must be byte-for-byte what it is today (the existing tests cover it).
- [ ] **Step 3: Failing line tests** (append to `giftCardItems.test.ts`; reuse the `options` fixture of Task 1's test, copied into this file)

```ts
const input = (o: Partial<BagGiftCardInput> = {}): BagGiftCardInput => ({
  selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
  recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email', ...o })
const build = (o: Partial<BagGiftCardInput> = {}) => buildTreatmentCardLine(input(o), options, { todayIso: '2026-12-03' })

it('prices a treatment card from the server list, tax included', () => {
  expect(build()).toMatchObject({ ok: true, line: {
    catalogItemId: null, kind: 'treatments', nameEs: 'Gift Card de tratamientos', nameEn: 'Treatments gift card',
    unitPriceCents: 23005, faceValueCents: 23005, discountPercent: null, taxRateCode: '01', taxCents: 1505,
    treatmentNames: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], promotionId: null, promotionName: null,
    recipientName: 'Ana', recipientEmail: 'ana@example.com', deliveryMethod: 'email', deliveryWhatsapp: false, designSlug: 'general' } })
})
it('names a card that is one promotion after it and keeps the promotion', () => {
  expect(build({ selection: { treatments: [], promotionId: 'p1' }, expectedTotalCents: 10593 })).toMatchObject({ ok: true, line: {
    nameEs: 'Promo Navidad', unitPriceCents: 10593, taxCents: 693, promotionId: 'p1', promotionName: 'Promo Navidad' } })
})
it('stops when the total is not the one the bag showed', () => {
  expect(build({ expectedTotalCents: 23000 })).toEqual({ ok: false, error: TREATMENT_CARD_PRICE_CHANGED })
  expect(build({ expectedTotalCents: undefined })).toEqual({ ok: false, error: TREATMENT_CARD_PRICE_CHANGED })
})
it('stops when a treatment or the promotion is no longer offered', () => {
  expect(build({ selection: { treatments: [{ id: 999, qty: 1 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_UNAVAILABLE })
  expect(build({ selection: { treatments: [], promotionId: 'ended' } })).toEqual({ ok: false, error: TREATMENT_CARD_UNAVAILABLE })
})
it('refuses a selection that breaks the rules, and WhatsApp delivery', () => {
  expect(build({ selection: { treatments: [{ id: 301, qty: 1 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_INVALID })
  expect(build({ selection: { treatments: [{ id: 101, qty: 11 }] } })).toEqual({ ok: false, error: TREATMENT_CARD_INVALID })
  expect(build({ deliveryMethod: 'whatsapp', recipientPhone: '50760000000' })).toEqual({ ok: false, error: TREATMENT_CARD_NO_WHATSAPP })
})
it('keeps the recipient rules of every gift card', () => {
  expect(build({ recipientName: ' ' })).toEqual({ ok: false, error: 'Indica el nombre de quien recibe' })
  expect(build({ deliveryDate: '2026-12-01' })).toEqual({ ok: false, error: 'La fecha de envío debe ser hoy o después' })
})
```
- [ ] **Step 4: Run, fail, implement, run, pass.** `npx vitest run src/lib/orders/giftCardItems.test.ts`. Move the recipient, delivery, message and date checks of `buildGiftCardLine` into one private function both builders call, so they cannot drift; `buildGiftCardLine` now also returns `promotionId: null, promotionName: null`. Error mapping from Task 1: `unavailable` → `TREATMENT_CARD_UNAVAILABLE`; every other pricing error → `TREATMENT_CARD_INVALID`. The WhatsApp refusal comes before pricing.
- [ ] **Step 5: Failing route tests** (append a `describe` to `src/app/api/checkout/route.test.ts`, with these two helpers beside the file's own `withStoredDiscount` and `payForOneTreatment`; call `withTreatmentShop()` in the describe's `beforeEach`. If the route reads another table for a purchase of gift cards only, seed it empty.)

```ts
const withTreatmentShop = () => {
  state.tables = {
    checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: true }],
    gc_shop_settings: [{ id: 1, shop_enabled: true, whatsapp_delivery_enabled: false, default_mindbody_location_id: 1, treatments_mindbody_giftcard_id: 10121 }],
    site_settings: [{ online_discount_active: false }],
    treatment_settings: [
      { mindbody_service_id: 101, service_name: 'Masaje Relajante', program_id: 4, price: 75, duration: 60, is_visible: true, sort_order: 1 },
      { mindbody_service_id: 201, service_name: 'Facial Hidratante', program_id: 6, price: 65, duration: 60, is_visible: true, sort_order: 2 },
    ],
    promotions: [], gc_catalog_items: [], orders: [], order_items: [], order_payments: [],
  }
}
/** One treatment card (two massages and a facial) for Luis, bought by Ana, each time from another address. */
const payForTreatmentCard = (card: Record<string, unknown> = {}) =>
  POST(new NextRequest('https://mimosa.example/api/checkout', {
    method: 'POST',
    headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
    body: JSON.stringify({
      giftCards: [{ selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
        recipientName: 'Luis', recipientEmail: 'luis@example.com', deliveryMethod: 'email', ...card }],
      buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com',
    }),
  }))

it('charges a treatment card at the server price and stores what it holds', async () => {
  const res = await payForTreatmentCard({ expectedTotalCents: 23005 })
  expect(res.status).toBe(200)
  expect(state.cardAsks).toEqual([23005])
  expect(state.tables.order_items[0]).toMatchObject({
    item_type: 'gift_card', name_es: 'Gift Card de tratamientos', gc_catalog_item_id: null,
    unit_price_cents: 23005, total_cents: 23005, tax_cents: 1505, tax_rate_code: '01', gc_face_value_cents: 23005,
    gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
})
it('stops, charges nothing and creates no order when a price changed since the bag', async () => {
  const res = await payForTreatmentCard({ expectedTotalCents: 21000 })
  expect(res.status).toBe(409)
  expect((await res.json()).error).toBe('Los precios cambiaron desde que armaste este regalo. Revísalo antes de pagar.')
  expect(state.cardAsks).toEqual([])
  expect(state.tables.orders ?? []).toEqual([])
})
it('does not sell a treatment card while the setting is empty', async () => {
  state.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = null
  const res = await payForTreatmentCard({ expectedTotalCents: 23005 })
  expect(res.status).toBe(409)
  expect((await res.json()).error).toBe('Gift card no disponible')
})
```
- [ ] **Step 6: Run, fail.** `npx vitest run src/app/api/checkout/route.test.ts`
- [ ] **Step 7: The route.** In the gift card loop of `POST /api/checkout`: catalogue ids are collected only from cards without a `selection`. For a card with a `selection`: on the first one, read `gc_shop_settings` with `select('*')` through the route's own client and stop with 409 `Gift card no disponible` unless `treatmentCardsEnabled`; load the options once per request with `loadTreatmentCardOptions(supabase, todayIso)`; `buildTreatmentCardLine`; status 409 for `TREATMENT_CARD_UNAVAILABLE` and `TREATMENT_CARD_PRICE_CHANGED`, 400 otherwise. Push the item with `gcKind: 'treatments'`, `gcTreatmentNames`, `gcPromotionId`, `gcPromotionName`, `gcFaceValueCents`, the recipient fields, and no `gcCatalogItemId`. Do not touch the existing explicit `gc_shop_settings` select at the top of the route.
- [ ] **Step 8: Run all three test files, pass; `npx tsc --noEmit` clean** (the optional `catalogItemId` will surface every place that assumed it: fix each by handling the treatment card, never with `!`).
- [ ] **Step 9: Commit.** `feat(giftcards): a treatment gift card is priced and stored by the server`

---

### Task 5: No discount code on a treatment card

**Files:**
- Modify: `src/lib/orders/promo.ts`, `src/app/api/checkout/validate-promo/route.ts`, `src/components/checkout/CheckoutClient.tsx`, `src/messages/es.json`, `src/messages/en.json`
- Test: `src/lib/orders/promo.test.ts`

**Interfaces:**
- Consumes: `OrderItemInput.gcKind` (Task 4); `BagGiftCard.selection` (Task 4).
- Produces: `export function takesNoDiscountCode(item: OrderItemInput): boolean` in `promo.ts` — `isBonusGiftCard(item)` or a gift card with `gcKind === 'treatments'`. It replaces `isBonusGiftCard` at every call site inside `promo.ts`, so a treatment card is treated exactly as a bonus card is, including toward a minimum purchase. `validate-promo` accepts `treatments?: boolean` on a gift card item and maps it to `gcKind: 'treatments'`.

- [ ] **Step 1: Failing tests** (append to `promo.test.ts`; `promoOf`, `db`, `card`, `regular`, `experience` and `privilege` are the file's own; `promoOf()` is a 10% code)

```ts
const treatments: OrderItemInput = { ...card(23005, 23005), nameEs: 'Gift Card de tratamientos', taxRateCode: '01', gcKind: 'treatments' }

describe('validatePromoCode: treatment gift cards take no discount code', () => {
  it('takes nothing off a treatment card, whatever the code covers', async () => {
    for (const scope of ['gift_cards', 'all'] as const) {
      const r = await validatePromoCode(db(promoOf({ scope })), { code: 'TEST10', items: [regular, treatments] })
      expect(r.ok).toBe(true)
      expect(r.discountByLineCents).toEqual([1000, 0])
    }
  })
  it('rejects a code when a treatment card is all the bag holds', async () => {
    const r = await validatePromoCode(db(promoOf({ scope: 'gift_cards' })), { code: 'TEST10', items: [treatments] })
    expect(r).toEqual({ ok: false, rejection: 'no_eligible_items' })
  })
  it('tells a treatment card from an experience, which also costs what it is worth', () => {
    expect(takesNoDiscountCode(treatments)).toBe(true)
    expect(takesNoDiscountCode(privilege)).toBe(true)
    expect(takesNoDiscountCode(experience)).toBe(false)
    expect(takesNoDiscountCode(regular)).toBe(false)
  })
})
```

- [ ] **Step 2: Run, fail, implement `takesNoDiscountCode`, run, pass.** `npx vitest run src/lib/orders/promo.test.ts`
- [ ] **Step 3: The preview route and the checkout screen.** `validate-promo`: read `treatments` as described. `CheckoutClient`: `promoItemsPayload` adds `treatments: true` for a card with a `selection`; `codesCanApply` does not count a card with a `selection`; whenever the bag holds one, show under the code box (or in its place when the box is hidden) the line from `giftShop.noCodeOnTreatments`: ES `Los códigos de descuento no aplican a las gift cards de tratamientos.` EN `Discount codes do not apply to treatment gift cards.`
- [ ] **Step 4: Check and commit.** `npx tsc --noEmit`; `npx eslint` on touched files. `feat(giftcards): discount codes leave treatment gift cards at full value`

---

### Task 6: Issuing and registering the card

**Files:**
- Modify: `src/lib/orders/giftCardItems.ts` (`giftCardChildRow`), `src/lib/orders/pipeline.ts` (`OrderItemRow`, `handoffGiftCardItems`), `src/lib/giftshop/fulfillment.ts` (`fulfillOrder` step 1, `registerInMindbody`), `src/lib/testing/orderPipelineWorld.ts`
- Test: `src/lib/orders/giftCardItems.test.ts`, `src/lib/orders/treatmentCardPurchase.test.ts` (new; same mocks as `giftCardPurchase.test.ts`)

**Interfaces:**
- Consumes: columns of Task 2; `treatmentCardsEnabled` (Task 3).
- Produces:
  - `giftCardChildRow`: `item.gc_catalog_item_id: string | null`, plus optional `gc_treatment_names?: string[] | null`, `gc_promotion_id?: string | null`, `gc_promotion_name?: string | null`. A line with treatment names and no catalogue item gives `item_kind: 'treatments'`, `catalog_item_id: null`, `treatment_names`, and `promotion_id` / `promotion_name` only when set. Any other line gives exactly today's row.
  - `OrderItemRow` (pipeline.ts): the three optional `gc_*` fields.
  - `gc_orders` rows of kind `treatments` carry `treatment_names`, `promotion_id`, `promotion_name`.
  - Test world: `world.giftCardSales: Array<{ giftCardId: number; amount: number; barcodeId?: string }>` (every sale Mindbody was asked for; cleared by `resetWorld`); `world.giftCardSaleValue: 'paid' | number | undefined` (what Mindbody answers as `Value`: the amount paid, a fixed number, or nothing as today; reset to `undefined`); `seedTreatmentCardPurchase(line: FakeRow = {}): void`.

- [ ] **Step 1: Failing child-row tests** (add inside the file's `describe('giftCardChildRow')`, where `base` lives. In that describe's test "only writes columns that exist on gc_orders", add `'treatment_names', 'promotion_id', 'promotion_name'` to `GC_ORDERS_COLUMNS`, name `20261203_treatment_gift_cards` in its comment, and add the promotion row of the second test below to its `rows`.)

```ts
it('turns a treatment line into a card order that carries its treatments', () => {
  const row = giftCardChildRow({ ...base, item: { ...base.item, gc_catalog_item_id: null, name_es: 'Gift Card de tratamientos',
    total_cents: 23005, tax_cents: 1505, gc_face_value_cents: 23005,
    gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] }, catalog: undefined })
  expect(row).toMatchObject({ item_kind: 'treatments', catalog_item_id: null, item_name: 'Gift Card de tratamientos',
    base_amount_cents: 21500, itbms_cents: 1505, total_cents: 23005,
    treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
  expect(row).not.toHaveProperty('promotion_id')
})
it('keeps the promotion of a promotion card', () => {
  const row = giftCardChildRow({ ...base, item: { ...base.item, gc_catalog_item_id: null, name_es: 'Promo Navidad',
    gc_treatment_names: ['Masaje Relajante'], gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' }, catalog: undefined })
  expect(row).toMatchObject({ item_kind: 'treatments', promotion_id: 'p1', promotion_name: 'Promo Navidad' })
})
it('writes none of the new columns for a card from the catalogue', () => {
  const row = giftCardChildRow(base)
  for (const k of ['treatment_names', 'promotion_id', 'promotion_name']) expect(row).not.toHaveProperty(k)
})
```
- [ ] **Step 2: Run, fail, implement, run, pass.** `npx vitest run src/lib/orders/giftCardItems.test.ts`
- [ ] **Step 3: The test world.** In `orderPipelineWorld.ts`: the fake `purchaseGiftCard` (its argument is the real `PurchaseGiftCardInput`: `giftCardId`, `barcodeId`, `purchaserClientId`, `paymentInfo: { Metadata: { Amount } }`) keeps its existing `world.calls` line, also records `{ giftCardId, amount: paymentInfo.Metadata.Amount, barcodeId }` in `world.giftCardSales`, and adds `Value` to its answer per `world.giftCardSaleValue`. `seedTreatmentCardPurchase(line)` calls `seedCardPurchase(1, { status: 'captured', captured_at: '2026-12-02T20:31:00.000Z', subtotal_cents: 23005, total_cents: 23005, tax_cents: 1505 }, { status: 'captured', tilopay_tpt: '6590904', tilopay_method: '||Visa|4242', amount_cents: 23005 })`, then replaces these fields of `world.tables.order_items[0]` (spread `line` last): `name_es: 'Gift Card de tratamientos', unit_price_cents: 23005, total_cents: 23005, tax_cents: 1505, tax_rate_code: '01', gc_catalog_item_id: null, gc_face_value_cents: 23005, gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], gc_delivery_method: 'email'`; then `gc_shop_settings[0].treatments_mindbody_giftcard_id = 10121` and `world.giftCardSaleValue = 'paid'`.
- [ ] **Step 4: Failing purchase tests** (`treatmentCardPurchase.test.ts`; copy the mock block, `run`, `emails` and `cards` helpers from `giftCardPurchase.test.ts`)

```ts
const names = ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante']

describe('a paid treatment gift card', () => {
  it('is issued with its treatments and no printed amount', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(cards()[0]).toMatchObject({ item_kind: 'treatments', catalog_item_id: null, treatment_names: names,
      base_amount_cents: 21500, itbms_cents: 1505, total_cents: 23005, status: 'fulfilled', mindbody_status: 'registered', mindbody_error: null })
    expect(world.tables.gift_cards[0]).toMatchObject({ amount_cents: 23005, base_amount_cents: 21500, tax_cents: 1505,
      gift_treatment_names: names, print_amount: false, print_treatments: true })
  })
  it('is sold in Mindbody as the open-value card, for the full total, under its own serial', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(world.giftCardSales).toEqual([{ giftCardId: 10121, amount: 230.05, barcodeId: world.tables.gift_cards[0].serial }])
  })
  it('sends one gift email, one receipt and one staff notice', async () => {
    seedTreatmentCardPurchase(); await run()
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(world.emails[2].subject).toBe('Venta online MO-0004AB: 1 gift card · $230.05')
  })
  it('keeps the promotion on the card', async () => {
    seedTreatmentCardPurchase({ name_es: 'Promo Navidad', gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad' }); await run()
    expect(world.tables.gift_cards[0]).toMatchObject({ promotion_id: 'p1', promotion_name: 'Promo Navidad' })
  })
  it('sells and sends nothing twice when the finished purchase is run again', async () => {
    seedTreatmentCardPurchase(); await run(); await run()
    expect(world.giftCardSales).toHaveLength(1)
    expect(emails().filter((e) => e.startsWith('gift'))).toHaveLength(1)
  })
  it('is issued and emailed, not registered, when no Mindbody card is chosen', async () => {
    seedTreatmentCardPurchase(); world.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = null; await run()
    expect(cards()[0]).toMatchObject({ mindbody_status: 'skipped', mindbody_error: 'No hay tarjeta de Mindbody elegida para gift cards de tratamientos' })
    expect(world.giftCardSales).toEqual([])
  })
  it('records it when Mindbody gives the card another value', async () => {
    seedTreatmentCardPurchase(); world.giftCardSaleValue = 200; await run()
    expect(String(cards()[0].mindbody_error)).toMatch(/^Valor distinto: .* dice 230\.05 y Mindbody la emitió por 200\.00 \(gift card 10121\)$/)
    expect(cards()[0].mindbody_status).toBe('registered')
  })
})
```

- [ ] **Step 5: Run, fail.** `npx vitest run src/lib/orders/treatmentCardPurchase.test.ts`
- [ ] **Step 6: Implement.**
  - `handoffGiftCardItems`: pass `gc_catalog_item_id` as it is (null, not `''`), and the three new fields; the "catalog row missing" log only for a line that has a catalogue id.
  - `fulfillOrder` step 1, when `order.item_kind === 'treatments'`: `base_amount_cents` and `tax_cents` from the order as for an experience; `gift_treatment_names: order.treatment_names`; `promotion_id` and `promotion_name` added to the insert only when the order has them; `print_amount: false`; `print_treatments: true`. Expiry is untouched: the months every online card gets. Other kinds: unchanged.
  - `registerInMindbody`: for kind `treatments` the Mindbody card id is `settings.treatments_mindbody_giftcard_id` and there is no layout; missing → `skipped` with the message asserted above. The sale, tender, serial-as-barcode and the existing "Valor distinto" check then run as for every card, with the card id used in the sale in the note. The comment above that check says Mindbody issues a card at its product's value: add that the open-value card is the exception (it takes the amount paid, spec 7.1).
- [ ] **Step 7: Run both test files and the existing card tests, pass.** `npx vitest run src/lib/orders/treatmentCardPurchase.test.ts src/lib/orders/giftCardPurchase.test.ts src/lib/orders/giftCardItems.test.ts src/lib/orders/pipeline.test.ts`
- [ ] **Step 8: Commit.** `feat(giftcards): a treatment gift card is issued and sold in Mindbody at what was paid`

---

### Task 7: What the recipient reads

**Files:**
- Create: `src/lib/giftshop/cardFace.ts`
- Modify: `src/lib/email/templates/giftcard.ts`, `src/lib/giftshop/fulfillment.ts` (`deliverOrder`), `src/app/gift/[token]/page.tsx`
- Test: `src/lib/giftshop/cardFace.test.ts`, `src/lib/email/templates/giftcard.test.ts`

**Interfaces:**
- Consumes: `TREATMENT_CARD_NAME`, `TREATMENT_CARD_SUBJECT`, `TREATMENT_CARD_NOTE` (Task 1); `gc_orders.treatment_names` (Task 6).
- Produces:

```ts
// cardFace.ts
export interface CardFace { treatments: string | null; showAmount: boolean; showNote: boolean }
export function cardFace(card: { gift_treatment_names?: string[] | null; print_amount?: boolean | null }): CardFace
// giftcard.ts — GiftEmailData
treatments?: string[] | null     // a treatment card: shown in place of the amount
```
`cardFace`: `treatments` is `formatTreatmentNames(...)` or null; `showAmount` is false only when `print_amount === false`; `showNote` is true when there are treatments and the amount is hidden.

- [ ] **Step 1: Failing tests**

```ts
// cardFace.test.ts
it('shows the treatments and the note, and no amount, on a treatment card', () => {
  expect(cardFace({ gift_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], print_amount: false }))
    .toEqual({ treatments: '2× Masaje Relajante · Facial Hidratante', showAmount: false, showNote: true })
})
it('shows the amount on every card that says to, and on cards from before the flag', () => {
  expect(cardFace({ print_amount: true })).toEqual({ treatments: null, showAmount: true, showNote: false })
  expect(cardFace({})).toEqual({ treatments: null, showAmount: true, showNote: false })
  expect(cardFace({ gift_treatment_names: ['Mimosa Relax'], print_amount: true })).toEqual({ treatments: 'Mimosa Relax', showAmount: true, showNote: false })
})

// giftcard.test.ts (append; `gift(over)` is the file's own helper: a $100 card from Juan David Vansice)
const treatmentGift = (over: Parameters<typeof gift>[0] = {}) => gift({ itemName: 'Gift Card de tratamientos', amountLabel: '$230.05',
  treatments: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], ...over })

describe('gift email for a treatment gift card', () => {
  it('shows the treatments and the note, and no dollar figure', () => {
    const { subject, html } = treatmentGift()
    expect(subject).toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Tratamientos de spa 🎁')
    expect(html).toContain('2× Masaje Relajante · Facial Hidratante')
    expect(html).toContain('Esta gift card equivale al valor de estos tratamientos el día de la compra. Si un precio cambia o la promoción termina, la diferencia se paga en el spa.')
    expect(subject + html).not.toMatch(/\$\s?\d/)
    expect(html).not.toContain('230')
  })
  it('names a promotion card after its promotion, in the subject too', () => {
    expect(treatmentGift({ itemName: 'Promo Navidad', treatments: ['Masaje Relajante', 'Masaje Relajante'] }).subject)
      .toBe('Juan David Vansice te envió un regalo de Mimosa Spa: Promo Navidad 🎁')
  })
  it('writes the subject and the note in English for an English order', () => {
    const { subject, html } = treatmentGift({ locale: 'en' })
    expect(subject).toBe('Juan David Vansice sent you a Mimosa Spa gift: Spa treatments 🎁')
    expect(html).toContain('This gift card is worth the value of these treatments on the day it was bought.')
  })
  it('still numbers treatment cards when several reach one person', () => {
    expect(treatmentGift({ position: { index: 1, total: 2 } }).subject).toContain('Tratamientos de spa (1 de 2) 🎁')
  })
  it('escapes a treatment name', () => {
    expect(treatmentGift({ treatments: ['Masaje <b>Relax</b>'] }).html).toContain('Masaje &lt;b&gt;Relax&lt;/b&gt;')
  })
  it('changes nothing for a card without treatments', () => {
    expect(gift({ treatments: null })).toEqual(gift())
    expect(gift().html).toContain('$100')
  })
})
```
- [ ] **Step 2: Run, fail.** `npx vitest run src/lib/giftshop/cardFace.test.ts src/lib/email/templates/giftcard.test.ts`
- [ ] **Step 3: Implement.** Email: with `treatments`, the name in the subject and above the box is `TREATMENT_CARD_SUBJECT[locale]` when `itemName` is `TREATMENT_CARD_NAME.es`, otherwise `itemName`; inside the box the formatted treatments replace the amount (Georgia, 20px, same colour); the note is a paragraph under the box, styled like the "Recibiste 2 gift cards" sentence; names are escaped with `esc`. `deliverOrder`: pass `treatments: order.item_kind === 'treatments' ? order.treatment_names ?? null : null`. Card page: add `print_amount` to its select, take `cardFace(card)`, render the amount only when `showAmount`, and the note (both languages, like the page's other two-language lines) under the box when `showNote`.
- [ ] **Step 4: Run, pass; `npx tsc --noEmit` clean.**
- [ ] **Step 5: Commit.** `feat(giftcards): the person receiving a treatment gift card sees the treatments, not an amount`

---

### Task 8: What the buyer and staff read after paying

**Files:**
- Modify: `src/lib/email/templates/orderReceipt.ts`, `src/lib/orders/orderReceipt.ts`, `src/lib/giftshop/thankYouCards.ts`, `src/app/[locale]/checkout/gracias/page.tsx`
- Test: `src/lib/orders/orderReceipt.test.ts`, `src/lib/giftshop/thankYouCards.test.ts`

**Interfaces:**
- Consumes: `gc_orders.treatment_names`, `base_amount_cents`, `itbms_cents` (Task 6); `gift_cards.gift_treatment_names`.
- Produces:

```ts
// email/templates/orderReceipt.ts — ReceiptCardLine
treatments?: string | null       // "2× Masaje Relajante · Facial Hidratante"
taxLine?: string | null          // "Subtotal $215.00 · ITBMS (7%) $15.05"
// orders/orderReceipt.ts
// ReceiptChild gains: treatment_names?: string[] | null   (sendOrderReceipt already reads gc_orders with select('*'))
/** One card of the staff notice, as plain text; the caller escapes it. */
export function noticeCardLine(child: ReceiptChild, card: ReceiptCard | undefined): string
// giftshop/thankYouCards.ts
// thankYouCards input gains: treatments?: Map<string, string>   (formatted treatments by gift_cards id, like `tokens`)
// ThankYouCard gains: treatments?: string | null               (the key is set only when the card has treatments)
```

- [ ] **Step 1: Failing tests**

```ts
// orderReceipt.test.ts (append; `child`, `loaded`, `cards`, `now` are the file's own; import noticeCardLine)
describe('receipt for a treatment gift card', () => {
  const treatmentCard = child(1, { item_name: 'Gift Card de tratamientos', total_cents: 23005, base_amount_cents: 21500,
    itbms_cents: 1505, face_value_cents: 23005, treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
  const data = buildOrderReceiptData({ loaded: loaded(), children: [treatmentCard, child(2)], cards, siteUrl: 'https://www.mimosaretreat.com', now })
  it('lists the treatments and the tax of the card', () => {
    expect(data.lines[0]).toMatchObject({ name: 'Gift Card de tratamientos', valueLabel: '$230.05',
      treatments: '2× Masaje Relajante · Facial Hidratante', taxLine: 'Subtotal $215.00 · ITBMS (7%) $15.05' })
  })
  it('adds neither line to a card without treatments', () => {
    expect(data.lines[1].treatments ?? null).toBeNull()
    expect(data.lines[1].taxLine ?? null).toBeNull()
  })
  it('prints both in the email', () => {
    const { html } = orderReceiptEmail(data)
    expect(html).toContain('2× Masaje Relajante · Facial Hidratante')
    expect(html).toContain('Subtotal $215.00 · ITBMS (7%) $15.05')
  })
  it('tells staff which treatments a card holds', () => {
    expect(noticeCardLine(treatmentCard, cards.get('card-1')))
      .toBe('Gift Card de tratamientos (vale $230.05) → Ana Pérez (MO000001): 2× Masaje Relajante · Facial Hidratante')
    expect(noticeCardLine(child(2), undefined)).toBe('Gift Card $50 → Luis Gómez (s/n)')
  })
})

// thankYouCards.test.ts (append; `page`, `line`, `issued` are the file's own)
describe('thankYouCards for a treatment gift card', () => {
  it('shows what the card holds once the card exists', () => {
    const { cards } = page({ lines: [line({ name_es: 'Gift Card de tratamientos' })], issued: [issued(1)],
      tokens: new Map([['card1', 'tok1']]), treatments: new Map([['card1', '2× Masaje Relajante · Facial Hidratante']]) })
    expect(cards[0].treatments).toBe('2× Masaje Relajante · Facial Hidratante')
  })
  it('has nothing to show for a card with no treatments, or one not issued yet', () => {
    expect(page().cards.every((c) => c.treatments == null)).toBe(true)
  })
})
```

- [ ] **Step 2: Run, fail, implement, run, pass.** `npx vitest run src/lib/orders/orderReceipt.test.ts src/lib/giftshop/thankYouCards.test.ts`. `cardLine` sets `treatments` from `child.treatment_names` and `taxLine` only for a card with treatments (`Subtotal <base> · ITBMS (7%) <itbms>`, the same in both languages). `sendOrderReceipt` builds its staff list with `noticeCardLine` (today's inline line, moved, plus `: <treatments>` when the card has them). Receipt template: under the card's name the treatments in 13px grey, then `taxLine` in the same style, both only when set and both escaped. Thank-you page: add `gift_treatment_names` to its `gift_cards` select (an existing column — do not add anything to the `order_items` or `gc_orders` selects), pass the formatted lists as `treatments`, and show a card's treatments under its name in its box.
- [ ] **Step 3: Run the page's own tests; `npx tsc --noEmit` clean.** `npx vitest run "src/app/[locale]/checkout/gracias/page.test.ts"`
- [ ] **Step 4: Commit.** `feat(giftcards): receipt, staff notice and thank-you page show a card's treatments`

---

### Task 9: What staff see in the orders list — a card's treatments, and a wrong value in Mindbody

**Files:**
- Modify: `src/lib/orders/giftCardItems.ts`, `src/lib/orders/paidStatus.ts`, `src/lib/orders/attentionQuery.ts`, `src/app/api/admin/orders/route.ts`, `src/app/api/admin/orders/[id]/route.ts`, `src/app/admin/pedidos/page.tsx`
- Test: `src/lib/orders/giftCardItems.test.ts`, `src/lib/orders/paidStatus.test.ts`, `src/lib/orders/attentionQuery.test.ts`, `src/app/api/admin/orders/[id]/route.test.ts`

**Interfaces:**
- Consumes: `gc_orders.mindbody_error` starting with `Valor distinto` (written by `registerInMindbody` today); `gc_orders.treatment_names`, `promotion_name` (Task 6); `parentOrderNumber` (`giftCardItems.ts`).
- Produces:

```ts
// giftCardItems.ts
export interface AdminCardSummary { id: string; order_number: string; status: string; mindbody_error: string | null; treatments: string | null; promotion_name: string | null }
/** What the admin order list shows of a card's own row (gc_orders), whatever other columns the row carries. */
export function adminCardSummary(row: { id: string; order_number: string; status: string; mindbody_error?: string | null; treatment_names?: string[] | null; promotion_name?: string | null }): AdminCardSummary
// paidStatus.ts
export const VALUE_MISMATCH_PREFIX = 'Valor distinto'
/** A card of this order was issued in Mindbody for another value than it shows. */
export function cardValueMismatch(o: { gift_card_children?: ReadonlyArray<{ mindbody_error?: string | null }> }): boolean
// AttentionOrder gains: gift_card_children?: ReadonlyArray<{ mindbody_error?: string | null }>   (the name the admin list already returns)
// needsAttention(o) also returns true when cardValueMismatch(o)
export function attentionFilter(openHoldOrderIds: readonly string[], valueMismatchOrderIds?: readonly string[]): string
// attentionQuery.ts
export async function valueMismatchOrderIds(supabase: SupabaseClient): Promise<string[]>
```
- `GET /api/admin/orders`: each order's `gift_card_children` are `AdminCardSummary` objects.
- Admin order action `card_value_checked`: clears `mindbody_error` on this order's cards whose note starts with the prefix, and records who said so in the order's notes.

- [ ] **Step 1: Failing tests**

```ts
// giftCardItems.test.ts (append)
describe('adminCardSummary', () => {
  it('keeps what the admin list shows of a card and drops the rest of the row', () => {
    expect(adminCardSummary({ id: 'g1', order_number: 'MO-001234-G1', status: 'fulfilled', mindbody_error: null,
      treatment_names: ['Masaje Relajante', 'Masaje Relajante'], promotion_name: 'Promo Navidad', buyer_email: 'juan@x.co' } as never))
      .toEqual({ id: 'g1', order_number: 'MO-001234-G1', status: 'fulfilled', mindbody_error: null, treatments: '2× Masaje Relajante', promotion_name: 'Promo Navidad' })
  })
  it('summarises a card from before the new columns', () => {
    expect(adminCardSummary({ id: 'g2', order_number: 'MO-001234-G2', status: 'paid' }))
      .toEqual({ id: 'g2', order_number: 'MO-001234-G2', status: 'paid', mindbody_error: null, treatments: null, promotion_name: null })
  })
})

// paidStatus.test.ts (append; import attentionFilter)
describe('a card issued in Mindbody for another value', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  const finished = { status: 'fulfilled', failure_code: null }
  it('makes a finished order need attention', () => {
    expect(needsAttention({ ...finished, gift_card_children: [{ mindbody_error: null }, { mindbody_error: note }] })).toBe(true)
  })
  it('is not any other card note, and is not an order with no cards', () => {
    expect(needsAttention({ ...finished, gift_card_children: [{ mindbody_error: 'No Mindbody GC product mapped' }, { mindbody_error: null }] })).toBe(false)
    expect(needsAttention(finished)).toBe(false)
  })
  it('adds those orders to the database filter, with no empty id list', () => {
    expect(attentionFilter([], ['o9'])).toContain('id.in.(o9)')
    expect(attentionFilter(['o1'], ['o9'])).toContain('id.in.(o1,o9)')
    expect(attentionFilter([], [])).toBe(attentionFilter([]))
    expect(attentionFilter([], [])).not.toContain('id.in.')
  })
})

// attentionQuery.test.ts (append; import valueMismatchOrderIds)
describe('valueMismatchOrderIds: purchases with a card issued in Mindbody for another value', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  it('finds the orders of the cards that carry the note, and no other', async () => {
    const db = fakeSupabase({
      orders: [{ id: 'o1', order_number: 'MO-0007AB' }, { id: 'o2', order_number: 'MO-0007AC' }, { id: 'o3', order_number: 'MO-0007AD' }],
      gc_orders: [
        { order_number: 'MO-0007AB-G1', mindbody_error: note },
        { order_number: 'MO-0007AB-G2', mindbody_error: note },
        { order_number: 'MO-0007AC-G1', mindbody_error: 'No Mindbody GC product mapped' },
        { order_number: 'MO-0007AD-G1', mindbody_error: null },
      ],
    })
    expect(await valueMismatchOrderIds(db)).toEqual(['o1'])
  })
  it('has no orders to add when no card carries the note', async () => {
    expect(await valueMismatchOrderIds(fakeSupabase({ orders: [{ id: 'o1', order_number: 'MO-0007AB' }], gc_orders: [] }))).toEqual([])
  })
})

// [id]/route.test.ts (append; `act`, `order`, `world`, `seedGiftCardOrder` are the file's own)
describe('POST /api/admin/orders/[id] with action "card_value_checked"', () => {
  const note = 'Valor distinto: la tarjeta MO000012 dice 230.05 y Mindbody la emitió por 200.00 (gift card 10121)'
  const notes = () => world.tables.gc_orders.map((c) => c.mindbody_error)
  it('clears the value note of this order’s cards, of no other, and records who said so', async () => {
    seedGiftCardOrder({ status: 'fulfilled' }, { status: 'captured' })
    world.tables.gc_orders = [
      { id: 'g1', order_number: 'MO-0004AB-G1', mindbody_error: note },
      { id: 'g2', order_number: 'MO-0004AB-G2', mindbody_error: 'No Mindbody GC product mapped' },
      { id: 'g3', order_number: 'MO-0004AC-G1', mindbody_error: note },           // another purchase
    ]
    const res = await act('card_value_checked')
    expect(res.status).toBe(200)
    expect(notes()).toEqual([null, 'No Mindbody GC product mapped', note])
    expect(order().notes).toContain('Valor de la gift card dado por corregido por recepcion@example.com')
    expect(world.calls).toEqual([])
  })
  it('refuses an order none of whose cards carries the note', async () => {
    seedGiftCardOrder({ status: 'fulfilled' }, { status: 'captured' })
    const res = await act('card_value_checked')
    expect(res.status).toBe(409)
  })
})
```
- [ ] **Step 2: Run, fail.** `npx vitest run src/lib/orders/giftCardItems.test.ts src/lib/orders/paidStatus.test.ts src/lib/orders/attentionQuery.test.ts "src/app/api/admin/orders/[id]/route.test.ts"`
- [ ] **Step 3: Implement.**
  - `valueMismatchOrderIds`: read `gc_orders.order_number` where `mindbody_error` is like `Valor distinto%`, take each parent number with `parentOrderNumber` (a card with no parent, from the old one-card shop, is skipped), look the orders up by `order_number`, return their ids without repeats; on a read error log an `ALARM:` line like `openHoldOrderIds` does and return `[]`. `attentionFilterFor` passes both lists.
  - `GET /api/admin/orders`: read the children with `select('*')` in place of `'id, order_number, status'` (a column that does not exist yet then cannot break the list) and return them through `adminCardSummary`.
  - `src/app/admin/pedidos/page.tsx`: where an order lists its cards (`gift_card_children`), show under each one its `treatments` and, when set, `Promoción: <promotion_name>`, in the small grey text the list uses; a card whose note starts with the prefix shows the note in the list's warning style and the button `Valor corregido en Mindbody`, which posts the action `card_value_checked` after the confirm `¿Ya corregiste el valor de la tarjeta en Mindbody?` and reloads the list.
  - `POST /api/admin/orders/[id]`: the action, written like `hold_released`: 409 `Este pedido no tiene una gift card con valor distinto.` when no card of the order carries the note; otherwise clear the note on those cards, append `Valor de la gift card dado por corregido por <email>` to the order's notes the way the other actions do, and answer `{ ok: true }`. It calls neither Tilopay nor Mindbody.
- [ ] **Step 4: Run, pass; `npx tsc --noEmit` clean.**
- [ ] **Step 5: Commit.** `feat(admin): the orders list shows a card's treatments, and a card issued in Mindbody for another value needs attention`

---

### Task 10: The builder screen

**Files:**
- Create: `src/components/giftshop/TreatmentCardBuilder.tsx`
- Modify: `src/components/giftshop/GiftShopClient.tsx`, `src/components/bag/BagDrawer.tsx`, `src/components/checkout/CheckoutClient.tsx`, `src/messages/es.json`, `src/messages/en.json`

**Interfaces:**
- Consumes: Task 1 (`priceTreatmentCard`, `treatmentCardName`, `setTreatmentQty`, `setPromotion`, limits); Task 3 (`GET /api/giftcards/treatment-options`, `catalog.treatmentCards`); Task 4 (`BagGiftCard` fields).
- Produces:

```ts
export interface BuiltTreatmentCard { selection: TreatmentSelection; price: TreatmentCardPrice }
export function TreatmentCardBuilder(props: {
  locale: 'es' | 'en'
  options: TreatmentCardOptions
  initialPromotionId?: string | null
  onChange: (built: BuiltTreatmentCard | null) => void     // null while the selection is not a valid card
}): JSX.Element
```
`GiftShopClient` keeps new state `initialPromotionId: string | null` (null in this task; Task 11 fills it from the link) and passes it to the builder.

New `giftShop` strings (ES / EN): `modeAmount` Regala un monto / Give an amount · `modeTreatments` Regala tratamientos / Give treatments · `groupBody` Masajes y corporales / Massages and body · `groupFacial` Faciales / Facials · `groupAddon` Adicionales / Add-ons · `groupPromos` Promociones / Promotions · `yourGift` Tu regalo / Your gift · `subtotal` Subtotal / Subtotal · `itbms` ITBMS (7%) / ITBMS (7%) · `total` Total / Total · `builderNote` La gift card se carga con este valor. Quien la recibe ve los tratamientos, no el monto. / The gift card is loaded with this value. The person receiving it sees the treatments, not the amount. · `builderEmpty` Elige al menos un tratamiento o una promoción. / Choose at least one treatment or a promotion. · `builderAddonOnly` Los adicionales se regalan junto a un tratamiento o una promoción. / Add-ons are given alongside a treatment or a promotion. · `builderMax` Máximo 20 tratamientos por gift card. / At most 20 treatments per gift card. · `builderLoadError` No pudimos cargar los tratamientos. Intenta de nuevo. / We could not load the treatments. Please try again. · `itbmsIncluded` ITBMS incluido / ITBMS included · `add` Agregar / Add · `remove` Quitar / Remove.

- [ ] **Step 1: The builder component.** Four groups in the order body, facial, add-ons, promotions; a group with nothing to offer is not rendered; groups start closed (`aria-expanded` buttons), except the promotions group when `initialPromotionId` names an offered promotion, which then starts chosen. A treatment row: name, duration when known, price without tax (`usd` with cents only when not whole), and a stepper (`−`, quantity, `+`, each at least 44×44 px, labelled with the treatment's name) that stops at `MAX_QTY_PER_TREATMENT`; a row with quantity 0 shows one `+` button. A promotion row: title, its treatments through `formatTreatmentNames`, its price, and a single-choice toggle. Under the groups: "Tu regalo" with the formatted names, then `Subtotal`, `ITBMS (7%)`, `Total` on one line each with tabular figures, then `builderNote`. While the selection is not a valid card show the matching message (`builderEmpty`, `builderAddonOnly`, `builderMax`) in place of the totals. Every change calls `onChange` with the priced card or `null`. No price is computed here except through `priceTreatmentCard`.
- [ ] **Step 2: The shop.** In `GiftShopClient`: when `catalog.treatmentCards && FEATURES.bag`, the pick step starts with a two-button switch (`modeAmount` | `modeTreatments`, `role="tablist"`); `modeTreatments` fetches `/api/giftcards/treatment-options` once (spinner while loading; `builderLoadError` with a retry on failure) and renders the builder with a `ShopBottomBar` whose next button is disabled until `onChange` gave a card and whose `nextLabel` carries the total once there is one (`Continuar · $230.05`), so the total stays in view on a phone. Continuing stores the built card in new state `custom: BuiltTreatmentCard | null`, clears `item`, and goes to `details`. The details step renders for `item` or `custom`; for `custom` its heading is `treatmentCardName(price, locale)`, followed by the formatted names and `Total $…`; the WhatsApp delivery option is not offered; if WhatsApp was selected, reset to email. Adding to the bag for `custom` calls `addGiftCard({ name: treatmentCardName(price, locale), amountCents: price.totalCents, itbmsCents: price.itbmsCents, selection, treatmentNames: price.names, recipientName, recipientEmail (email delivery only), deliveryMethod, message, deliveryDate })` — no `catalogItemId`, no `recipientPhone` — then does what the fixed card does (back to pick, `justAdded`, open the bag, and `track('giftshop_add_to_bag', { locale, meta: { item: <the card's name>, delivery: method } })`) and clears `custom`. A non-null `initialPromotionId` opens the shop directly in `modeTreatments`. With `treatmentCards` false the screen is exactly today's.
- [ ] **Step 3: The bag and the checkout summary.** `BagDrawer` gift row and the `CheckoutClient` summary row: under the name, the card's `formatTreatmentNames(g.treatmentNames)` in the small grey style of the recipient line, and under the amount `itbmsIncluded` when `g.itbmsCents`. Nothing changes for a card without `treatmentNames`.
- [ ] **Step 4: Look at it** on the local test server (`giftshop-e2e`, port 3100; requires Task 2's migration applied and the setting chosen — if the owner has not done so yet, do steps 1 to 3, commit, and leave this step and step 5 for Task 12, saying so in the report). At 375px and at desktop width: open `/giftcards`, switch to "Regala tratamientos", add two of one treatment and one facial, check the totals against `priceTreatmentCard` by hand, add an add-on alone (message, button disabled), choose a promotion, continue, fill the recipient, add to the bag; the bag and `/checkout` show the treatments, the total and "ITBMS incluido". No horizontal scroll, no console errors, focus visible on every control, and the fixed cards work as before.
- [ ] **Step 5: Check and commit.** `npx tsc --noEmit`; `npx eslint` on touched files; `npx vitest run` (whole suite). `feat(giftcards): build a gift of treatments in the gift card shop`

---

### Task 11: "Regalar esta promoción"

**Files:**
- Modify: `src/lib/giftshop/treatmentCard.ts`, `src/components/giftshop/GiftShopClient.tsx`, `src/components/promotions/PromotionsList.tsx`, `src/components/promotions/PromotionCard.tsx`, `src/messages/es.json`, `src/messages/en.json`
- Test: `src/lib/giftshop/treatmentCard.test.ts`

**Interfaces:**
- Consumes: `GiftShopClient` state `initialPromotionId` (Task 10); `catalog.treatmentCards` and `catalog.shopEnabled` (Task 3); `GIFT_CARDS_PATH` and `FEATURES` from `@/lib/nav`.
- Produces: the link `<GIFT_CARDS_PATH>?regalar=<promotion id>`; `PromotionCard` prop `giftHref?: string | null`; in `treatmentCard.ts`:

```ts
/** The promotion a "Regalar esta promoción" link names: the `regalar` value when it is a UUID, otherwise null. */
export function promotionIdFromSearch(search: string): string | null
```

- [ ] **Step 1: Failing test, then the function** (append to `treatmentCard.test.ts`; `npx vitest run src/lib/giftshop/treatmentCard.test.ts`)

```ts
it('reads the promotion to gift from the link, and nothing else', () => {
  expect(promotionIdFromSearch('?regalar=3f2b8c1e-5d47-4a9b-8e21-7c6f0a1b2c3d')).toBe('3f2b8c1e-5d47-4a9b-8e21-7c6f0a1b2c3d')
  expect(promotionIdFromSearch('?utm_source=ig&regalar=3F2B8C1E-5D47-4A9B-8E21-7C6F0A1B2C3D')).toBe('3F2B8C1E-5D47-4A9B-8E21-7C6F0A1B2C3D')
  for (const s of ['', '?regalar=', '?regalar=abc', '?regalar=%3Cscript%3E', '?otro=1']) expect(promotionIdFromSearch(s)).toBeNull()
})
```
- [ ] **Step 2: The shop reads the link.** In `GiftShopClient`, once on mount, set `initialPromotionId` from `promotionIdFromSearch(window.location.search)`. Do not read `searchParams` in `src/app/[locale]/giftcards/page.tsx`: that forces the page to render on the server at every visit.
- [ ] **Step 3: The link.** `PromotionsList` fetches `/api/giftcards/catalog` once; when `FEATURES.giftShop && FEATURES.bag` and the answer has `shopEnabled` and `treatmentCards`, each `PromotionCard` whose promotion has a price above 0 gets `giftHref`. `PromotionCard` renders it under the booking button as a secondary, full-width link labelled `promotions.giftThis`: ES `Regalar esta promoción`, EN `Gift this promotion`. It uses the same locale-aware link the card's neighbours use. No `giftHref`, no link, and the card is exactly today's.
- [ ] **Step 4: Look at it** (same condition as Task 10 step 4): on `/promociones` at 375px each promotion shows the link; it opens the shop on "Regala tratamientos" with that promotion chosen and its total shown; a made-up id opens the builder with nothing chosen.
- [ ] **Step 5: Check and commit.** `npx tsc --noEmit`; `npx eslint` on touched files. `feat(giftcards): gift a promotion from the promotions page`

---

### Task 12: Run it end to end

No code. Each step is a check with the owner; record the outcome in the report.

- [ ] **Step 1: The database.** The owner has run `supabase/checks/treatment_gift_cards_columns.sql` (answer as expected in Task 2) and then `supabase/migrations/20261203_treatment_gift_cards.sql` in the Supabase SQL editor. Running the check again shows the seven new columns.
- [ ] **Step 2: The switch.** On the test server, signed in by the owner in the built-in browser pane: `/admin/giftcards/shop` shows the new field with one option, "Mimosa Gift Card"; choosing it saves. **This setting is shared with production:** the feature goes live the moment this code is deployed with the setting filled in. If the owner wants the deploy to be dark, the field is emptied again after this task.
- [ ] **Step 3: The looks left for here**, if any: Task 10 step 4 and Task 11 step 4.
- [ ] **Step 4: Three test purchases** (test mode; the owner types the test card): (a) two of one massage and a facial, by email; (b) a promotion alone, from "Regalar esta promoción", delivered to the buyer; (c) a treatment card together with a fixed $50 card. For each: the thank-you page; the card in `/admin/giftcards/issued` with its treatments, amount and `registered`; the order in `/admin/pedidos`, not among those needing attention; the sent emails read back from the mail service for that order only (one gift per emailed card, one receipt, one staff notice): gift email with treatments, the note and no dollar figure; receipt with treatments, `Subtotal … · ITBMS (7%) …` and the total; the card page with "Incluye…", the note and no amount, at 375px.
- [ ] **Step 5: A code.** With a discount code for gift cards in purchase (c)'s bag: the fixed card is reduced, the treatment card is not, and the line about codes shows.
- [ ] **Step 6: Whole suite and types.** `npx vitest run` all green; `npx tsc --noEmit` clean; `npx eslint .` shows no new warnings.
- [ ] **Step 7: The first real sale, with the owner, after deploy and only on his word:** one real treatment card bought on the live site; in Mindbody the card holds exactly the amount paid; then the card is voided and the charge refunded, as in the soft-launch purchase.

## Notes for whoever runs this

- **A choice made while planning:** a card that is exactly one promotion carries the promotion's title as its name everywhere (bag, receipt, staff notice, email subject); any other treatment card is "Gift Card de tratamientos", and "Tratamientos de spa" in the gift email's subject. The spec fixes the subject rule; using the same name in the bag and the notice keeps one name per card.
- **WhatsApp:** a treatment card is refused at checkout when it asks for WhatsApp delivery (Task 4) and the builder does not offer it (Task 10). Checkout is the only place an online card is born, so there is no second guard at delivery; a guard there would leave a paid card undelivered without a word.
- **Found while planning, corrected in Task 3:** the promotions page switches a promotion off by the UTC date, so it disappears at 7 pm in Panama on its last day. This affects booking a promotion too, not only gifting one.
- A value note on a card of the old one-card shop (order numbers `GC…`, no parent order) is not surfaced by Task 9: those cards have no row in the orders list.
- The four hidden "experience" catalogue items are untouched.
- The staff form at `/admin/giftcards/issue` is untouched.
- Clearing a value note by hand, if ever needed outside the admin button: `update gc_orders set mindbody_error = null where order_number = '<MO-…-G1>';` in the Supabase SQL editor, run by the owner.
