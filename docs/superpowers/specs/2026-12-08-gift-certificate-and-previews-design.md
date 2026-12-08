# Gift certificate for treatments, and a filled-in preview while buying

Date: 2026-12-08. Owner: Juan David. Status: design approved by the owner 8 December 2026 ("Yes to both": the "De parte de" field, and experiences as certificates). Nothing built.

## Why

The owner, 8 December 2026: "I need to change the treatments gift card design and lets call it gift certificate. Customers expect to get a gift certificate that's sent. Also gift cards and certificates should be shown and prefilled in the creation process so customers understand. Use the gift card image as part of the gift card creation and the new gray gift certificate image for the gift certificate."

He approved a rough mock-up of both filled-in pictures the same day ("Yes, write it up").

## How it works today

- A gift of treatments is called "Gift Card de tratamientos" / "Treatments gift card" (`TREATMENT_CARD_NAME` in `src/lib/giftshop/treatmentCard.ts`); a gifted promotion carries the promotion's own name (`treatmentCardName`). The name is stored on the order line and the order (`item_name`), so it shows in the shop, the bag, the receipt and the gift email, and staff read it from those stored rows.
- The recipient gets an email (`src/lib/email/templates/giftcard.ts`) with a button to a page, `/gift/[token]` (`src/app/gift/[token]/page.tsx`): a white card with the recipient's name, the treatments or the amount, the message, the buyer's name, a barcode and the validity. No picture of a card or a certificate anywhere.
- `cardFace` (`src/lib/giftshop/cardFace.ts`) already decides what a card shows: treatments when it has them, the amount unless `print_amount` is false.
- The shop (`src/components/giftshop/GiftShopClient.tsx`) has three steps: Elige, Personaliza, Paga. Personaliza asks for the recipient's name, the delivery and the message. It shows no preview. The buyer's own name is asked later (at the bag's checkout; on the Paga step only when the bag is off), so it is not known on Personaliza.
- "From" on the card is always the buyer's name (`buyer_name`). A group gift ("Carmen, Carla, Cloty…", as on the spa's old certificate) cannot be written.
- Validity: `expiryDate` and `validityMonthLabel` in `src/lib/giftshop/validity.ts` (a year unless the catalogue item says otherwise; shown as month and year).

## Goals

- A gift of treatments is a "Certificado de Regalo" / "Gift Certificate" everywhere the customer reads.
- The recipient receives the certificate as a picture: in the email, on their page, and as a file they can save or forward.
- While filling Personaliza the buyer sees the gift card or the certificate filling in as they type.
- Fixed-amount gift cards use the owner's gift card image; certificates use the grey certificate image (`docs/certificado-regalo/certificado-de-regalo-tratamientos-gris.png`).

## Non-goals

- No change to prices, to the Mindbody sale, to how a card is redeemed or to the label printed at the spa.
- Privilege cards: untouched (they are off in the shop).
- No picture sent by WhatsApp (WhatsApp delivery is off in the shop); the WhatsApp text keeps its link.
- Staff screens and staff sheets keep their wording for now; they are listed under "After the build".
- No English version of the certificate picture: its fixed lettering is Spanish, as approved. The page and the email around it stay in both languages.
- No new design choices for the buyer (no themes, no colours).

## Anti-goals

- The picture must never show something the card does not hold: every word on it comes from the stored card, never from the link.
- A long name, a long list of treatments or a long message must not spill out of its field or over the logo; it shrinks, then is cut with "…".
- A card that was voided must not produce a valid-looking certificate.
- The amount of a gift of treatments stays hidden, as today.
- The preview must not slow typing on a phone.

## Which picture a card gets

One rule, from `cardFace`: an online card that shows treatments is a **certificate**; any other online card is a **gift card**. So a card built by the buyer and a gifted promotion are certificates; a card by amount is a gift card.

An "experience" from the catalogue shows its treatments and also its amount (`fulfillment.ts` sets both). It is a certificate too; the certificate has no amount field, so its amount is shown on the page under the picture, not on the picture (my call, asked of the owner). Cards issued at a desk have no page and are not part of this.

## The two pictures

**Certificate (grey, 1920 × 1080).** Six fields on the image: Para (recipient), De (sender), Tratamientos (up to two lines), Mensaje (up to two lines, italic), Código, Válido hasta. Text in cream, the site's display font.

**Gift card (the owner's image, 1600 × 1035).** The image has no room for names, so only the amount goes on it, under "GIFT CARD". Para, De, Mensaje, Código and Válida hasta sit on a note under the card. When the buyer chose not to show the amount, the card carries no figure (my call).

Before payment the code reads "Se asigna al pagar" in a dimmer tone. Válido hasta shows the month and year the card would get if bought today (the item's validity when the catalogue gives one, else a year, as the server does).

## Approaches considered

1. **Text laid over the image in the browser, plus a real PNG made on the server (chosen).** The shop preview and the recipient's page draw the text live; the server makes the finished picture for the email and for saving. The same positions are used by both, from one shared file, with tests.
2. Browser only. The preview and the page look right, but an email cannot draw text over a picture, so the customer would still not receive a certificate.
3. Server PNG only. One layout, but the preview would reload a picture on every keystroke: slow and jumpy on a phone.

The owner did not object to 1 when it was put to him; it is the plan unless he says otherwise.

## What changes

### Name

- `TREATMENT_CARD_NAME` becomes "Certificado de Regalo" / "Gift Certificate". Orders already sold keep the old name in their rows; the gift email's subject compares the stored name against the Spanish constant only (`giftcard.ts`), so it must recognise the old and the new name, in both languages (today the English name never matches). A card's kind is the order's `item_kind`, never its name: new code decides by kind.
- Shop wording that says "gift card" about a gift of treatments (tab, builder, bag line, thank-you page, receipt, gift email, the page) says "certificado de regalo" / "gift certificate". Wording about cards by amount stays "gift card".
- The note about price changes (`TREATMENT_CARD_NOTE`) says "certificado" instead of "gift card".

### "De" (who it is from): proposed, needs the owner's yes

Personaliza gets an optional field "De parte de" (up to 80 characters). Empty means the buyer's name, as today. It is what the certificate and the gift card note show as De, and what the recipient reads everywhere: the email's subject and body, the page, and the WhatsApp text. Staff screens and the receipt keep showing the buyer. Reason: the preview needs something to show as De before the buyer's name is known, and group gifts are real (the spa's own old certificate lists fourteen names).

Cost: one new nullable text column on the order line and on the card's order (`order_items`, `gc_orders`; the page and the picture read it from the order, so the card's own table is not touched), in a hand-run migration, tolerated when absent like the pick-up columns were (a read that names a missing column fails, so each read and write needs its fallback). It travels with the other per-card fields: bag store, checkout validation (trimmed, 80 characters), order line, order row, card. If the owner says no: De shows the buyer's name once known and "Tu nombre" in the preview until then, and there is no migration.

