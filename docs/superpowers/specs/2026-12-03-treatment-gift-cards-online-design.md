# Treatment Gift Cards Online — Design

- **Date:** 2026-12-03
- **Status:** approved by the owner (2026-12-03); plan: `docs/superpowers/plans/2026-12-03-treatment-gift-cards-online.md`
- **Size:** project (full design)

## 1. Intent

At the front desk the spa sells a gift card where the buyer chooses treatments. The card is loaded with the price of those treatments plus 7% ITBMS, and the person who receives it is told which treatments they were given. In Mindbody it is plain money: the card called "Mimosa Gift Card", whose value staff type in at the sale.

The website's gift card shop only sells cards of a fixed dollar amount. The owner wants the treatment card sold there too, by the customer, without staff: "the person receiving it thinks they are getting the treatments while they are just getting that amount gifted."

## 2. Goals, non-goals, anti-goals

**Goals**
- In the gift card shop, a second way to give: "Regala tratamientos". The buyer picks treatments and add-ons with quantities, or a current promotion, and sees subtotal, ITBMS and total as they go.
- The card is worth exactly what the buyer pays: prices plus 7% ITBMS.
- The card then follows the same path as every other online card: recipient and delivery details, the bag, one payment, one receipt for the purchase, a gift email, a card page.
- The card registers itself in Mindbody at that amount. The front desk does nothing by hand.
- The person receiving it sees the treatments and a plain note that the card is a value. They do not see a dollar figure.
- Each promotion on the promotions page offers "Regalar esta promoción", which opens the builder with it already chosen.

**Non-goals**
- A "Regalar" button on every treatment across the menu and booking screens (approach B below).
- Booking the gifted treatments straight from the card. The card page keeps its general booking link.
- Showing the recipient a balance.
- Changes to the staff form at `/admin/giftcards/issue`, or registering staff-made cards in Mindbody.
- More than one promotion on one card.
- Discount codes on these cards (see 5.7).
- Delivery of these cards by WhatsApp (see 5.8).
- An invoice at purchase. As with every gift card, the money is customer funds and is invoiced when used. Nothing to build: invoices are issued for service lines only (`src/lib/efactura/emit.ts`).

**Anti-goals**
- A card whose value in Mindbody differs from what was paid.
- A price taken from the browser. Only the server's prices count.
- A dollar figure in the gift itself (the gift email and the card page).
- A paid card that waits for someone at the desk before it can be used.
- A percentage in customer wording about a discount or a bonus; those are always in dollars. The tax line stays "ITBMS (7%)", as the shop prints it today.

## 3. What exists today

- **Staff form.** `GiftCardForm` ("Por tratamientos") picks treatments from `treatment_settings` (the same source as the public menu), in groups body / facial / add-on, with quantities, and optionally one active promotion at its promotion price. Subtotal + 7% = the card amount. It stores `gift_treatment_names` (a list where quantity is repetition, shown through `formatTreatmentNames`), `base_amount_cents`, `tax_cents`, `promotion_id`, `promotion_name`, and by default `print_amount = false`, `print_treatments = true`. The site does not register these cards in Mindbody; staff sell them there by hand.
- **Online shop.** `GiftShopClient` has three steps: pick a card, recipient and delivery details, bag. A bag gift card points at a catalogue item (`gc_catalog_items`); `POST /api/checkout` prices it from the catalogue with `buildGiftCardLine`, never from the browser. Paid lines become `gc_orders` rows (`giftCardChildRow`), issued one after another by `fulfillOrder`: card row, Mindbody sale (`purchaseGiftCard`), gift email, then one receipt for the purchase.
- **Catalogue kinds.** `monetary` and `experience`. Experiences are fixed packages with a price plus ITBMS and tax code `01`; four exist, all hidden. Fulfilment builds an experience card's treatment list from the item name.
- **Mindbody.** Each catalogue item sells one Mindbody gift card product, which owns the value. `shopValuesFromProduct` refuses products without a fixed value.
- **Recipient views.** The gift email shows the amount in large type. The card page (`/gift/[token]`) shows "Incluye: …" when the card has treatments and always shows the amount; it ignores `print_amount`.
- **Promotions.** Table `promotions`: titles, `services` (names, quantity as repetition), `price` (before ITBMS; the staff form adds the tax on top), `valid_from`, `valid_until`, `is_active`.
- **Value check.** After a Mindbody sale, `fulfillOrder` already compares the value Mindbody answered with the card's amount and writes "Valor distinto…" to `gc_orders.mindbody_error`. Nothing shows that note among the orders that need attention.
- **A card with no catalogue item** is marked "skipped" for Mindbody today (`registerInMindbody`).
- **Other discounts.** The site-wide online discount applies to service lines only, and gift cards used as payment pay for services only. Discount codes are the only discount that can reach a gift card line.
- **Staff-made cards have no card page** (the staff route writes no `view_token`).
- **Tax arithmetic.** Checkout derives the tax inside a line from its total (`src/lib/orders/totals.ts`); for a line with no discount that equals 7% of the subtotal rounded once, so it agrees with the staff form's method.

