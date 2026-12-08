# Gift certificate and filled-in previews: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A gift of treatments becomes a "Certificado de Regalo" delivered as a picture, and the shop shows the gift card or certificate filling in while the buyer types.

**Architecture:** One pure layout file describes both pictures (field boxes as fractions of the image, text fitting). A React overlay draws it in the shop and on the recipient's page; a route under the card's link draws the same layout into a PNG with Next's `ImageResponse` for the email and for saving. An optional sender name ("De parte de") travels with the other per-card fields and is offered only once its columns exist.

**Tech Stack:** Next.js 16.3 App Router, React, Tailwind, Supabase (service client), vitest (no DOM), `next/og`.

**Spec:** `docs/superpowers/specs/2026-12-08-gift-certificate-and-previews-design.md`

## Global Constraints

- Branch `feat/gift-certificate` off `feat/wati-ai-receptionist`. No push, merge or deploy.
- Tests are vitest, `src/**/*.test.ts`, no DOM, written first and seen failing. Before reporting: `npm test`, `npx tsc --noEmit`, `npx eslint .`.
- `node_modules/`, `.next/` and `tsconfig.tsbuildinfo` are tracked and get dirtied: `git add` by path only; `git restore tsconfig.tsbuildinfo` after `tsc`. Never `npm ... --omit=dev`.
- Nothing runs against the live database, Tilopay or Mindbody. No Mindbody call is added or changed. Migrations are tested on PGlite only and run by the owner.
- Read `node_modules/next/dist/docs/` for `ImageResponse` and route handlers before writing that code.
- New name, exact: `Certificado de Regalo` (es), `Gift Certificate` (en). Old stored name `Gift Card de tratamientos` / `Treatments gift card` must still be recognised.
- A card's kind is decided by `item_kind` / `cardFace`, never by its name.
- Picture kinds: an online card whose `cardFace(...).treatments` is not null is a `certificate`; otherwise a `giftcard`.
- Certificate fields: Para, De, Tratamientos (max 2 lines), Mensaje (max 2 lines, italic), Código, Válido hasta. Gift card: only the amount on the image; no figure when `print_amount` is false.
- Unpaid code text, exact: `Se asigna al pagar`.
- Sender name: optional, trimmed, max 80 characters; empty means the buyer's name. Columns `order_items.gc_from_name`, `gc_orders.from_name` (nullable text). Code must work before the migration is run.
- A voided or unknown card gives no picture (404). The amount of a `treatments` card never appears on a picture, the page or the email.
- Customer-facing copy in Spanish and English, following the shop's tone; the picture's fixed lettering is Spanish only.

## Review Focus

- A very long sender list, treatment list or message: shrinks, then is cut with "…", never leaves its box (Task 2).
- The migration not run: the shop does not offer "De parte de", checkout and fulfilment insert exactly what they insert today (Task 3).
- An order sold before the rename (old stored name): email subject and page still treat it as a certificate (Task 1).
- A voided card's picture route answers 404, and a `treatments` card's picture never carries an amount (Tasks 2, 5).
- An experience card: certificate picture without amount, amount still shown on the page below (Tasks 2, 8).

---

### Task 1: The new name

**Files:**
- Modify: `src/lib/giftshop/treatmentCard.ts`, `src/lib/giftshop/treatmentCard.test.ts`
- Modify: `src/lib/email/templates/giftcard.ts` and its test
- Modify: `src/messages/es.json`, `src/messages/en.json` (gift shop keys that call a gift of treatments a "gift card"), `src/lib/testing/orderPipelineWorld.ts` only if a test needs the new name

**Interfaces:**
- Produces: `TREATMENT_CARD_NAME = { es: 'Certificado de Regalo', en: 'Gift Certificate' }`; `isTreatmentCardName(name: string | null | undefined): boolean` (true for the new and the old name, either language); `TREATMENT_CARD_NOTE` says "certificado" / "certificate" in place of "gift card".

- [ ] Tests: `isTreatmentCardName` accepts `'Certificado de Regalo'`, `'Gift Certificate'`, `'Gift Card de tratamientos'`, `'Treatments gift card'`; rejects `'Gift Card $100'`, `''`, `null`. `treatmentCardName` of a plain selection returns the new name per locale; a promotion-only card still returns the promotion's title. `recipientGiftEmail` with `itemName: 'Gift Card de tratamientos'` and with the new name, both locales, uses `TREATMENT_CARD_SUBJECT`.
- [ ] Run, see them fail; implement; `giftcard.ts` uses `isTreatmentCardName(d.itemName)` in place of the `===` comparison.
- [ ] Messages: in the gift shop namespaces, texts about a gift of treatments say "certificado de regalo" / "gift certificate"; texts about cards by amount keep "gift card". List every changed key in the report.
- [ ] Full suite green; commit.

