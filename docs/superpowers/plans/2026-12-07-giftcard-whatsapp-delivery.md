# Gift cards delivered by WhatsApp (part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every kind of gift card, treatment cards included, can be delivered by WhatsApp with one message that states no amount, ready to switch on once Meta approves the template.

**Architecture:** The delivery is already built behind `gc_shop_settings.whatsapp_delivery_enabled` (off). This plan removes the four places that keep a treatment card out of it, and moves what the message carries into one small pure module (`whatsappMessage.ts`) that `deliverOrder` calls. Nothing is sent while the switch is off.

**Tech Stack:** Next.js 16 App Router, TypeScript, vitest (`npm test`), Supabase, WATI v1 `sendTemplateMessage`.

**Spec:** `docs/superpowers/specs/2026-12-07-giftcard-whatsapp-delivery-design.md` (code changes 1, 2, 4 and 5; change 3, the failed-delivery path, is a later plan that waits for two real test sends).

## Global Constraints

- Template parameters are exactly `nombre`, `remitente`, `tarjeta`, in that order; no amount, no buyer's note.
- Template name lives in one constant, `GIFT_WHATSAPP_TEMPLATE = 'giftcard_entrega'`.
- A name in the message: one line, single spaces, at most 60 characters, a web address not left as a link. Empty sender reads `Alguien especial`.
- The refusal while the switch is off stays word for word: `La entrega por WhatsApp no está disponible todavía.`
- No real WhatsApp message, no write to the production database, no change of the admin switch.
- Commit by path only (`node_modules` and `.next` are tracked and dirty). Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

- A bag saved in the browser before this release that holds a treatment card (no WhatsApp, no phone): it must check out exactly as before.
- An old bag line with no delivery method and only a phone resolves to WhatsApp: with the switch off a treatment card is refused with the "not available yet" answer, not charged.
- A recipient number from another country (for example `13055551234`): sent as written, no `507` put in front.
- A name whose 60th character is an emoji or an accented letter: the cut never leaves half a character.
- WATI answers `result: false` (template not approved, wrong name): the order keeps the error, `whatsapp_sent_at` stays empty, and the gift email / receipt of that order are not affected.

---

### Task 1: A treatment card may ask for WhatsApp

**Files:**
- Modify: `src/lib/giftshop/deliveryChoice.ts` (`deliveryOptions`), `src/lib/giftshop/deliveryChoice.test.ts`
- Modify: `src/components/giftshop/GiftShopClient.tsx:192` and `:270-276`
- Modify: `src/lib/bag/checkoutPayload.ts:16-17`, `src/lib/bag/checkoutPayload.test.ts`
- Modify: `src/lib/orders/giftCardItems.ts` (`buildTreatmentCardLine`, constants), `src/lib/orders/giftCardItems.test.ts`
- Modify: `src/app/api/checkout/route.ts:246`, `src/app/api/checkout/route.test.ts`

**Interfaces:**
- Produces: `deliveryOptions(o: { whatsappAvailable: boolean; pickupOffered: boolean }): DeliveryMethod[]` (the `treatmentCard` field is gone).
- Produces: `export const WHATSAPP_NOT_AVAILABLE = 'La entrega por WhatsApp no está disponible todavía.'` in `giftCardItems.ts`, used by both builders. `TREATMENT_CARD_NO_WHATSAPP` is removed.
- Produces: `buildTreatmentCardLine(input, options, opts: { whatsappEnabled: boolean; todayIso: string; pickupBranches?: readonly string[] })`.

- [ ] **Step 1: Failing tests**

`deliveryChoice.test.ts`, replacing the "only when it is on and the card is not a treatment card" case:

```ts
it('offers WhatsApp whenever it is on, for every kind of card', () => {
  expect(deliveryOptions({ whatsappAvailable: true, pickupOffered: true })).toEqual(['email', 'whatsapp', 'self', 'pickup'])
  expect(deliveryOptions({ whatsappAvailable: true, pickupOffered: false })).toEqual(['email', 'whatsapp', 'self'])
})
```
(the other calls in the file drop `treatmentCard`).

`checkoutPayload.test.ts`:

