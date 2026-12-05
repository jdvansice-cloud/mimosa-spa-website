# Every gift card visible at both spas, and pick-up of a physical card at a spa

Date: 2026-12-05. Owner: Juan David. Status: design, awaiting approval. Nothing built.

## Why

Two requests from the owner on launch day of the online gift card shop:

1. "Both locals should be able to see the info of all gift cards emitted as they might need to give support to a customer who bought them online or on another local."
2. "We should include the option to pay for the card and choose a spa to pick it up at. Sometimes customers want to give a physical card with a cardholder from Mimosa. The spa would have to print the label for the card with the MO gift card type."

His answers during the design talk: the spa prepares the card first and then tells the customer it is ready; the physical card and holder are free; build pick-up as a real delivery choice tracked on the card (option 1 below).

## How it works today

- Gift card staff are admins with `profiles.gift_card_location_config_id` set (a row of `gift_card_serial_config`, one per branch). `getGiftCardAdminContext()` (`src/lib/giftcards/auth.ts`) returns it as `locationConfigId`; `null` means a full admin.
- "Emitidas" (`/admin/giftcards/issued`, API `src/app/api/admin/giftcards/issued/route.ts`) filters a branch desk to `gift_card_serial_config_id = its own`. The card page, the edit and the print page (`issued/[id]`, `issued/[id]/print`, API `issued/[id]/route.ts`) answer 403 for a card of another series.
- Online cards are issued by `src/lib/giftshop/fulfillment.ts` on the shop's own serial series (`gc_shop_settings.serial_config_id`, serials `MO…`), so no branch desk sees them in "Emitidas". Each has a `gc_orders` row (delivery flags, `scheduled_send_at`, `gift_card_id`) shown in "Tarjetas online" (`/admin/giftcards/orders`), which only the desk of the branch the shop records its sales at (San Francisco) and full admins may open (`src/lib/giftcards/onlineSalesAccess.ts`).
- The buyer picks one delivery method per card: `email`, `whatsapp` or `self` (`src/lib/giftshop/delivery.ts`, `order_items.gc_delivery_method`, UI in `src/components/giftshop/GiftShopClient.tsx`; WhatsApp is off in the shop today). The sale is posted to Mindbody at the shop's branch at payment, whatever the delivery.
- Labels are printed from `issued/[id]/print` through QZ Tray (`src/lib/qz/qzPrint.ts`, `src/components/admin/giftcards/labels`), 3"×2" transparent labels. Both desks have the printer.
- One staff notice per purchase goes to `gc_shop_settings.notify_email` with the buyer's receipt.

## Goals

- A branch desk finds and opens any gift card: its own, the other branch's, an online one.
- A buyer can pay online and choose to pick up a physical card, free, at Costa del Este or San Francisco.
- The chosen spa knows what it has to prepare, prints the MO label, tells the buyer when it is ready and records the hand-over.

## Non-goals

- No change to price, to the Mindbody sale or to where it is recorded.
- "Ventas online" and "Tarjetas online" stay as they are (San Francisco desk and full admins).
- No shipping, no courier, no scheduled date for a pick-up card.
- No WhatsApp notice (WhatsApp delivery is off in the shop).
- No ID check at hand-over.
- Not part of the 5 December release.

## Anti-goals

- A branch desk must not be able to edit, void or delete a card that is not its own (one narrow exception: the print options of a pick-up card assigned to it, below).
- A pick-up card must never be forgotten silently: what is pending is always on a list.
- The Costa del Este screens and sheet must not explain where the sale is recorded (owner, 5 December: it may cause discomfort to staff).
- The physical card must not become a second card: it is the same MO serial, already sold.

## Approaches considered for pick-up

1. **A real delivery choice, tracked on the card (chosen).** The card's own delivery record holds the spa and the state. "Por entregar" is a view both desks reach from the gift card app. One hand-run database change.
2. A separate pick-up table and screen. Same information in a second place that must be kept in step. No gain.
3. No tracking, only a note and an email to the desk. Fastest, but nothing shows what is pending and a card can be forgotten.