### Task 2: The layout, pure

**Files:**
- Create: `src/lib/giftshop/giftPicture.ts`, `src/lib/giftshop/giftPicture.test.ts`

**Interfaces:**
- Produces:
  - `type PictureKind = 'certificate' | 'giftcard'`
  - `pictureKind(card: { gift_treatment_names?: string[] | null; print_amount?: boolean | null }): PictureKind` (via `cardFace`)
  - `interface PictureSource { recipientName: string; senderName: string; treatmentNames: string[] | null; amountCents: number; printAmount: boolean | null; message: string | null; code: string | null; validUntil: string | null }` (`code: null` means unpaid; `validUntil` is an ISO date or null)
  - `interface PictureField { key: 'para' | 'de' | 'tratamientos' | 'mensaje' | 'codigo' | 'valido' | 'monto'; x: number; y: number; w: number; h: number; maxSize: number; minSize: number; maxLines: 1 | 2; italic?: boolean; dim?: boolean; align: 'left' | 'center'; text: string }` — `x, y, w, h` are fractions (0..1) of the image; sizes are fractions of the image height.
  - `interface FittedField extends PictureField { size: number; lines: string[] }`
  - `PICTURE = { certificate: { src: '/gift/certificado.png', width: 1920, height: 1080 }, giftcard: { src: '/gift/gift-card.jpg', width: 1600, height: 1035 } }`
  - `pictureFields(kind: PictureKind, s: PictureSource): FittedField[]` — certificate: the six fields; giftcard: `monto` only, and no field at all when `printAmount === false`.
  - `fitText(text: string, box: { w: number; maxSize: number; minSize: number; maxLines: 1 | 2 }, aspect: number): { size: number; lines: string[] }` — width estimated at 0.46 × size per character (0.5 for italic is not needed; one factor), wraps on spaces, steps size down by 8% until it fits or reaches `minSize`, then cuts the last line with "…".
  - `pictureNote(s: PictureSource): { para: string; de: string; mensaje: string | null; codigo: string; valido: string | null }` — the gift card's note under the image.
- Rules: Tratamientos text is `formatTreatmentNames(names)`; Válido hasta is `validityMonthLabel(validUntil)` with its first letter capitalised; `codigo` is `code ?? 'Se asigna al pagar'` with `dim: true` when unpaid; `monto` is `$100` or `$84.53` (no cents when whole); a certificate never has a `monto` field.

- [ ] Tests: kind for treatments / experience (names + `print_amount: true`) / monetary; certificate has exactly the six keys in order and never `monto`; giftcard with `printAmount: false` returns `[]`; unpaid code text and `dim`; a 400-character sender name yields ≤ 1 line whose estimated width ≤ box width at `minSize` and ends with "…"; a 300-character message yields ≤ 2 lines; every field's `x + w ≤ 1` and `y + h ≤ 1`; no two certificate fields' boxes overlap; `$84.53` and `$100` formatting.
- [ ] Field positions start from the mock-up: certificate lines sit at `x 0.167..0.833`; Para `y≈0.29`, De `y≈0.365`, Tratamientos `y≈0.435` (2 lines), Mensaje `y≈0.54` (2 lines), Código `y≈0.655` left half, Válido hasta `y≈0.655` right half from `x≈0.52`; each text starts after its label (Para/De `x≈0.25`, Tratamientos `x≈0.30`, Mensaje `x≈0.26`, Código `x≈0.25`, Válido hasta `x≈0.64`). Gift card amount centred at `y≈0.80`. Task 10 tunes them by eye; the tests above must keep passing.
- [ ] Implement, green, commit.

### Task 3: The sender name, from the shop to the order

**Files:**
- Create: `supabase/migrations/20261208_gc_from_name.sql`, `supabase/checks/gc_from_name.sql`, a PGlite test beside the other migration tests (follow `20261206_gc_pickup` and its test)
- Create: `src/lib/giftshop/senderName.ts`, `src/lib/giftshop/senderName.test.ts`
- Modify: `src/lib/orders/giftCardItems.ts` (+test), `src/app/api/checkout/route.ts`, `src/lib/orders/pipeline.ts`, `src/app/api/giftcards/checkout/route.ts`, `src/lib/bag/store.ts`, `src/lib/giftshop/data.ts`, `src/app/api/giftcards/catalog/route.ts` (+ their tests where they exist)