```ts
it('a treatment card sent by WhatsApp carries its phone', () => {
  const [out] = bagGiftCardsToCheckout([{ key: 'k', name: 'Gift Card de tratamientos', amountCents: 23005,
    selection: { treatments: [{ id: 101, qty: 2 }] }, recipientName: 'Ana', recipientPhone: '50766123456', deliveryMethod: 'whatsapp' }])
  expect(out).toEqual({ selection: { treatments: [{ id: 101, qty: 2 }] }, expectedTotalCents: 23005,
    deliveryMethod: 'whatsapp', recipientName: 'Ana', recipientPhone: '50766123456' })
})
```

`giftCardItems.test.ts`, in the treatment card block (its `build` helper passes `whatsappEnabled: false` unless told), replacing the `TREATMENT_CARD_NO_WHATSAPP` assertion:

```ts
it('follows the WhatsApp switch like every other card', () => {
  const wa = { deliveryMethod: 'whatsapp' as const, recipientEmail: undefined, recipientPhone: '507 6612-3456' }
  expect(build(wa)).toEqual({ ok: false, error: WHATSAPP_NOT_AVAILABLE })
  const on = build(wa, { whatsappEnabled: true })
  expect(on).toMatchObject({ ok: true, line: { kind: 'treatments', deliveryMethod: 'whatsapp', deliveryWhatsapp: true, deliveryEmail: false, recipientPhone: '50766123456', recipientEmail: null } })
  // An old bag line: no method, only a phone.
  expect(build({ deliveryMethod: undefined, recipientEmail: undefined, recipientPhone: '50766123456' })).toEqual({ ok: false, error: WHATSAPP_NOT_AVAILABLE })
})
```

`route.test.ts`, in "POST /api/checkout and a treatment gift card":

