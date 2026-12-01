# Promotion Quantities — Design

- **Date:** 2026-12-01
- **Status:** approved by the owner in brainstorming (2026-12-01), pending implementation plan
- **Size:** small change (short design)

## 1. Intent

Staff need to publish promotions that include the same treatment more than once (two massages for a couple, for example). Today the promotion form only switches a treatment on or off, so a promotion for two can't be described. The website can only book one person, so these promotions are shown and sold, but not booked online, until couples booking exists.

## 2. Goals, non-goals, anti-goals

**Goals**
- In `/admin/promociones`, each selected treatment has a quantity (1 or more).
- The Mindbody import is unchanged: it brings one of each; staff add the extras by hand.
- The promotions page and the home cards show the quantities ("2× Mimosa Relax 60 min").
- A promotion with any quantity above one can't be booked through the website or by Camila; the customer is sent to WhatsApp and reception books it.

**Non-goals**
- Booking these promotions online. That arrives with the couples workflow, as an addition to `docs/superpowers/plans/2026-10-05-couples-booking.md` (whose approved design hides promotions in couples mode today).
- Any change to how Mindbody promo codes are imported or matched.
- A database migration.

**Anti-goals**
- A customer booking one massage online and being quoted the price of a promotion for two.
- Camila chaining two massages back to back for one person because a promotion lists the treatment twice.

## 3. Approaches

| Approach | Trade-off | Verdict |
|---|---|---|
| **Quantity is repetition**: the treatment's id and name appear N times in `promotions.mindbody_service_ids` and `promotions.services` | No migration. Same convention gift cards already use (`src/lib/giftcards/treatments.ts`), so a promotion sold as a gift card carries its quantities with no extra work. Every reader that assumes "one of each" must be guarded. | **Chosen** |
| Separate quantity column (JSON map or parallel array) | Readers that ignore it stay "one of each", which is exactly the wrong-price case; needs a hand-run migration and gift-card changes. | Rejected |
| Free-text line on the promotion ("para dos") | Nothing to compute prices or block booking from. | Rejected |

## 4. Decisions

| Topic | Decision | Whose |
|---|---|---|
| Storage | Repetition in both arrays, kept grouped (all copies of a treatment adjacent, in first-added order). | Builder call, approved |
| "Has quantities" rule | A promotion has quantities when any id repeats in `mindbody_service_ids` (ids only: two different treatments may share a name). One helper owns this rule and the "bookable online" answer; it is the single place to lift the block later. It is **not** tied to `FEATURES.parejas`. | Builder call, approved |
| Admin form | Each selected treatment shows `−  n  +`. `−` at 1 removes it. Clicking a treatment in the list adds it at 1 (or removes it, as today). Original price = Σ price × quantity. A note appears when any quantity is above one: the promotion will be WhatsApp-only. | Approved |
| Duration | Each distinct treatment counts once (two people are treated at the same time): 2× 60 min shows 60 min. For promotions without repeats this equals today's sum. | Builder call, approved |
| Public cards | Lines read "2× Name"; the booking button becomes "Reservar por WhatsApp" with the promotion's name prefilled. | Builder call, approved |
| Booking widget | These promotions are not listed as tiles. `/api/promotions/[id]/with-services` refuses them (409), so `/reservar?promotionId=` can't load one. | Approved |
| Camila | She sees the quantities and can describe and quote the promotion, but hands the booking to reception. The `book` tool refuses a promotion with repeated treatments as a server-side backstop. | Builder call, approved |
| Gift cards | No behaviour change; the promotion's repeated names flow onto the card. The promotion row in the gift-card form shows the collapsed "2× Name" text. | Builder call |

## 5. Left to the builder

- Helper names and file layout (a small `src/lib/promotions/` module with tests is expected).
- Exact Spanish/English copy for the WhatsApp button, the prefilled message and the admin note.
- How Camila's prompt and knowledge block phrase the hand-off rule.
