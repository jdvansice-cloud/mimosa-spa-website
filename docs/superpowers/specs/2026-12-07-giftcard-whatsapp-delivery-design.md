# Gift cards delivered by WhatsApp: design

Owner request, 2026-12-07: "lets move forward with the wati integration so we can have whatsapp as a delivery method for the gift cards".

## Where it stands (2026-12-07, end of day)

What follows this section is the design as approved in the morning. This is what came of it:

- **One template, not two.** The owner created the clearer text under the name `giftcard_entrega_b`; Meta approved it as Utility, Spanish. The first one (`giftcard_entrega`, WATI's neutral text) was deleted in WATI. The code sends `giftcard_entrega_b`. Read back from WATI: values `nombre`, `remitente`, `tarjeta`; button `Ver Gift Card` to `https://www.mimosaretreat.com/gift/{{tarjeta}}`.
- **Two real test sends, on the owner's word.** To his WhatsApp: arrived, the button opens the card. To a landline: WATI accepted the send, answered that the number is not on WhatsApp, and later held the message as failed.
- **How a failure is learned (change 3):** from the send's own answer (a refusal, or "not a WhatsApp number"), and afterwards by asking WATI for the number's recent messages from the existing cron (every run in the first hour, then hourly, for two days). No webhook. Only an explicit failure from WATI counts; "not found" or no answer changes nothing.
- **Added on the way:** a number that cannot get a message (landline, 6000-0000, too few digits) is refused at checkout, before the charge. The admin list shows waiting, sent, delivered or not delivered. Staff's existing "Reenviar" tries the WhatsApp again. Two new columns on `gc_orders` (`supabase/migrations/20261207_gc_whatsapp_delivery.sql`).
- **Plans:** `docs/superpowers/plans/2026-12-07-giftcard-whatsapp-delivery.md` (changes 1, 2, 4, 5) and `docs/superpowers/plans/2026-12-07-giftcard-whatsapp-failed-delivery.md` (change 3).
- **Before the switch:** the code deployed, the migration run, the read-only check run, then the switch, then one real purchase. The steps are in `docs/WATI_PLANTILLAS.md`, Plantilla 3.

## What it is for

A buyer in the online shop can have the spa send the gift card to the recipient's WhatsApp, on the day they choose, instead of by email. Today the buyer can only forward it by hand with the "Enviar por WhatsApp" button in their receipt.

## What exists today

- The shop's delivery picker, both checkouts (shop and bag), the send on the chosen day (9:00 in Panama), one automatic attempt per order, and the error kept on the order: all built and tested, behind the admin switch "Entrega por WhatsApp" (`gc_shop_settings.whatsapp_delivery_enabled`, off).
- The message template `giftcard_entrega` does not exist in WATI (40 templates listed read-only on 2026-12-07, none for gift cards). Nothing can be sent until it is created there and approved by Meta.
- As built, a treatment gift card is refused WhatsApp delivery, because the planned message states a dollar amount. All four cards customers bought on 6 Dec 2026 were treatment cards.

## Decided by the owner

**One message with no amount, for every kind of card**, treatment cards included (dialog, 2026-12-07). The recipient sees the amount or the treatments when they open the card.

**Neutral wording** (2026-12-07): the owner brought a text WATI suggested so that Meta does not file the template as Marketing: no emoji, no invitation to book.

## Approaches considered

- **One message, no amount (chosen).** One template for Meta to approve; a small code change.
- **Amount in the message, fixed cards only.** No code change, but leaves out the cards that are selling.
- **Two messages** (amount for fixed cards, treatments named for treatment cards). Two approvals, more code, and long treatment lists fit badly in a WhatsApp variable.

## The message

Two templates are submitted on the same day, Spanish (es), category Utility, with the same three variables, so the code works with either. Meta decides the category, not WATI and not us. The first is used if Meta files it as Utility; otherwise the second; the one not used is deleted.

**`giftcard_entrega`** (preferred: it says plainly what was sent)

```
Hola {{nombre}},

{{remitente}} te ha enviado una Gift Card de Mimosa Spa Retreat.

Consulta los detalles de tu Gift Card a continuación.
```

Button "Visit website", dynamic, text `Ver Gift Card`, URL `https://www.mimosaretreat.com/gift/{{tarjeta}}`.

**`giftcard_entrega_b`** (WATI's text as given)

```
Hola {{nombre}},

{{remitente}} te ha enviado una notificación de entrega de un regalo de Mimosa Spa Retreat.

Consulta los detalles del regalo a continuación.
```

Button "Visit website", dynamic, text `Ver detalles`, same URL.

Sample values for the form: `nombre` Ana, `remitente` María, `tarjeta` abc123.

The buyer's personal note is not in the message (free text from a buyer does not belong in a template sent from the spa's number); the card page shows it.

## What changes in the code

1. **Every card can go by WhatsApp.** The treatment-card refusal goes away in the picker (`deliveryOptions` and the shop's fall-back to email), in what the bag sends to checkout (`bagGiftCardsToCheckout` left the phone out), in the treatment card builder of the bag (`buildTreatmentCardLine`, which then follows the same "WhatsApp is on" rule as the other cards) and in the send (`deliverOrder`).
2. **The send matches the template:** parameters `nombre`, `remitente`, `tarjeta`; no amount. The template's name is one constant, so the choice between the two is one line once Meta answers. Names are made safe for a WhatsApp variable: one line, no runs of spaces, at most 60 characters, and a web address typed as a name is written so WhatsApp does not turn it into a link (the message comes from the spa's number). An empty sender reads "Alguien especial"; a card with no recipient name is not sent and the order keeps the reason.
3. **A delivery that fails is not silent.** WATI accepting a message is not the message arriving (number not on WhatsApp, Meta's limits). When WATI reports the failure, the order shows it in the admin list and the buyer gets an email saying the WhatsApp did not arrive, with the card link and the "Enviar por WhatsApp" button to forward it themselves. How the failure is learned (WATI's "template message failed" notice, or asking WATI for the message's status from the existing cron) is settled with two real test sends once the template is approved: WATI's failure notice carries only message ids, so it depends on what the send answers.
4. **Before the switch is turned on:** a read-only check lists orders that asked for WhatsApp and were never sent. The cron sends those as soon as the switch is on, so the owner sees them first.
5. Docs: the template in `docs/WATI_PLANTILLAS.md`, the setup step in `docs/GIFT_SHOP_SETUP.md`.

## Order of work

1. Owner creates both templates in WATI (values above). Meta's review takes from minutes to a day or more.
2. Meanwhile: code changes 1, 2, 4 and 5, with tests, a review, landed on feat. Nothing changes for customers while the switch is off.
3. Templates answered: read them back from WATI (category, status, names of the variables, the button's link), choose the one to use and compare with what the code sends. Then, on the owner's word, two real test sends: one to his own WhatsApp (the link opens a card), one to a number with no WhatsApp (to see how WATI reports a failure).
4. Change 3 built on what those sends showed; review; deploy on the owner's word.
5. Owner runs the read-only check, turns the switch on in `/admin/giftcards/shop`, and buys one card with WhatsApp delivery to see it end to end.

## Limits (known, accepted for now)

- If Meta files both messages as Marketing: it costs more per message, Meta does not deliver marketing messages to United States numbers (+1), and it may hold back a message from a person who already got many business messages. Change 3 is what covers these cases: the buyer is told and can forward the card.
- The message is Spanish only.
- The message comes from the spa's main WhatsApp number to someone who may never have written to the spa. Volume is a few a day.

## Not included

- An English template.
- Sending the card by WhatsApp and by email together (the buyer picks one).
- A new resend button for staff. (As built, the "Reenviar" that the admin list already had tries the WhatsApp again; the buyer's forward button covers the rest.)

## Left to the builder

File layout, function names, test structure, the wording of the buyer's "did not arrive" email (Spanish and English, same voice as the receipt).