```ts
it('takes a treatment card by WhatsApp only while WhatsApp delivery is on', async () => {
  const wa = { deliveryMethod: 'whatsapp', recipientEmail: undefined, recipientPhone: '50766123456' }
  const off = await payForTreatmentCard(wa)
  expect(off.status).toBe(400)
  expect(await off.json()).toEqual({ error: 'La entrega por WhatsApp no está disponible todavía.' })
  state.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
  const on = await payForTreatmentCard(wa)
  expect(on.status).toBe(200)
  expect(state.tables.order_items.at(-1)).toMatchObject({ gc_kind: 'treatments', gc_delivery_method: 'whatsapp', gc_recipient_phone: '50766123456' })
})
```
(adapt column names to the ones the file's other treatment tests assert on.)

- [ ] **Step 2:** Run `npx vitest run src/lib/giftshop/deliveryChoice.test.ts src/lib/bag/checkoutPayload.test.ts src/lib/orders/giftCardItems.test.ts src/app/api/checkout/route.test.ts`. Expected: the four new tests FAIL (WhatsApp missing from the list / no phone in the payload / unknown export or wrong error / 400 with the switch on).
- [ ] **Step 3:** Implement: drop `treatmentCard` from `deliveryOptions` and its caller; delete the fall-back to email in `continueWithTreatments` and its comment; `checkoutPayload.ts` sends the phone for any WhatsApp card; `buildTreatmentCardLine` loses its early refusal and passes `whatsappRefusal: opts.whatsappEnabled ? null : WHATSAPP_NOT_AVAILABLE`; the route passes `whatsappEnabled: gcSettings?.whatsapp_delivery_enabled === true`.
- [ ] **Step 4:** Run the same command. Expected: all pass. Then `npx tsc --noEmit` (no errors) and `git restore tsconfig.tsbuildinfo`.
- [ ] **Step 5:** Commit the eight files by path: `feat(giftshop): a treatment gift card can ask for WhatsApp delivery like any other card`.

### Task 2: The message: one template, three values, no amount

**Files:**
- Create: `src/lib/giftshop/whatsappMessage.ts`, `src/lib/giftshop/whatsappMessage.test.ts`
- Modify: `src/lib/giftshop/fulfillment.ts` (the WhatsApp block at the end of `deliverOrder`)
- Modify: `src/lib/testing/orderPipelineWorld.ts` (`world.whatsapps`, `watiModule`)
- Modify: `src/lib/orders/treatmentCardPurchase.test.ts:131-148`, `src/lib/giftshop/fulfillment.test.ts`

**Interfaces:**
- Produces: `export const GIFT_WHATSAPP_TEMPLATE = 'giftcard_entrega'`
- Produces: `export function whatsappName(written: unknown): string`
- Produces: `export function giftWhatsappParameters(o: { recipientName: unknown; buyerName: unknown; viewToken: string }): Array<{ name: string; value: string }> | null` (null = no recipient name, nothing to send)
- Produces (test world): `world.whatsapps: Array<{ phone: string; template: string; parameters: Array<{ name: string; value: string }> }>`, emptied by `resetWorld`; `world.calls` keeps its `whatsapp:<template> to <phone>` line. `world.watiRefuses: boolean` makes the stand-in answer `{ result: false, error: 'template not found' }`.

- [ ] **Step 1: Failing unit tests** in `whatsappMessage.test.ts`:

```ts
describe('whatsappName', () => {
  it('writes a name on one line with single spaces', () => {
    expect(whatsappName('  Ana\n María\t\t Luisa  ')).toBe('Ana María Luisa')
    expect(whatsappName(null)).toBe('')
    expect(whatsappName(42)).toBe('')
  })
  it('cuts at 60 characters without leaving half a character', () => {
    expect(whatsappName('a'.repeat(59) + '🎁🎁')).toBe('a'.repeat(59) + '🎁')
    expect(Array.from(whatsappName('ñ'.repeat(80)))).toHaveLength(60)
    expect(whatsappName('a'.repeat(59) + ' bc')).toBe('a'.repeat(59))
  })
  it('does not leave a web address as a link', () => {
    expect(whatsappName('https://premio.example.com/ya')).toBe('https premio. example. com/ya')
    expect(whatsappName('www.premio.com')).toBe('www. premio. com')
    expect(whatsappName('María J. Pérez')).toBe('María J. Pérez')
  })
})
describe('giftWhatsappParameters', () => {
  it('carries the recipient, the sender and the card, and no amount', () => {
    expect(giftWhatsappParameters({ recipientName: ' Ana ', buyerName: 'María\nJosé', viewToken: 'tok123' })).toEqual([
      { name: 'nombre', value: 'Ana' }, { name: 'remitente', value: 'María José' }, { name: 'tarjeta', value: 'tok123' },
    ])
  })
  it('names no one when the buyer left no name', () => {
    expect(giftWhatsappParameters({ recipientName: 'Ana', buyerName: '  ', viewToken: 't' })?.[1]).toEqual({ name: 'remitente', value: 'Alguien especial' })
  })
  it('has nothing to send without a recipient name', () => {
    expect(giftWhatsappParameters({ recipientName: ' \n ', buyerName: 'María', viewToken: 't' })).toBeNull()
  })
})
```

- [ ] **Step 2:** Run `npx vitest run src/lib/giftshop/whatsappMessage.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `whatsappMessage.ts`. `whatsappName`: not a string gives `''`; `://` becomes a space; a dot directly between two letters or digits gets a space after it; every run of whitespace becomes one space; trim; keep the first 60 code points (`Array.from`); trim the end.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5: Failing pipeline tests.** In `orderPipelineWorld.ts` add `whatsapps` and `watiRefuses` to the world and to `resetWorld`, and have `watiModule.sendTemplateMessage(phone, template, parameters)` record them (this is test support, written with the tests). Replace `treatmentCardPurchase.test.ts:131-148` with:

```ts
it('goes by WhatsApp like a dollar card, with the same message and no amount', async () => {
  const alarm = vi.spyOn(console, 'error').mockImplementation(() => {})
  const askForWhatsapp = () => {
    world.watiConfigured = true
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    Object.assign(cards()[0], { delivery_whatsapp: true, recipient_phone: '50766123456', whatsapp_sent_at: null })
  }
  const sent = async () => {
    await deliverOrder(cards()[0].id as string)
    return world.whatsapps
  }
  for (const seedPurchase of [() => seedTreatmentCardPurchase(), () => seedPaidCardPurchase(1)]) {
    resetWorld(); seedPurchase(); await run(); askForWhatsapp()
    const token = /* the view_token of the card issued for cards()[0] */
    expect(await sent()).toEqual([{ phone: '50766123456', template: 'giftcard_entrega', parameters: [
      { name: 'nombre', value: cards()[0].recipient_name }, { name: 'remitente', value: cards()[0].buyer_name }, { name: 'tarjeta', value: token },
    ] }])
    expect(cards()[0].whatsapp_sent_at).not.toBeNull()
  }
  expect(alarm).not.toHaveBeenCalledWith(expect.stringMatching(/^ALARM/))
})
```

and in `fulfillment.test.ts`, beside the WhatsApp case at line 817 (settings readable, WhatsApp on, WATI set up, `email_sent_at` and `receipt_sent_at` already set so only WhatsApp is left):

```ts
it('keeps the reason when WATI refuses the message, and sends it once', ...)   // world.watiRefuses → order { whatsapp_sent_at: null, whatsapp_error: 'template not found' }, emails() unchanged
it('does not send a card with no recipient name, and says why', ...)            // recipient_name '  ' → world.whatsapps empty, whatsapp_error 'no recipient name'
it('sends a number from another country as it was written', ...)                // recipient_phone '13055551234' → world.whatsapps[0].phone === '13055551234'
```

- [ ] **Step 6:** Run `npx vitest run src/lib/orders/treatmentCardPurchase.test.ts src/lib/giftshop/fulfillment.test.ts`. Expected: the treatment card case FAILS (nothing sent, or `1`/`monto` in the parameters), "no recipient name" FAILS (a message is sent).
- [ ] **Step 7:** In `deliverOrder` delete the treatment ALARM block and the `item_kind !== 'treatments'` condition; build the parameters with `giftWhatsappParameters({ recipientName: order.recipient_name, buyerName: order.buyer_name, viewToken: card.view_token })`; send `GIFT_WHATSAPP_TEMPLATE`; when the parameters are null store `whatsapp_error: 'no recipient name'` without calling WATI.
- [ ] **Step 8:** Run `npx vitest run src/lib/giftshop src/lib/orders src/app/api/cron`. Expected: PASS. `npx tsc --noEmit`, `git restore tsconfig.tsbuildinfo`.
- [ ] **Step 9:** Commit by path: `feat(giftshop): the WhatsApp gift message carries the recipient, the sender and the card's link, no amount, for every kind of card`.

### Task 3: The check before the switch, and the docs

**Files:**
- Create: `supabase/checks/gc_whatsapp_waiting.sql`
- Modify: `docs/WATI_PLANTILLAS.md` (new section for the two gift card templates), `docs/GIFT_SHOP_SETUP.md:56-62`, `src/app/admin/giftcards/shop/page.tsx:398` only if its label is now wrong

- [ ] **Step 1:** Write the check: read-only, one row per order with `delivery_whatsapp` true and `whatsapp_sent_at` null and a status of `fulfilled` or `paid`: order number, bought (Panama date), item name, recipient name, recipient phone, and `what_happens`: `sent within 5 minutes of turning the switch on` (fulfilled, no error, due now), `sent on <date>` (scheduled later), `not sent again: <error>` (has an error), `waits for the card to be issued` (paid). Header in the style of `supabase/checks/kpi_online_sales.sql`, saying an empty result is the expected one.
- [ ] **Step 2:** Prove it on PGlite in the scratchpad (not in the repo): a `gc_orders` table with those columns, one row per case plus one already sent and one email order; run the file; expected: exactly the four waiting rows with the four answers.
- [ ] **Step 3:** Docs. `WATI_PLANTILLAS.md`: both templates exactly as in the spec (name, category, language, body, button text, URL, sample values, which is preferred and why two). `GIFT_SHOP_SETUP.md` step 5 points there and names the check and the switch.
- [ ] **Step 4:** `npm test` (whole suite green), `npx tsc --noEmit`, `npm run lint` (0 errors, warnings not above 38), `git restore tsconfig.tsbuildinfo`.
- [ ] **Step 5:** Commit by path: `docs(giftshop): the two WhatsApp gift templates, and a read-only list of orders waiting for WhatsApp`.