The owner picked 1.

## Part A: every card at both spas

Build this first; it stands alone and needs no database change.

- **List.** For a branch desk the list no longer filters by its own series. A new filter "Origen" (Todas, Costa del Este, San Francisco, Online) replaces the branch filter full admins have; a branch desk gets the same filter, defaulting to its own branch so the daily view does not change. Search covers every origin whatever the filter says when a search text is typed (my call: a desk looking for a customer's card should not have to guess the origin).
- **Column "Origen".** The name of the card's series: the branch name, or "Online" for the shop's series. Wording on screen is "Origen", never "registrada en".
- **Card page and print page.** A branch desk may open any card and print its label. The comment in `admin/giftcards/orders/page.tsx` that says the print page would answer "not found" goes with the restriction.
- **Balance.** Refreshing a card's Mindbody balance (`issued/[id]/sync`) stays open to both desks for any card, as it is in the code today: "how much is left" is the usual support question (my call).
- **What stays own-branch only.** Edit (PATCH), void, delete, "mark as sold": refused with 403 for a card of another series, as today. The buttons do not render for such a card; the page says "Tarjeta de otra sede: solo consulta".
- **Resend the email of an online card.** Allowed to both desks from the card page (my call, from the owner's "give support to a customer who bought them online"). It reuses the resend the "Tarjetas online" screen already has (`resend` in `BRANCH_ACTIONS.card`); the gate for that one action becomes "any gift card staff". On the card page the button is hidden while the card's email is scheduled for a later date and has not gone yet, so a desk cannot send a gift early by accident (my call); "Tarjetas online" keeps its own behaviour. Every other action of that screen keeps today's gate.
- **Serial collisions / privacy.** Nothing new is exposed outside the staff: both desks are the same company's staff and the owner asked for it.

## Part B: pick-up at a spa

### Buyer

- The delivery choice gets a third option beside email and "Yo se lo entrego": **"Recoger en el spa"**, with a required choice of spa (the active branches of `gift_card_serial_config` that are real branches, not the shop's series). Text under it: free physical card with its holder; the spa writes when it is ready.
- No delivery date for this option (`allowSchedule: false`). No recipient contact is required; the recipient's name and the message are kept, because they print on the label.
- Applies to every kind of online card (fixed amount, treatments, gifted promotion) and to each card of a bag separately. Privilege cards are out: `PrivilegeBuy` keeps its own fixed delivery, their terms are not approved and they are not on sale (my call).
- Receipt and thank-you page: "Lista para recoger en (sede): te avisaremos por correo". The receipt still carries the link to the digital card (my call: a fallback if the physical one is lost; the card page is what staff scan anyway).
- When the spa marks it ready: one email to the buyer, "Tu gift card está lista para recoger en (sede)", with the spa's address and hours and the order number. Spanish and English like the other shop emails.

### Spa

- **Notice at payment.** The staff notice that already goes with the receipt says "Para recoger en (sede)". In addition the chosen branch gets its own notice at a per-branch address (new optional field on the branch's config, edited where the branch config is edited; empty means only the shop's notice goes). My call: the desks need to hear about work without opening a screen.
- **"Por entregar".** A new entry in the gift card app menu for both desks, with a count of cards not yet handed over at that branch. A branch desk sees its own branch; full admins see both with a branch filter. Columns: pedido, tarjeta (serial, what it is), comprador (name, phone, email), para quién, pagada el, estado.
- **States:** `Por preparar` → `Lista` → `Entregada`.
  - "Imprimir etiqueta" opens the existing print page for that card.
  - **What prints (owner, 5 December: the preparing spa decides).** Before printing, the desk of the pick-up branch (and a full admin) can switch the card's four print options on or off: amount, message, recipient, treatments (`print_amount`, `print_message`, `print_recipient`, `print_treatments`). That is the only write a branch desk gets on a card that is not its own, only for a pick-up card assigned to its branch, and only until it is marked delivered. Nothing else on the card can be changed through it. Defaults stay as issued (everything on).
  - "Marcar lista" sets the ready time and who, and sends the ready email once. If the email fails the state still changes and the row shows "aviso no enviado" with "Reenviar aviso".
  - "Marcar entregada" asks for the name of who picked it up (free text, optional) and sets the time and who. The desk asks for the order number or the buyer's name; no ID.
  - "Deshacer" on Lista and Entregada for a wrong click (back one state). Undoing "Lista" clears `pickup_ready_at` and keeps `pickup_ready_notified_at`: the buyer was already told once, so marking it ready again sends nothing by itself; "Reenviar aviso" is there if the desk wants it sent. No correction email is sent to the buyer; the desk calls or writes if it matters (my calls).
- A card is listed only once its purchase is paid and the card is issued (cancelled, expired and unpaid purchases never appear).
- **Refunds.** A refund is recorded on the whole purchase (`orders.status = 'refunded'`, partial amounts included) and does not say which card. So every pick-up card of a purchase with any refund shows "Con reembolso: consultar a la gerencia", stays on the list until a full admin settles it, and a branch desk cannot mark it ready or delivered; a full admin can (my call: better a card held for a question than a refunded card handed over).
- Cards older than 3 days in "Por preparar" are highlighted (my call).

### Data (hand-run migration, written test-first against PGlite as in this project)

- `order_items.gc_delivery_method`: check widened to include `'pickup'`; new `gc_pickup_config_id uuid references gift_card_serial_config(id)`.
- `gc_orders`: `pickup_config_id uuid`, `pickup_ready_at`, `pickup_ready_by`, `pickup_ready_notified_at`, `pickup_delivered_at`, `pickup_delivered_by`, `pickup_delivered_to text`. The state is derived from the timestamps; there is no status column to fall out of step.
- `gift_card_serial_config`: `pickup_notify_email text null`.
- No new policy opens these to the public key; the admin APIs use the service key behind `getGiftCardAdminContext`, as the others do. A read-only check goes in `supabase/checks/`.
- Code must run before the migration is applied (a release that reaches production first must not break checkout): the pick-up option is offered only when a setting says so ("Recoger en el spa activo" in the shop settings, off by default), and reads of the new columns tolerate their absence until then.

### Code map (for the plan; names are today's)

- `src/lib/giftshop/delivery.ts`: `DeliveryMethod` gains `pickup`; `resolveDelivery` and `lineDelivery` handle it (no email, no WhatsApp, no schedule).
- `src/app/api/checkout/route.ts`, `src/app/api/giftcards/checkout/route.ts`, `src/lib/bag/*`, `src/lib/orders/giftCardItems.ts`, `src/lib/orders/pipeline.ts`: carry the method and the branch to `gc_orders`; reject a branch that is not an active real branch.
- `src/lib/giftshop/fulfillment.ts`, `src/lib/orders/orderReceipt.ts`, `src/lib/giftshop/thankYouCards.ts`, `src/lib/giftshop/recap.ts`: wording for pick-up; the branch notice.
- New: API and page for "Por entregar"; ready email template; menu entry in `src/components/admin/adminNav.ts`.
- Access: a small pure function beside `onlineSalesAccess.ts` saying which branch's pick-ups a context may see and act on, tested like it.

## Rules that already bind this work

- Tests are vitest, no DOM, written first. `npm test`, `npx tsc --noEmit`, `npx eslint .` before reporting.
- Never re-post or look up a Mindbody gift card sale with unknown outcome. Pick-up touches no Mindbody call.
- Nothing runs against the live database or Tilopay from this work.
- Release only on the owner's word; the migration is run by him in the Supabase SQL editor.

## After the build

- The two staff sheets get a "Por entregar" section and the both-desks card list; the Costa del Este sheet keeps saying nothing about where the sale is recorded.
- The staff manual page in the app (`/admin/giftcards/manual`) gets the same.

## Left to the builder

- Exact Spanish and English wording of the option, the receipt lines and the ready email (follow the tone of the existing shop emails).
- Whether "Por entregar" is its own page or a tab of "Emitidas".
- How the origin filter and the search interact in the query.
- The look of the highlighted and refunded rows.