**Interfaces:**
- Produces:
  - `cleanSenderName(raw: unknown): string | null` — trimmed, inner whitespace collapsed, cut to 80; null when empty or not a string.
  - `shownSender(o: { from_name?: string | null; buyer_name?: string | null; buyer_email?: string | null }): string` — `from_name`, else `buyer_name`, else `buyer_email`, else `''`.
  - `senderNameAvailable(client): Promise<boolean>` — reads `gc_orders` `select('from_name').limit(0)`; false on `isMissingColumn` or any error; never throws.
  - `BagGiftCardInput.fromName?: string`; `GiftCardLine.fromName: string | null`; `giftCardItemExtras({ gcFromName })` sets `gc_from_name` only when non-empty; `giftCardChildRow` item accepts `gc_from_name?: string | null` and sets `from_name` only when non-empty.
  - Shop settings gain `senderNameEnabled: boolean`; the catalogue answer carries it for `page === 'giftcards'`.
- Rule: when `senderNameAvailable` is false, both checkouts drop any `fromName` sent (the insert is what it is today).

- [ ] Migration: `ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS gc_from_name TEXT; ALTER TABLE public.gc_orders ADD COLUMN IF NOT EXISTS from_name TEXT;` plus length checks (`char_length <= 80`) added only if absent. No policy change. The check file lists, read-only, whether each column exists. PGlite test: runs twice without error; a row with an 81-character name is refused.
- [ ] Tests for `cleanSenderName`, `shownSender`, `senderNameAvailable` (missing column → false; read error → false; ok → true), `giftCardItemExtras` (omits when empty), `giftCardChildRow` (omits when empty), the bag line builders (name cleaned, 200 characters cut to 80), and each checkout route's existing test file: with the flag false a sent `fromName` is not inserted.
- [ ] Implement; `pipeline.ts` passes `gc_from_name` from the order item to `giftCardChildRow` (the item read there must tolerate the missing column the way the pick-up column is tolerated in that file).
- [ ] Green; commit.

### Task 4: The sender name, where the recipient reads

**Files:**
- Modify: `src/lib/giftshop/fulfillment.ts` (+ tests)

**Interfaces:**
- Consumes: `shownSender`.
- Rule: the recipient's gift email (`buyerName` passed to `recipientGiftEmail`) and the WhatsApp text's sender parameter use `shownSender(order)`. The buyer's receipt, the staff notices and `gift_cards.buyer_name` keep the buyer. The order read in fulfilment must tolerate the missing `from_name` column.

- [ ] Tests in the fulfilment test files: an order with `from_name: 'Carmen y Carla'` → the gift email's subject/body and the WhatsApp parameter carry it, the receipt and the card's `buyer_name` carry the buyer; without it, everything is as today.
- [ ] Implement, green, commit.

### Task 5: The PNG