## 4. Constraints

- **Mindbody sets this card's value from the amount paid. Proven with a real sale on 2026-12-03** (see 7.1): product 10121 "Mimosa Gift Card" (`CardValue 0`), paid $1.07 under "Visa/MC Web", came back worth $1.07. The request has no field for a value; the amount paid is the value. This is the opposite of the cards with a fixed value, where Mindbody "always issues the card at ITS value" whatever is paid (`mindbodyProducts.ts`); that note stays true for them.
- The production database is shared with the local test server. Migrations are run by hand by the owner, so code must not write a new column before its migration exists. The live database can differ from the migration files: before the migration is written, the current columns of `order_items`, `gc_orders` and `gc_shop_settings` are confirmed with a read-only query the owner runs.
- The site is bilingual (next-intl). Treatment names exist in one language, as stored.
- The bag must be on (`FEATURES.bag`); this is a bag-only flow.
- Wording in dollars. Prices on the site are shown without ITBMS, with ITBMS as its own line.

## 5. Design

### 5.1 The builder (what the buyer sees)

In the shop's pick step, two choices: the dollar cards as today, and "Regala tratamientos".

```
 Regala un monto   |   Regala tratamientos
 ─────────────────────────────────────────
 ▸ Masajes y corporales
 ▾ Faciales
     Facial Hidratante · 60 min        $65     [ − 1 + ]
     Facial Anti-edad · 75 min         $90     [   +   ]
 ▸ Adicionales
 ▸ Promociones
 ─────────────────────────────────────────
 Tu regalo: 2× Masaje Relajante · Facial Hidratante
 Subtotal $215.00 · ITBMS (7%) $15.05 · Total $230.05
 La gift card se carga con este valor. Quien la recibe
 ve los tratamientos, no el monto.
                                         [ Continuar ]
```
(Prices in the sketch are invented.)

- Groups follow the public menu's order. They start closed; the running total stays in view on a phone (the shop's bottom bar).
- Treatments offered: the ones visible on the public menu that have a price. Add-ons (programs "Adicionales" and "Adicionales en Cabina", hidden from the public menu, sold on gift cards at the desk) are offered in their own group.
- Promotions offered: active today (`is_active`, `valid_from` ≤ today ≤ `valid_until`, price above 0), shown with their treatments and promotion price.
- After "Continuar" the steps are today's: who it is for, delivery, add to bag.
- The look follows the existing shop: same type, spacing, buttons and step header.

### 5.2 Rules of a treatment card

- At least one treatment or one promotion. Add-ons only alongside one of those.
- Quantity 1 to 10 per treatment; at most 20 treatments on a card.
- At most one promotion per card, once. A second promotion is a second card.
- Subtotal = sum of treatment prices × quantity, plus the promotion's price. ITBMS = 7% of the subtotal, rounded once on the whole subtotal (as the staff form does). Total = subtotal + ITBMS.
- Names on the card: the promotion's services first, then the chosen treatments, quantity as repetition — the staff form's order.
- Valid 12 months, like other online cards.

