# Gift cards by WhatsApp, part 2: a delivery that fails is not silent

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a gift card's WhatsApp message does not arrive, the order says so in the admin list and the buyer gets one email with the card link and the "Enviar por WhatsApp" button.

**Architecture:** The send in `deliverOrder` claims the order before it calls WATI and makes one automatic attempt. A failure (refused, not on WhatsApp, or reported FAILED by WATI later) is written to `whatsapp_error` and the buyer is emailed once. The existing 10-minute cron asks WATI's `getMessages/{phone}` what became of each message sent in the last 48 hours. No new webhook.

**Tech Stack:** Next.js 16 route handlers, Supabase (two new columns on `gc_orders`), WATI v1 API, Resend, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-giftcard-whatsapp-delivery-design.md` (change 3). Part 1's plan: `docs/superpowers/plans/2026-12-07-giftcard-whatsapp-delivery.md`.

## What the two real sends showed (7 Dec 2026)

- Send to a number with WhatsApp: `result: true, validWhatsAppNumber: true`; `getMessages` then has `eventType: "broadcastMessage"`, `statusString: "DELIVERED"`, `created: "2026-12-07T…Z"`, `eventDescription: 'Broadcast message with using "giftcard_entrega_b" template was received 07|12|2026'`.
- Send to a landline: `result: true, validWhatsAppNumber: false`; `getMessages` then has `statusString: "FAILED"`, `failedDetail: "Message undeliverable"`.
- The message in `getMessages` carries no id the send answered with. It is matched by template name and time.

## Global Constraints

- No real WhatsApp message is sent and nothing is written to the shared database while building. The switch "Entrega por WhatsApp" stays off.
- The migration only adds columns (`add column if not exists`), and is proven on PGlite. The owner runs it.
- With the switch off, the site works the same whether or not the migration has run: the admin list still loads and "Reenviar" still sends emails again.
- At most one "did not arrive" email per order, ever.
- Only an explicit `FAILED` from WATI is a failure. A message that cannot be found, or an answer that cannot be read, changes nothing.
- The card's link is written to no log. Nothing of a WATI conversation is written to a log.
- Commit by path. Message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. Code deployed before the migration is run (switch off): the admin orders list loads, and "Reenviar" on an email order sends the email again.
2. Two cards to the same phone in the same run: each order reads its own message (the nearest in time), and one failing does not mark the other.
3. A recipient with a long chat with the spa, so the gift message is not among the messages read: the order stays "sent", it is not marked failed.
4. WATI does not answer, or answers something else, during the check: no order changes and no email goes out.
5. The buyer's notice is refused by the mail service: the cron sends it on a later run, once.

---

### Task 1: one attempt, claimed before it is sent; "Reenviar" tries again

**Files:**
- Create: `supabase/migrations/20261207_gc_whatsapp_delivery.sql`
- Modify: `src/lib/booking/wati.ts`, `src/lib/giftshop/fulfillment.ts`, `src/app/api/admin/giftcards/orders/[id]/route.ts`, `src/lib/testing/orderPipelineWorld.ts`
- Test: `src/lib/giftshop/fulfillment.test.ts`, `src/lib/booking/wati.test.ts`, `src/app/api/admin/giftcards/orders/[id]/route.test.ts`

**Interfaces:**
- Produces: columns `gc_orders.whatsapp_delivered_at timestamptz`, `gc_orders.whatsapp_failure_notified_at timestamptz` (both null by default).
- Produces: `sendTemplateMessage(phone, templateName, parameters, options?: { secret?: boolean })`.
- Produces: the test world records `world.whatsapps[n].secret: boolean`.

- [ ] Tests in `fulfillment.test.ts`, describe "an issued card that is delivered by WhatsApp":
  - "does not try again by itself after a failed attempt": order with `whatsapp_error: 'not on WhatsApp'` → `deliverOrder` → `world.whatsapps` empty, error unchanged.
  - "sends nothing when the order could not be marked first": `world.writesTaken = { gc_orders: [false] }` → no message, `whatsapp_sent_at` null.
  - "sends once when two runs deliver the same order together": `Promise.all` of two `deliverOrder` → one message.
  - "keeps the card's link out of the log": `world.whatsapps[0].secret` is true.
- [ ] Test in `wati.test.ts`: `sendTemplateMessage(…, { secret: true })` logs neither the values nor WATI's answer.
- [ ] Test in `[id]/route.test.ts`: "Reenviar" on an order with a kept WhatsApp error clears the error and sends the message.
- [ ] Run them, see them fail.
- [ ] `deliverOrder`: skip when `whatsapp_error` is set; claim with `update({ whatsapp_sent_at }) … .is('whatsapp_sent_at', null).is('whatsapp_error', null).select('id')`, no row or an error → return; send with `{ secret: true }`; on failure write `{ whatsapp_sent_at: null, whatsapp_error }`.
- [ ] Admin resend: the existing update also clears `whatsapp_error`; a second, separate update clears `whatsapp_delivered_at` and its failure is ignored (the column may not exist yet). Fix the stale comment above the handler.
- [ ] Migration file; prove it on PGlite (columns exist, second run is harmless).
- [ ] Suite, tsc, lint; commit.

### Task 2: the buyer is told once

**Files:**
- Create: `src/lib/giftshop/whatsappDelivery.ts`
- Modify: `src/lib/email/templates/giftcard.ts`, `src/lib/giftshop/fulfillment.ts`
- Test: `src/lib/email/templates/giftcard.test.ts`, `src/lib/giftshop/fulfillment.test.ts`

**Interfaces:**
- Produces: `whatsappNotArrivedEmail(d: { locale: string; buyerName: string | null; recipientName: string; recipientPhone: string | null; giftUrl: string; forwardUrl: string }): { subject: string; html: string }`.
- Produces: `notifyWhatsappFailure(supabase: SupabaseClient, orderId: string): Promise<'sent' | 'not_needed' | 'not_sent'>`. It reads the order and its card; needs `whatsapp_error` set, `whatsapp_failure_notified_at` null, a buyer email and a card link. It stamps `whatsapp_failure_notified_at` first (guarded by `is null`), sends with `kind: 'purchase'`, and takes the stamp back when the mail service refuses. It never throws.

- [ ] Template tests: Spanish and English subject; the body names the recipient and the number (`+50766123456`), has the card link and the forward link, and escapes a name with `<`.
- [ ] `fulfillment.test.ts`: "tells the buyer once when the message could not be sent" (one email to the buyer, stamp set, a second `deliverOrder` sends no second email); "leaves the notice for a later run when the mail service refuses it" (stamp null); "a notice that cannot be sent never fails the delivery" (mail service throws → `deliverOrder` resolves).
- [ ] See them fail; implement; suite, tsc, lint; commit.

Wording (Spanish; English says the same):
Subject `No pudimos entregar tu Gift Card por WhatsApp`. Body: `Hola {buyer},` / `Intentamos enviar por WhatsApp la Gift Card para {recipient} al {phone}, y el mensaje no llegó.` / `La Gift Card está lista. Puedes enviársela tú con este botón, o copiar su enlace.` Buttons `Enviar por WhatsApp` (forward link) and `Ver la Gift Card` (card link). Last line: `Si el número no era el correcto, responde a este correo y te ayudamos.`

### Task 3: the cron learns what became of each message

**Files:**
- Modify: `src/lib/giftshop/whatsappMessage.ts`, `src/lib/booking/wati.ts`, `src/lib/giftshop/whatsappDelivery.ts`, `src/app/api/cron/giftcard-orders/route.ts`, `src/lib/testing/orderPipelineWorld.ts`
- Test: `src/lib/giftshop/whatsappMessage.test.ts`, `src/lib/booking/wati.test.ts`, `src/app/api/cron/giftcard-orders/route.test.ts`

**Interfaces:**
- Produces: `whatsappDeliveryOutcome(items: unknown, o: { template: string; sentAt: string }): { state: 'delivered' } | { state: 'failed'; reason: string } | { state: 'waiting' }`. A message counts when `eventType` is `broadcastMessage`, `eventDescription` contains `"<template>"`, and `created` is from 2 minutes before to 15 minutes after `sentAt`; the nearest in time is read. `FAILED` → failed (`failedDetail`, or `not delivered`); `DELIVERED`, `READ`, `REPLIED` → delivered; anything else → waiting.
- Produces: `getRecentMessages(phone: string, pageSize?: number): Promise<{ ok: true; items: unknown[] } | { ok: false; error: string }>` (GET `/api/v1/getMessages/{phone}?pageSize=30&pageNumber=1`; logs no content).
- Produces: `checkWhatsappDeliveries(supabase, now: Date): Promise<{ delivered: number; failed: number; notices: number }>`: (1) fulfilled orders with `whatsapp_sent_at` between 48 hours and 1 minute ago and no `whatsapp_delivered_at`, oldest first, up to 40; one older than an hour is asked about only on the first run of each hour; delivered → stamp; failed → `{ whatsapp_sent_at: null, whatsapp_error }` guarded by the `whatsapp_sent_at` it read, then the notice. (2) up to 20 fulfilled orders with `whatsapp_error`, `delivery_whatsapp` and no `whatsapp_failure_notified_at` → the notice.
- Test world: `world.watiMessages: Record<string, unknown[]>` (by phone), `world.watiMessagesUnanswered: boolean`.

- [ ] `whatsappMessage.test.ts`: the two real answers above; `READ`; `SENT` → waiting; another template ignored; a message from yesterday ignored; two messages, the nearest wins; not a list → waiting.
- [ ] `wati.test.ts`: the URL and the authorisation; a number that cannot be messaged is not asked about; an HTTP error and a thrown fetch answer `ok: false`.
- [ ] Cron tests, describe "gift cards delivered by WhatsApp": sends a waiting order once the switch is on (`whatsappSent: 1`), and not with the switch off, with a kept error, or before its day; marks a delivered message; on FAILED keeps the reason, clears `whatsapp_sent_at`, emails the buyer once (a second run sends nothing more); sends a notice an earlier run could not; asks nothing about a message older than 48 hours; changes nothing when WATI does not answer; two cards to one phone each get their own outcome.
- [ ] See them fail; implement; wire into the cron inside `if (settings.whatsapp_delivery_enabled)`, in its own try/catch; summary gets `whatsappDelivered`, `whatsappFailed`, `whatsappNotices`.
- [ ] Suite, tsc, lint; commit.

### Task 4: the admin list shows it

**Files:**
- Create: `src/lib/giftshop/whatsappState.ts`
- Modify: `src/app/api/admin/giftcards/orders/route.ts`, `src/app/admin/giftcards/orders/page.tsx`
- Test: `src/lib/giftshop/whatsappState.test.ts`, `src/app/api/admin/giftcards/orders/route.test.ts`

**Interfaces:**
- Produces: `whatsappState(o: { delivery_whatsapp?: boolean | null; whatsapp_sent_at?: string | null; whatsapp_delivered_at?: string | null; whatsapp_error?: string | null; whatsapp_failure_notified_at?: string | null }): { mark: string; title: string; failed: boolean } | null`. Null when the order did not ask for WhatsApp and none was sent. Marks: `💬—` waiting, `💬✓` sent, `💬✓✓` delivered, `💬✗` failed. The title of a failure is the reason in Spanish (`not on WhatsApp` → `el número no tiene WhatsApp`; `placeholder phone` → `el número no es válido`; `no recipient name` → `falta el nombre de quien recibe`; `Message undeliverable` → `WhatsApp no pudo entregarlo`; anything else as it is), followed by `· se avisó al comprador` when the notice went.

- [ ] Tests for each state and reason; API tests: the list answers the four WhatsApp columns; before the migration (a first read answered with error code `42703`) it still answers the list, without the two new columns.
- [ ] See them fail; implement (the page shows the mark, red when failed, with the reason under it); suite, tsc, lint.
- [ ] See the page in the browser if a signed-in session is at hand; otherwise the tests stand.
- [ ] Commit.

### Task 5: the check, the documents, and the whole path once

**Files:**
- Modify: `supabase/checks/gc_whatsapp_waiting.sql`, `docs/WATI_PLANTILLAS.md`, `docs/GIFT_SHOP_SETUP.md`, `docs/superpowers/specs/2026-12-07-giftcard-whatsapp-delivery-design.md`
- Test: `src/lib/orders/treatmentCardPurchase.test.ts`

- [ ] Test: a treatment card bought through the bag for WhatsApp delivery, with WATI refusing on the first run: the buyer still gets the purchase receipt, the card keeps the reason, and the buyer gets the "did not arrive" email.
- [ ] The check: an order with a kept error is "not sent again by itself" whatever its status; a number that cannot be messaged reads "will not be sent: the number is not complete"; the check names `whatsapp_failure_notified_at`, so it fails with "column does not exist" when the migration has not run. Prove on PGlite.
- [ ] Docs and spec say what is true now: one template, `giftcard_entrega_b`, approved as Utility, read back, two test sends done; the list of steps before the switch (code deployed, migration run, check run, switch on, one real purchase).
- [ ] Suite, tsc, lint; commit.