**Files:**
- Create: `public/gift/certificado.png` (copy of `docs/certificado-regalo/certificado-de-regalo-tratamientos-gris.png`), `public/gift/gift-card.jpg` (the owner's image, supplied by the controller at `docs/certificado-regalo/gift-card-base.jpg`)
- Create: `src/assets/fonts/` with Cormorant Garamond 500 normal, 500 italic and Lato 700, as `.woff` or `.ttf` (from `@fontsource/cormorant-garamond` and `@fontsource/lato`, latin subset; installed as devDependencies only to copy the files, licence files copied beside them)
- Create: `src/lib/giftshop/giftPictureCard.ts` (+test), `src/app/gift/[token]/imagen/route.tsx`
- Modify: `next.config.*` (`outputFileTracingIncludes` for the route: the two backgrounds and the fonts)

**Interfaces:**
- Produces:
  - `pictureSourceForCard(card: { recipient_name; buyer_name; amount_cents; gift_treatment_names; print_amount; message; serial; mindbody_barcode_id; expires_at }, order: { from_name?: string | null } | null): PictureSource` — `code` is `mindbody_barcode_id || serial`; `senderName` is `order.from_name || card.buyer_name`.
  - `loadGiftPictureCard(client, token): Promise<{ kind: PictureKind; source: PictureSource } | null>` — null for an unknown or voided card; reads `gift_cards` by `view_token`, then `gc_orders.from_name` by `gift_card_id` (missing column tolerated).
  - Route `GET /gift/[token]/imagen` → PNG at the picture's own size, `Cache-Control: private, max-age=300`, `Content-Disposition: inline; filename="mimosa-<certificado|gift-card>.png"`; `?descargar=1` makes it `attachment`. 404 when the loader returns null.
- The route draws the background as an `<img>` data URL read with `fs` from `process.cwd()/public/gift/…`, then each `FittedField` as absolutely positioned text (flex containers only, as satori requires).

- [ ] Tests (pure parts): `pictureSourceForCard` picks the barcode over the serial and the order's sender over the buyer; `loadGiftPictureCard` with the fake Supabase: unknown token → null, voided → null, missing `from_name` column → still answers with the buyer's name.
- [ ] Implement; `npm run build` must pass (the route compiles and traces its files).
- [ ] Commit.

### Task 6: The overlay component

**Files:**
- Create: `src/components/giftshop/GiftPicture.tsx`

**Interfaces:**
- Consumes: `PICTURE`, `pictureFields`, `pictureNote`.
- Produces: `<GiftPicture kind source locale? />` — a `div` with the image's aspect ratio, the background via `next/image` (or `<img>`), and each `FittedField` absolutely positioned with sizes in container-query units (`cqh`) so the text scales with the picture; `aria-label` summarising the content; for `giftcard` the note (`pictureNote`) under the image. No state, no effects.

- [ ] Implement (no DOM tests in this project); `tsc` and `eslint` clean; commit.

### Task 7: The shop preview and the "De parte de" field

**Files:**
- Modify: `src/components/giftshop/GiftShopClient.tsx`, `src/lib/bag/store.ts` (type only if not done), `src/messages/es.json`, `src/messages/en.json`
- Create: `src/lib/giftshop/previewSource.ts` (+test)

**Interfaces:**
- Produces: `previewSource(args: { recipientName: string; fromName: string; message: string; treatmentNames: string[] | null; amountCents: number; validityMonths: unknown; now: Date; locale: 'es' | 'en' }): PictureSource` — `code: null`; `validUntil` from `expiryDate(now, validityMonths)`; empty `recipientName` shows a placeholder (`Nombre de quien recibe` / `Recipient's name`), empty `fromName` shows `Tu nombre` / `Your name`.
- New message keys: `labelFromName` (`De parte de` / `From`), `hintFromName` (`Si lo dejas vacío, aparece tu nombre.` / `Leave it empty to use your name.`), `previewTitle` (`Así se verá` / `How it will look`).

- [ ] Tests for `previewSource` (placeholders, validity a year ahead by default, treatments passed through).
- [ ] On the details step, above the form: `<GiftPicture>` — `certificate` when `custom` (treatment names from `custom.price.names`) or when the item is an experience (its `treatment_names`, else its name); `giftcard` otherwise (amount = the card's face value).
- [ ] The "De parte de" field appears only when `catalog.senderNameEnabled`; its value is sent as `fromName` in both `addGiftCardToBag` calls and in the standalone checkout body, and is cleared with the other per-card fields after adding to the bag.
- [ ] `tsc`, `eslint`, suite green; commit.

### Task 8: The recipient's page

**Files:**
- Modify: `src/app/gift/[token]/page.tsx`

**Interfaces:**
- Consumes: `loadGiftPictureCard` or `pictureSourceForCard`, `GiftPicture`, `shownSender`.
- Rules: the picture replaces the recipient / treatments-or-amount / message / "— buyer" block; under it, for an experience card (`face.treatments && face.showAmount`), the amount line stays; the treatments note stays; barcode block, validity, booking button, steps and conditions unchanged; a link `Guardar imagen · Save image` to `imagen?descargar=1`; voided page unchanged and without picture; the page's wording says "certificado de regalo · gift certificate" for a certificate and keeps "gift card" otherwise; page `<title>` follows the kind.

- [ ] Implement; `tsc`, `eslint` clean; commit.

### Task 9: The picture in the email

**Files:**
- Modify: `src/lib/email/templates/giftcard.ts` (+test), `src/lib/giftshop/fulfillment.ts` (pass the picture address)

**Interfaces:**
- `GiftEmailData.pictureUrl?: string | null` and `pictureAlt?: string`; when set, the email opens with `<a href="{giftUrl}"><img src="{pictureUrl}" alt="{pictureAlt}" width="488" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:8px" /></a>` before today's content, which stays whole.
- Fulfilment passes `pictureUrl = giftUrl + '/imagen'` (absolute, as `giftUrl` already is) and an alt of `Certificado de regalo para {recipient}` / `Gift card para {recipient}` (English: `Gift certificate for …` / `Gift card for …`).

- [ ] Tests: with `pictureUrl` the HTML holds the `<img>` with the escaped alt and the link; without it the HTML is byte-for-byte what it is today (snapshot of today's output taken first).
- [ ] Implement, green, commit.

### Task 10: Look at it, tune it, check everything

- [ ] Controller: serve the branch on port 3200 (see the project's worktree notes), open the shop's details step for a card by amount, a built certificate and a gifted promotion at 375 px and 1280 px, and the picture route for seeded test rows where possible; compare with the approved mock-up; adjust field positions in `giftPicture.ts` only.
- [ ] `npm test`, `npx tsc --noEmit`, `npx eslint .`, `npm run build`; restore the tracked build files.
- [ ] Report: what was seen, what could not be exercised without the live database (the picture route with a real card, the email in a mail app), and the owner's steps: run `supabase/checks/gc_from_name.sql`, then `supabase/migrations/20261208_gc_from_name.sql`, then the check again.