### 5.3 Pricing on the server

One pure function prices a selection from the server's own rows: treatment ids with quantities and an optional promotion id in, names, subtotal, ITBMS, total, promotion id and name out. The builder screen uses the same function to show totals.

`POST /api/checkout` accepts a gift card that carries a selection in place of a catalogue item, plus the total the bag showed. It prices the selection again. It refuses the line when:
- a treatment is gone, hidden or has no price, or the promotion is no longer active: "Un tratamiento de tu regalo ya no está disponible. Vuelve a armarlo.";
- a rule in 5.2 is broken;
- its total differs from the one the bag showed: "Los precios cambiaron desde que armaste este regalo. Revísalo antes de pagar."

### 5.4 The purchase's records

- `order_items`: the line has no catalogue item; it carries the treatment names, the promotion id and name, tax code `01`, tax = the ITBMS, face value = the total.
- `gc_orders`: kind `treatments`, no catalogue item, the treatment names, promotion id and name, base and ITBMS amounts.
- `gift_cards`: `amount_cents` = total, `base_amount_cents`, `tax_cents`, `gift_treatment_names`, `promotion_id`, `promotion_name`, `print_amount = false`, `print_treatments = true`.
- One migration adds the missing columns (treatment names and promotion on `order_items` and `gc_orders`; the setting in 5.5). Nothing writes them until the setting is filled in, which cannot happen before the migration.

### 5.5 Mindbody

- A new shop setting names the Mindbody gift card used for these cards (today: 10121 "Mimosa Gift Card"), chosen in the shop's admin settings from Mindbody's list of cards without a fixed value. **While it is empty, "Regala tratamientos" and "Regalar esta promoción" are not shown.** That setting is the switch; there is no separate feature flag.
- Registration is the sale of that card paid with the full total, under the tender that matches how the buyer paid, with our serial as the card number — the same call as every online card.
- A treatment card gets its own branch in `registerInMindbody`: it has no catalogue item, and today that means "skipped".
- The existing value check runs for these cards too, with a note that names the right Mindbody card. What is added: an order carrying a "Valor distinto…" note shows among the orders that need attention. It never passes silently.
- `shopValuesFromProduct` keeps refusing cards without a fixed value for catalogue items.

### 5.6 What each person sees

- **Buyer, bag:** "Gift Card de tratamientos · Para Ana · por correo", the treatments in small type, the total.
- **Buyer, receipt and thank-you page:** the treatments, subtotal, ITBMS (7%), total, the card's code and link. Numbered with the other cards of the purchase, as today.
- **Recipient, gift email:** "Un regalo para Ana", then the treatments in place of the amount, then the note. Subject: "<buyer> te envió un regalo de Mimosa Spa: <name> 🎁", where the name is the promotion's title when the card is exactly one promotion, otherwise "Tratamientos de spa"; numbered "(1 de 2)" as today.
- **Recipient, card page:** "Incluye: 2× Masaje Relajante · Facial Hidratante", the code, the note, no amount. The page follows `print_amount`: it shows the figure only when the card says to. Every card with a page today was issued online with `print_amount = true`, so nothing changes for them.
- **Recipient, when paying:** the card page's booking link carries the card's code, and once paying for services online is on, checkout applies the card and shows "Saldo $230.05". That stays. The amount is kept out of the gift, not out of the moment of paying, where the person needs it; at the desk they are told the balance too.
- **The note** (email and card page, Spanish and English):
  > Esta gift card equivale al valor de estos tratamientos el día de la compra. Si un precio cambia o la promoción termina, la diferencia se paga en el spa.
- **Staff notice:** "Gift Card de tratamientos (vale $230.05) → Ana (MO000012)" and the treatments.
- **Admin:** the order and the card show the treatments and the promotion, as staff-made cards already do.

### 5.7 Discount codes

No discount code applies to a treatment card, whatever the code's scope, and the bag says so. Mindbody sets this card's value from what is paid, so a discounted payment would issue a card worth less than the treatments. The rule sits beside `isBonusGiftCard` and is treated the same way.

### 5.8 Delivery