### Shop: the preview

- Personaliza shows the picture above the form: the certificate for a gift of treatments, the gift card and its note for a card by amount. It updates as the buyer types the recipient, De and the message; the treatments or the amount come from step 1.
- On a phone the picture is the full width of the form; the fields stay readable (the certificate's text scales with the picture).
- The bag line and the Paga step keep their text recap; no second preview there.

### Recipient's page (`/gift/[token]`)

- The picture replaces the white card's top part: certificate, or gift card with its note. The real code and validity are on it.
- Under it, unchanged: the barcode and code for the spa to scan, the validity line, the booking button, the steps and the conditions. The treatments note stays.
- A "Guardar imagen · Save image" link downloads the PNG.
- Voided: the page says so as today and shows no picture. Redeemed: the picture stays, with today's "ya fue canjeada" line.

### The PNG

- New route under the card's link (for example `/gift/[token]/imagen`), answering the finished picture for that card, read from the stored card. Same secrecy as the page: whoever has the link has the card. Voided or unknown: not found.
- Made with Next's built-in image response. It needs the fonts as files in the repository, in a format it accepts (ttf, otf or woff, not woff2): Cormorant Garamond regular and italic, and Lato bold, all under the Open Font Licence, taken from the `@fontsource` packages (my call). The italic needs its own file.
- The owner's gift card image (sent in the conversation, 1600 × 1035) and the blank grey certificate go into the repository, re-encoded if large. The image response has a size limit for what is bundled with it (500 KB by Next's docs), so the backgrounds are read at run time and must be included in the deployed function's files.
- The email needs the picture's full address (the site's public address plus the route).
- Cached by the browser for a short time only, since a card can be voided.

### Gift email

- The picture goes at the top of the recipient's email, linked to the page; the button and the text stay under it. Mail apps that block pictures still show the text and the button, as today.
- The subject says "certificado de regalo" / "gift certificate" for a gift of treatments.
- The buyer's receipt keeps its text lines; only the name changes.

### One layout, two renderers

A small pure file holds, for each picture, each field's box (as fractions of the image), its largest and smallest text size, its line limit and its colour, plus the function that fits a text into a box (shrink by steps, then cut with "…"). The browser overlay and the PNG route both read it. Its tests are the guard against the two drifting apart.

## Data

- With the "De" field: `order_items.gc_from_name`, `gc_orders.from_name`, both nullable text; the shop offers the field only once the columns exist; a read-only check in `supabase/checks/`; code runs before the migration is applied.
- Without it: no database change.

## Rules that already bind this work

- Tests are vitest, no DOM, written first. `npm test`, `npx tsc --noEmit`, `npx eslint .` before reporting.
- Never re-post or look up a Mindbody gift card sale with unknown outcome. This work touches no Mindbody call.
- Nothing runs against the live database or Tilopay from this work.
- Work on a branch off `feat/wati-ai-receptionist` (`feat/gift-certificate`); release only on the owner's word; any migration is run by him.

## After the build

- Staff sheets and the in-app manual: say that a gift of treatments is now called a certificate and what the customer receives. Wording for the desks is the owner's.
- Staff screens ("gift cards de tratamientos" in the shop settings, Mindbody error texts): rename or leave, his call.

## Left to the builder

- Exact positions and sizes of each field on both pictures, checked by eye against the approved mock-up at phone and desktop widths.
- Exact Spanish and English wording of the renamed texts, following the shop's tone.
- The route's exact path and cache time.
- How the email shows the picture (width, alt text) across mail apps.

## My calls, for the owner to check

- The certificate rule (anything that shows treatments, gifted promotions included).
- A gift card with the amount hidden shows the card with no figure.
- The picture is Spanish only.
- The barcode stays on the page under the picture, not on the picture.
- A voided card gives no picture; a redeemed one keeps it.
- No picture by WhatsApp for now.

## Change after release (owner, 8 December 2026)

"If the optional from or message are not filled, they should not appear in the gift certificate." So the certificate's background (`public/gift/certificado-base.png`) no longer carries the rows: each row's label, rule and text are drawn from `giftPicture.ts`, and De and Mensaje are drawn only when filled; the rows that stay close up and sit centred. A certificate with no "De parte de" names nobody (it no longer falls back to the buyer). The gift card's note follows the same rule (the owner, later that day: "hide it on the gift card too"): no De row unless a sender was typed.