By email, or to the buyer ("te la entregamos a ti"). Not by WhatsApp: the approved template `giftcard_entrega` prints the amount. A template without it can lift this later.

### 5.9 From the promotions page

Each promotion shows "Regalar esta promoción" beside its booking button when the builder is on. It opens the shop's builder with that promotion chosen.

## 6. Approaches

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Builder inside the gift card shop** | One new screen in a flow that already ends in the bag; reuses the recipient step, bag, payment, emails. | **Picked by the owner, 2026-12-03.** |
| B. "Regalar" on every treatment and promotion across the site | Nicer discovery, but touches the menu, the promotions page and the booking screens, puts "Regalar" beside "Reservar", and needs a gift-in-progress that survives moving between pages. About twice the work. | Not now. One piece kept: the link in 5.9. |
| Fixed packages only (the hidden experience items) | Almost no work. | Dropped: the buyer would not choose the treatments. |

For Mindbody: sell the open-value card at the amount paid (picked; it is what the desk does, and the real sale in 7.1 proved it), have the front desk register each online card by hand (dropped: a paid card would wait on a person), or one fixed-value Mindbody card per possible total (dropped: not possible for free combinations).

## 7. Verification

### 7.1 Before building: the proof (done, 2026-12-03)

With the owner's go-ahead, one real sale of the "Mimosa Gift Card" through the site's Mindbody connection (`purchaseGiftCard`, `test: false`): $1.07, test client 100028023, tender "Visa/MC Web" (id 22), location 1, our own card number `MOPRUEBA1`.

- Mindbody's answer: sale 136305, `Value 1.07`, `AmountPaid 1.07`, card number as supplied.
- Read back separately: the card's balance is 1.07; the sales feed shows the line "Mimosa Gift Card", unit price 1.07, no tax, paid 1.07 under "Visa/MC Web".

So the card holds exactly the amount paid, and our own serial is accepted as its number. The owner voids sale 136305 and card `MOPRUEBA1` in Mindbody.

### 7.2 During and after the build

- Unit tests: the pricing function (rounding, quantities, promotion, every refusal), the bag line, the `gc_orders` row, the discount-code rule, the email and its subject, the card page's amount rule.
- The order pipeline's test world: a paid treatment card is issued, registered with the open-value card at the full total, emailed once; a value mismatch is flagged.
- On the test server (test mode): build a card with two treatments, one with a promotion, and one bought alongside a fixed card; check the bag, the receipt, the gift email, the card page and the admin at desktop and at 375px. The owner types the test card.
- **First real customer-path sale:** buy one treatment card for real, confirm in Mindbody that it holds the amount paid, then void and refund it, with the owner, like the soft-launch purchase.

## 8. Decisions

**The owner's (2026-12-03)**
- Sell these cards in the site's customer flow.
- Mindbody's "Mimosa Gift Card" is the card for this sale; its value is the total including ITBMS.
- One real sale to prove it (7.1).
- Promotions are included. To the customer the card ends up being a value, and the recipient is told so with a note.
- Approach A.

**Mine, each open to correction**
- The gift email and the card page show no dollar figure; the note explains the card is a value. *If wrong:* the amount is one line in two templates.
- The balance does appear when the card is used to pay, online or at the desk.
- The card page follows `print_amount`.
- The note's wording.
- Add-ons are offered, only alongside a treatment or promotion.
- One promotion per card; quantity limits of 10 and 20.
- No discount codes on these cards.
- No WhatsApp delivery for these cards for now.
- The Mindbody card is a setting, and the empty setting hides the feature.
- A changed price stops the payment with a message instead of charging the new total.
- This is built after the gift card launch, not before it.

## 9. Left to the builder

- The shape of the bag item and of the checkout payload for a selection.
- How the builder screen gets its treatments and promotions (a public read cached with the treatments tag, or server-rendered data).
- Column names and the migration file.
- Where the value-mismatch flag lives and how it joins the existing "need attention" count.
- The link parameter for "Regalar esta promoción".
- English strings, analytics events, and the layout details inside the existing shop's look.
