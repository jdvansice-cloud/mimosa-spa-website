# Mimosa mailer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer emails (birthday gift, second visit, win-back) to Mimosa clients who said yes, the ways to say yes, the email-offer code honoured at the desk, a nightly sync with the owner's Mailchimp, and the content pack for the Arrocha invitation.

**Architecture:** A daily planner cron decides who gets which offer email from the site's Mindbody mirror (`mb_clients`, `mb_appointments`) and writes an `email_sends` queue; a sender cron drains it through Resend from a separate subdomain. Consent lives in `email_consents` (latest row per email wins) and is shared with Mailchimp by a nightly sync. The booking panel carries `?oferta=CODE` to the reserve route, which checks it and writes it into the Mindbody appointment note.

**Tech Stack:** Next.js 16 App Router (route handlers, `src/proxy.ts`), Supabase (service-role client, hand-run SQL migrations), Vercel crons (`vercel.json`), Resend REST (`fetch`, no SDK), Mailchimp Marketing API v3 (`fetch`), Mindbody API v6 (`src/lib/booking/mindbody.ts`), Vitest 5 with `src/lib/testing/fakeSupabase.ts`.

**Spec:** `docs/superpowers/specs/2026-12-12-email-mailer-design.md` (commit `b0875b52b`). Read it first; section numbers below refer to it.

**Where to work:** a worktree branched from the tip of `feat/wati-ai-receptionist`; run `npm ci` there (the tracked `node_modules` is stale). Never commit `.next/`, `.DS_Store` or anything under `~/Downloads`.

## Global Constraints

- Every flow ships switched off: `mailer_settings.enabled` defaults to `false`; nothing sends until the owner turns a flow on in `/admin/correos`.
- Weekday numbers are JavaScript `getDay()` values (0 = Sunday), as `paymentChoices` uses; Monday–Thursday = `[1, 2, 3, 4]`.
- Panama is UTC-5 all year; dates are `YYYY-MM-DD` from `panamaToday(now)` in `src/lib/bookingPanel/dates.ts`; never read hours from `mb_sales.sale_datetime`.
- Logs name a person by Mindbody client id or `email_sends.id` only, never an email address or phone (owner's rule; `src/lib/booking/mindbodyLog.ts`).
- Emails are compared lowercased and trimmed everywhere (`normalizeEmail`, Task 2).
- Limits (spec §7): at most 1 offer email per address every 3 days and 4 per 30 days; on a same-day clash `birthday` > `second_visit` > `winback`; sends only 9:00–19:00 Panama.
- Comparison group: 10% per flow and client, stable (`isHoldout`, Task 9).
- Safety pause (spec §12): over the last 7 days, complaints ≥ 0.05% **and** ≥ 2 complaints, or bounces ≥ 3% (with ≥ 50 sent), pauses all offer sending.
- Offer emails send from `MAILER_EMAIL_FROM` (default `Mimosa Spa Retreat <hola@novedades.mimosaretreat.com>`); receipts, booking, gift-card and today's lifecycle emails keep their current senders.
- Every marketing email carries a visible "Darme de baja" link, `List-Unsubscribe: <https://…>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, the business name and both street addresses (`locations.costaDelEste.address` / `locations.sanFrancisco.address` in `src/messages/es.json`), and the line "Recibes este correo porque aceptaste recibir ofertas de Mimosa Spa Retreat."
- Consent wording shown and stored, exactly: ES `Quiero recibir ofertas y novedades de Mimosa por correo`, EN `I'd like to receive Mimosa offers and news by email`. The box is never pre-ticked.
- Mindbody's `SendPromotionalEmails` is never a yes; only an observed switch from on to off counts as a "no" (spec §6, revised Dec 12).
- New env vars, all inert when unset: `MAILER_SECRET`, `MAILER_EMAIL_FROM`, `MAILER_REPLY_TO`, `RESEND_WEBHOOK_SECRET`, `MAILCHIMP_API_KEY`, `MAILCHIMP_LIST_ID`. Add each, with a comment, to `.env.example`.
- Copy is Spanish first (EN where the page is bilingual); the owner reviews all email wording before any flow is switched on.
- Commands: one file `npm test -- <path>`; whole suite `npm test`; types `npx tsc --noEmit`; lint `npm run lint`.

## Review Focus

1. **One address on several Mindbody records** (shared or duplicate emails): one email per address per flow-step; the consent belongs to the address. Test in Task 10.
2. **Unsubscribe between planning and sending**: the sender re-reads consent at send time and skips with `skip_reason = 'no_consent'`. Test in Task 11.
3. **Mixed case and spaces in an address** (`" Ana@Gmail.com "`): the same person everywhere. Test in Task 2.
4. **Campaign code reused** (the Arrocha code is shared, not personal): one use per client, a second booking by the same client is refused with `used`. Test in Task 7.
5. **Mon–Thu offer on a Friday appointment**: checkout shows the refusal before confirming, and the reserve route books without the note. Test in Task 8.

---

### Task 1: Migration and shared types

**Files:**
- Create: `supabase/migrations/20261212_mailer.sql`
- Create: `src/lib/mailer/types.ts`

**Interfaces:**
- Produces: tables `email_consents`, `email_sends`, `email_events`, `email_offers`, `email_offer_uses`, `mailer_settings`; columns `mb_clients.promo_email_ok boolean`, `promotions.hidden boolean not null default false`, `promotions.weekdays int[]` (null = any day).
- Produces (types.ts):

```ts
export type ConsentStatus = 'yes' | 'no'
export type ConsentSource = 'signin' | 'portal' | 'desk_qr' | 'mailchimp' | 'mindbody_no' | 'unsubscribe' | 'bounce' | 'complaint' | 'admin'
export type MailerFlow = 'birthday' | 'second_visit' | 'winback'
export type SendStatus = 'queued' | 'sent' | 'failed' | 'skipped' | 'holdout'
export interface OfferSettings { offerName: string; shortText: string; validDays: number; weekdays: number[]; serviceId: number | null }
export interface FlowSettings { flow: MailerFlow; enabled: boolean; offer: OfferSettings }
```

Table shapes (spec §11, plus `email_offer_uses` so a shared campaign code can be used once per client):
- `email_consents(id uuid pk, email text not null, client_id text, status text check in ('yes','no'), source text not null, wording text, at timestamptz not null default now())`, index `(email, at desc)`.
- `email_sends(id uuid pk, email text not null, client_id text not null, flow text not null, step int not null, period text not null, offer_code text, holdout boolean not null default false, status text not null default 'queued', skip_reason text, resend_id text, scheduled_for timestamptz not null default now(), sent_at timestamptz, created_at timestamptz default now(), unique (client_id, flow, step, period))`, index `(status, scheduled_for)`, index `(email, sent_at)`.
- `email_events(id uuid pk, resend_id text not null, type text not null, at timestamptz not null, url text, unique (resend_id, type, at))`.
- `email_offers(code text pk, kind text check in ('personal','campaign'), flow text, offer_name text not null, weekdays int[] not null default '{1,2,3,4}', valid_until date not null, first_visit_only boolean not null default false, promotion_id uuid, client_id text, active boolean not null default true, created_at timestamptz default now())`.
- `email_offer_uses(code text references email_offers(code), client_id text not null, appointment_id bigint, used_at timestamptz default now(), primary key (code, client_id))`.
- `mailer_settings(key text pk, value jsonb not null, updated_at timestamptz default now())`; seed rows `birthday`, `second_visit`, `winback` with `{"enabled": false, "offer": {"offerName": "", "shortText": "", "validDays": 30, "weekdays": [1,2,3,4], "serviceId": null}}` and `global` with `{"paused": false, "pausedReason": null, "winbackCatchupUntil": null, "mailchimpSyncedAt": null}`.
- RLS enabled on every new table, no policies (service role only), as `20260906_lifecycle_notifications.sql` does. Header comment: "Run by hand in the Supabase SQL editor."

- [ ] **Step 1:** Write the SQL file and `types.ts` as above.
- [ ] **Step 2:** In the session scratchpad (not the repo), load the file into PGlite (`npm i @electric-sql/pglite` there) after stubbing `create table mb_clients(id text primary key); create table promotions(id uuid primary key);` and the roles `anon`, `authenticated`, `service_role`. Run it twice. Expected: no error either time (every statement `IF NOT EXISTS` / `ON CONFLICT DO NOTHING`).
- [ ] **Step 3:** `npx tsc --noEmit` → no errors.
- [ ] **Step 4:** Commit: `git add supabase/migrations/20261212_mailer.sql src/lib/mailer/types.ts && git commit -m "feat(mailer): tables for consent, sends, offers and settings"`

---

### Task 2: Consent store and placeholder addresses

**Files:**
- Create: `src/lib/mailer/consent.ts`, `src/lib/mailer/consent.test.ts`
- Create: `src/lib/mailer/placeholders.ts`, `src/lib/mailer/placeholders.test.ts`

**Interfaces:**
- Consumes: `ConsentStatus`, `ConsentSource` (Task 1).
- Produces:

```ts
export const CONSENT_WORDING = { es: 'Quiero recibir ofertas y novedades de Mimosa por correo', en: "I'd like to receive Mimosa offers and news by email" } as const
export function normalizeEmail(raw: string | null | undefined): string | null
export async function recordConsent(db: SupabaseClient, c: { email: string; clientId: string | null; status: ConsentStatus; source: ConsentSource; wording?: string | null }): Promise<void>
export async function latestConsent(db: SupabaseClient, emails: string[]): Promise<Map<string, ConsentStatus>>
export function isPlaceholderEmail(email: string): boolean   // placeholders.ts
```

- [ ] **Step 1: Write the failing tests**

```ts
it('normalizes case and spaces', () => {
  expect(normalizeEmail(' Ana@Gmail.com ')).toBe('ana@gmail.com')
  expect(normalizeEmail('no-at-sign')).toBeNull()
  expect(normalizeEmail('')).toBeNull()
})
it('the latest row per email wins', async () => {
  const db = fakeSupabase({ email_consents: [
    { email: 'ana@gmail.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
    { email: 'ana@gmail.com', status: 'no', at: '2026-12-05T10:00:00Z' },
    { email: 'leo@gmail.com', status: 'yes', at: '2026-12-02T10:00:00Z' } ] })
  const m = await latestConsent(db, ['ANA@gmail.com ', 'leo@gmail.com', 'new@x.com'])
  expect(m.get('ana@gmail.com')).toBe('no')
  expect(m.get('leo@gmail.com')).toBe('yes')
  expect(m.has('new@x.com')).toBe(false)
})
it('recordConsent stores the normalized address', async () => { /* insert ' Ana@Gmail.com ' → row email 'ana@gmail.com' */ })
it('flags placeholder addresses', () => {
  for (const e of ['editar.correo@hotmail.com', 'editarcorreo@gmail.com', 'editar.correo2@hotmail.com', 'noemail@gmail.com', 'sin.correo@hotmail.com', 'sincorreo@x.com'])
    expect(isPlaceholderEmail(e)).toBe(true)
  for (const e of ['ana@gmail.com', 'editorial@revista.com'])
    expect(isPlaceholderEmail(e)).toBe(false)
})
```

- [ ] **Step 2:** `npm test -- src/lib/mailer/consent.test.ts src/lib/mailer/placeholders.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement. `latestConsent` reads in chunks of 500 emails (`.in('email', chunk)`), keeps the row with the greatest `at` per email.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(mailer): consent store and placeholder addresses`.

---

### Task 3: Unsubscribe link, page and one-click endpoint

**Files:**
- Create: `src/lib/mailer/unsubscribeToken.ts`, `src/lib/mailer/unsubscribeToken.test.ts`
- Create: `src/app/api/mailer/unsubscribe/route.ts`, `src/app/api/mailer/unsubscribe/route.test.ts`
- Create: `src/app/[locale]/baja/page.tsx`

**Interfaces:**
- Consumes: `recordConsent`, `normalizeEmail` (Task 2).
- Produces:

```ts
export function signUnsubscribe(email: string): string          // `${base64url(email)}.${hmac16}` keyed by MAILER_SECRET
export function verifyUnsubscribe(token: string): string | null  // the email, or null
export function unsubscribeUrl(email: string): string            // `https://www.mimosaretreat.com/es/baja?t=${token}`
export function unsubscribeHeaders(email: string): Record<string, string> // List-Unsubscribe (POST URL `https://www.mimosaretreat.com/api/mailer/unsubscribe?t=…`) + List-Unsubscribe-Post
```

- POST `/api/mailer/unsubscribe?t=TOKEN` → records `status 'no', source 'unsubscribe'`, answers 200 `{ ok: true }`; bad token → 400. No sign-in.
- `/es/baja?t=TOKEN` page: server component; valid token → calls the same record function and shows "Te diste de baja. No te enviaremos más ofertas por correo." (EN: "You're unsubscribed. We won't email you offers again."); invalid → "Este enlace no es válido." with the WhatsApp contact line.

- [ ] **Step 1:** Tests: round-trip `verifyUnsubscribe(signUnsubscribe('ana@gmail.com')) === 'ana@gmail.com'`; a token with one character changed → `null`; `unsubscribeHeaders('ana@gmail.com')['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click'`; route: valid token inserts one `email_consents` row `{ email: 'ana@gmail.com', status: 'no', source: 'unsubscribe' }` and answers 200; invalid → 400 and no row.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (`crypto.createHmac('sha256', MAILER_SECRET)`, `timingSafeEqual` on verify; throw at sign time if `MAILER_SECRET` is unset).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(mailer): unsubscribe link, page and one-click endpoint`.

---

### Task 4: Saying yes — API, checkbox, portal switch, desk page

**Files:**
- Create: `src/app/api/consent/route.ts`, `src/app/api/consent/route.test.ts`
- Create: `src/components/consent/MarketingOptIn.tsx`
- Modify: `src/components/checkout/CheckoutClient.tsx` (render `MarketingOptIn` with `source="signin"` once `clientId` is known, above the confirm button)
- Modify: `src/app/[locale]/portal/profile/page.tsx` (switch with `source="portal"`)
- Create: `src/app/[locale]/ofertas-correo/page.tsx` (desk QR target: `SignIn`, then `MarketingOptIn` with `source="desk_qr"`)

**Interfaces:**
- Consumes: `sessionClientId()` from `src/lib/portal/ownClient.ts`; `getClientWithCustomFields(clientId)` (Mindbody email); `recordConsent`, `latestConsent`, `CONSENT_WORDING` (Task 2).
- Produces: `GET /api/consent` → `{ status: 'yes' | 'no' | null }` for the signed-in client's Mindbody email; `POST /api/consent` body `{ status: 'yes' | 'no', source: 'signin' | 'portal' | 'desk_qr', locale: 'es' | 'en' }` → 200 `{ status }`. Not signed in → 401. Mindbody record with no usable email (null or `isPlaceholderEmail`) → 409 `{ error: 'no_email' }` and the component says "Agrega tu correo en tu perfil para recibir ofertas."
- `<MarketingOptIn source locale />`: unticked checkbox with `CONSENT_WORDING[locale]`; hidden when GET says `'yes'`; ticking posts `yes`; in the portal it is a switch that can post `no`.

- [ ] **Step 1:** Route tests: signed-in client 123 with email `Ana@Gmail.com` POST yes/signin → one row `{ email: 'ana@gmail.com', client_id: '123', status: 'yes', source: 'signin', wording: CONSENT_WORDING.es }`; no session → 401 and no row; placeholder email → 409; `source: 'mailchimp'` from the browser → 400 (only the three browser sources are accepted).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement route and component; wire the three places. **Step 4:** Run → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5:** In the browser pane against the local dev server: `/es/ofertas-correo` shows sign-in first; after sign-in the box is unticked. Screenshot.
- [ ] **Step 6:** Commit `feat(mailer): clients can say yes at checkout, in the portal and at the desk`.

---

### Task 5: Resend — headers, batch sending, offer sender

**Files:**
- Modify: `src/lib/email/resend.ts`
- Create: `src/lib/email/resend.test.ts` (or extend if present)

**Interfaces:**
- Produces: `sendEmail` input gains `headers?: Record<string, string>` and `kind` gains `'offer'` (from `MAILER_EMAIL_FROM`, reply-to `MAILER_REPLY_TO` when set). New:

```ts
export async function sendEmailBatch(items: Array<{ to: string; subject: string; html: string; headers?: Record<string, string> }>): Promise<{ ok: boolean; ids: Array<string | null>; error?: string }>
```

POST `https://api.resend.com/emails/batch`, at most 100 items (throws above 100), all from the offer sender; `ids` in input order from the response `data[].id`.

- [ ] **Step 1:** Tests with `fetch` mocked: `sendEmail({ …, kind: 'offer', headers: { 'List-Unsubscribe': '<u>' } })` posts `from` = default offer sender and `headers` as given; existing kinds' `from` unchanged (`purchase` → `compras@`); batch of 2 posts an array of 2 and returns both ids; batch of 101 throws; HTTP 422 → `{ ok: false, ids: [null, null], error }`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS, plus `npm test -- src/app/api/cron/lifecycle` still PASS.
- [ ] **Step 5:** Commit `feat(email): headers, batch sending and the offer sender`.

---

### Task 6: Resend webhook — bounces, complaints, opens, clicks

**Files:**
- Create: `src/lib/mailer/svix.ts`, `src/lib/mailer/svix.test.ts`
- Create: `src/app/api/mailer/resend-webhook/route.ts`, `src/app/api/mailer/resend-webhook/route.test.ts`

**Interfaces:**
- Produces: `verifySvixSignature(i: { id: string; timestamp: string; signatureHeader: string; body: string; secret: string; nowSeconds: number }): boolean` — secret `whsec_<base64>`; expected = base64(HMAC-SHA256(key, `${id}.${timestamp}.${body}`)); header holds space-separated `v1,<sig>` entries; reject if |now − timestamp| > 300 s.
- Route: headers `svix-id`, `svix-timestamp`, `svix-signature`; secret `RESEND_WEBHOOK_SECRET`. Events: `email.bounced` with `data.bounce.type === 'Permanent'` → consent `no`/`bounce` for each `data.to`; `email.complained` → `no`/`complaint`; `email.delivered` / `email.opened` / `email.clicked` / `email.bounced` → `email_events` row (`resend_id = data.email_id`, `url = data.click?.link`). Unsigned or stale → 401. Always 200 for unknown types.

- [ ] **Step 1:** Tests: a signature computed in the test with a known secret verifies; altered body fails; timestamp 301 s old fails; route with a valid complained payload inserts a `no`/`complaint` row and an event; a `Transient` bounce inserts only the event.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (`crypto.timingSafeEqual`). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mailer): Resend webhook for bounces, complaints and opens`.

---

### Task 7: Offer codes — create, check, use

**Files:**
- Create: `src/lib/mailer/offers.ts`, `src/lib/mailer/offers.test.ts`

**Interfaces:**
- Produces:

```ts
export type OfferRefusal = 'not_found' | 'inactive' | 'expired' | 'weekday' | 'used' | 'not_first_visit'
export type OfferCheck = { ok: true; code: string; offerName: string; promotionId: string | null } | { ok: false; reason: OfferRefusal }
export function newPersonalCode(rand?: () => number): string   // 6 chars from 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export async function checkOffer(db: SupabaseClient, i: { code: string; clientId: string; appointmentDate: string; hasEarlierVisit: () => Promise<boolean> }): Promise<OfferCheck>
export async function markOfferUsed(db: SupabaseClient, i: { code: string; clientId: string; appointmentId: number | null }): Promise<void>
export function offerRefusalText(reason: OfferRefusal, en: boolean): string
```

Check order: not found → inactive → `appointmentDate > valid_until` expired → weekday not in `weekdays` → personal code whose `client_id` differs from `clientId` → `not_found` (never reveal) → a use row for (code, client) exists → `used` → `first_visit_only` and `await hasEarlierVisit()` → `not_first_visit`. `hasEarlierVisit` is only called when needed.
Refusal texts (ES): `weekday` "Tu oferta aplica de lunes a jueves. Elige otro día para usarla."; `expired` "Esta oferta ya venció."; `used` "Ya usaste esta oferta."; `not_first_visit` "Esta oferta es para tu primera visita a Mimosa."; `not_found`/`inactive` "Este código de oferta no es válido." The weekday text is built from the offer's `weekdays` with `peakDaysLabel` when they are not exactly Mon–Thu.

- [ ] **Step 1:** Tests: code format `/^[A-HJ-NP-Z2-9]{6}$/`; Friday `2026-12-18` on a `[1,2,3,4]` offer → `weekday`; Thursday `2026-12-17` → ok; campaign code used by client 1 → client 1 again `used`, client 2 ok (Review Focus 4); personal code of client 1 tried by client 2 → `not_found`; first-visit-only with `hasEarlierVisit` resolving `true` → `not_first_visit`, and `hasEarlierVisit` not called when the offer is not first-visit-only.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mailer): offer codes`.

---

### Task 8: The offer code through booking

**Files:**
- Modify: `src/lib/bookingPanel/reservarParams.ts` (+ test): parse `?oferta=` with `/^[A-Za-z0-9-]{4,32}$/`, upper-cased, into `ReservarQuery.offerCode: string | null`; export `OFFER_CODE_STORAGE_KEY = 'mimosa-oferta'`.
- Modify: `src/components/bookingPanel/ReservarParams.tsx` (store it like `gc`).
- Create: `src/app/api/offers/check/route.ts` (+ test): GET `?code=&date=` for the signed-in client → `OfferCheck` JSON (uses `checkOffer`; `hasEarlierVisit` = Mindbody `getClientVisits({ clientId, startDate: '2010-01-01', endDate: <day before date> })` total > 0).
- Create: `src/components/checkout/OfferCodeChip.tsx`: shows the offer name, or `offerRefusalText`, before the confirm button; re-checks when the date changes.
- Modify: `src/components/checkout/usePayAtSpa.ts` (send stored `offerCode` in the reserve body).
- Modify: `src/app/api/checkout/reserve/route.ts` (+ test): body `offerCode?: string`; run `checkOffer` with the appointment's Panama date; on ok pass `emailOffer: { name, code }` to the book route; on refusal book without it; after a successful booking call `markOfferUsed` with the Mindbody appointment id.
- Modify: `src/app/api/mindbody/book/route.ts` (accept `emailOffer` only on the internal call, as `couples`).
- Modify: `src/lib/booking/notes.ts` (+ test): option `emailOffer?: { name: string; code: string }` → part `Oferta email: <name> (<code>)` after the gift-card part and before the couples part.

**Interfaces:**
- Consumes: `checkOffer`, `markOfferUsed`, `offerRefusalText` (Task 7).

- [ ] **Step 1: Failing tests**

```ts
expect(buildAppointmentNotes({ isPromoService: false, giftCode: 'MO000024', emailOffer: { name: '90 al precio de 60', code: 'M7K2QX' },
  couples: { seat: 'booker', companionName: 'Leo', bookerFirstName: 'Ana' } }))
  .toBe('Reservado en línea | Gift card: MO000024 | Oferta email: 90 al precio de 60 (M7K2QX) | Cita en pareja con Leo')
expect(parseReservarParams(new URLSearchParams('oferta=m7k2qx')).offerCode).toBe('M7K2QX')
expect(parseReservarParams(new URLSearchParams('oferta=<x>')).offerCode).toBeNull()
```

Reserve route: Friday appointment with a Mon–Thu code → book route called without `emailOffer`, booking succeeds, no use row (Review Focus 5); Thursday → book body carries `emailOffer`, one `email_offer_uses` row with the appointment id.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; `npm test -- src/app/api/checkout src/lib/booking src/lib/bookingPanel` all PASS.
- [ ] **Step 5:** Commit `feat(mailer): email offer code from the link to the appointment note`.

---

### Task 9: Promotions — link-only and allowed weekdays

**Files:**
- Modify: `src/app/api/promotions/route.ts` (list branch: `.eq('hidden', false)`; the `?id=` branch unchanged), `src/lib/home/strip.ts`, `src/lib/wati-agent/promotions.ts`, `src/lib/giftshop/treatmentOptions.ts` (each excludes `hidden`).
- Modify: `src/lib/bookingPanel/promotionList.ts` (`PanelPromotionRow.weekdays: number[] | null`, read from `weekdays`).
- Modify: `src/lib/bookingPanel/dates.ts` (+ test): `export function dayAllowed(date: string, weekdays: number[] | null): boolean`.
- Modify: `src/components/bookingPanel/StepDateTime.tsx` (day chips not allowed by the bag's promotion are disabled, with the label "Solo lunes a jueves" built by `peakDaysLabel`).
- Modify: `src/app/admin/promociones/page.tsx` (checkbox "Solo por enlace (no aparece en la web)" → `hidden`; seven weekday checkboxes → `weekdays`, all unticked = null).

**Interfaces:**
- Produces: `dayAllowed`; `PanelPromotionRow.weekdays`.

- [ ] **Step 1:** Tests: `dayAllowed('2026-12-18', [1,2,3,4]) === false`, `dayAllowed('2026-12-17', [1,2,3,4]) === true`, `dayAllowed('2026-12-18', null) === true`; promotions list route with one hidden and one visible active promotion returns only the visible one; `GET ?id=<hidden>` still returns it; existing strip / wati-agent / treatmentOptions tests extended with a hidden row that does not appear.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(promotions): link-only promotions and allowed weekdays`.

---

### Task 10: Who is due — pure audience rules

**Files:**
- Create: `src/lib/mailer/audience.ts`, `src/lib/mailer/audience.test.ts`

**Interfaces:**
- Consumes: `MailerFlow` (Task 1), `isPlaceholderEmail` (Task 2), `selectBirthdayClients` (`src/lib/booking/birthday-select.ts`).
- Produces:

```ts
export interface VisitRow { client_id: string; start_datetime: string; status: string }
export interface Candidate { clientId: string; email: string; firstName: string; flow: MailerFlow; step: number; period: string }
export interface RecentSend { email: string; flow: MailerFlow; sentOn: string }   // sentOn YYYY-MM-DD
export const WINBACK_MARKS = [60, 120, 180] as const
export const CATCHUP_MAX_DAYS = 540
export const CATCHUP_DAILY_CAP = 150
export function visitDates(visits: VisitRow[], today: string): { first: Map<string, string>; last: Map<string, string>; future: Set<string> }
export function secondVisitStep(firstVisit: string, today: string): 1 | 2 | null
export function winbackMark(lastVisit: string, today: string, catchUp: boolean): 60 | 120 | 180 | null
export function isHoldout(clientId: string, flow: MailerFlow): boolean
export function applyLimits(candidates: Candidate[], recent: RecentSend[], today: string): { send: Candidate[]; skipped: Array<{ candidate: Candidate; reason: 'limit_3d' | 'limit_30d' | 'same_day' | 'duplicate_email' }> }
```

Rules: completed = status `Completed` or `Arrived`; future = `Booked`/`Confirmed` with date > today. `secondVisitStep`: days 21–23 → 1, 28–30 → 2 (a missed cron day still catches up; the unique key stops repeats). `winbackMark` without catch-up: days 60–62 → 60, 120–122 → 120, 180–182 → 180; with catch-up: the greatest mark ≤ days when days ≤ 540. Periods: birthday `String(year)`, second visit the first-visit date, win-back `${mark}:${lastVisit}`. `isHoldout`: `parseInt(sha256(`${flow}:${clientId}`).slice(0, 8), 16) % 100 < 10`. `applyLimits`: candidates sorted by flow priority, then one per email (`duplicate_email`), then drop if a recent send is ≤ 2 days old (`limit_3d`) or ≥ 4 in the last 30 days (`limit_30d`); `same_day` when a higher-priority flow already took the address today.

- [ ] **Step 1:** Tests with exact values: first visit `2026-11-21`, today `2026-12-12` → 1; `2026-11-14` → 2; `2026-11-25` → null. Last visit `2026-10-13`, today `2026-12-12` → 60 (60 days); `2026-07-15` no catch-up → null, catch-up → 120 (150 days); `2025-06-01` catch-up → null (559 days). Two candidates with the same email (clients 1 and 2) → one `send`, one `duplicate_email` (Review Focus 1). A birthday and a win-back for one email → birthday sent, win-back `same_day`. A send 2 days ago → `limit_3d`; four sends in the last 30 days → `limit_30d`. `isHoldout` over client ids 1..10000 → between 900 and 1100 true, and the same answer twice for one id.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mailer): audience rules`.

---

### Task 11: Offer email templates and the sender cron

**Files:**
- Create: `src/lib/email/templates/offers.ts`, `src/lib/email/templates/offers.test.ts`
- Create: `src/lib/mailer/deliverability.ts`, `src/lib/mailer/deliverability.test.ts`
- Create: `src/lib/mailer/settings.ts`, `src/lib/mailer/settings.test.ts`: `readMailerSettings(db): Promise<{ flows: Record<MailerFlow, FlowSettings>; global: { paused: boolean; pausedReason: string | null; winbackCatchupUntil: string | null; mailchimpSyncedAt: string | null } }>` (missing rows read as the Task 1 seed values), `writeFlowSettings(db, s: FlowSettings): Promise<void>`, `writeGlobal(db, patch: Partial<…global>): Promise<void>` (merges into the stored JSON)
- Create: `src/app/api/cron/mailer-send/route.ts`, `src/app/api/cron/mailer-send/route.test.ts`
- Modify: `vercel.json` (cron `/api/cron/mailer-send` at `*/10 14-23 * * *`)

**Interfaces:**
- Consumes: `shell`, `button` (`templates/booking.ts`); `unsubscribeUrl`, `unsubscribeHeaders` (Task 3); `sendEmailBatch` (Task 5); `latestConsent`, `isPlaceholderEmail` (Task 2).
- Produces:

```ts
export interface OfferEmailInput { firstName: string; offerName: string; shortText: string; code: string; validUntil: string; bookUrl: string; unsubscribeUrl: string }
export function offerBookUrl(i: { code: string; flow: MailerFlow; step: number; serviceId: number | null }): string
export function birthdayGiftEmail(d: OfferEmailInput): { subject: string; html: string }
export function secondVisitEmail(d: OfferEmailInput, step: 1 | 2): { subject: string; html: string }
export function winbackEmail(d: OfferEmailInput, mark: 60 | 120 | 180): { subject: string; html: string }
export function marketingFooter(unsubscribeUrl: string): string
export function deliverabilityVerdict(c: { sent: number; bounced: number; complained: number }): { ok: true } | { ok: false; reason: string }
```

`offerBookUrl` → `https://www.mimosaretreat.com/es/reservar?oferta=<code>&utm_source=email&utm_medium=<flow>&utm_campaign=<flow>-<step>` plus `&serviceId=<id>` when set. `deliverabilityVerdict`: not ok when `complained >= 2 && complained / sent >= 0.0005`, or `sent >= 50 && bounced / sent >= 0.03`.
Sender run: exit if `global.paused`; count last 7 days (`email_sends` sent, `email_events` bounced/complained) → on a bad verdict set `global.paused = true, pausedReason` and exit; take up to 500 `queued` rows with `scheduled_for <= now`; re-read consent → not `yes` or placeholder → `skipped`/`no_consent` (Review Focus 2); render by flow/step with the row's `offer_code` and the flow's settings; send in batches of 100 with `unsubscribeHeaders`; write `sent` + `resend_id` + `sent_at`, or `failed` + `skip_reason` = the error.

- [ ] **Step 1:** Tests: `readMailerSettings` on an empty table returns all three flows `enabled: false` and `paused: false`; `writeGlobal(db, { paused: true })` keeps `winbackCatchupUntil`; every template's html contains the unsubscribe URL, `Darme de baja`, both addresses, and `oferta=<code>`; subject of `birthdayGiftEmail` contains the first name; `deliverabilityVerdict({ sent: 1000, bounced: 10, complained: 1 }).ok === true`, `({ sent: 1000, bounced: 10, complained: 2 }).ok === false`, `({ sent: 40, bounced: 5, complained: 0 }).ok === true`, `({ sent: 100, bounced: 3, complained: 0 }).ok === false`. Route: a queued row whose latest consent became `no` → `skipped` / `no_consent` and not sent; paused → nothing read; 150 queued rows → two batch calls (100 + 50).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mailer): offer templates and the sender`.

---

### Task 12: The planner cron and the lifecycle hand-off

**Files:**
- Create: `src/app/api/cron/mailer-plan/route.ts`, `src/app/api/cron/mailer-plan/route.test.ts`
- Modify: `src/app/api/cron/lifecycle/route.ts` (+ test) and `src/lib/email/templates/lifecycle.ts`
- Modify: `src/types/booking.ts` (`MindbodyClient.SendPromotionalEmails?: boolean`) and the lifecycle client sync (store `promo_email_ok`; on a change to `false` from anything else, `recordConsent` `no`/`mindbody_no`)
- Modify: `vercel.json` (cron `/api/cron/mailer-plan` at `20 14 * * *`)

**Interfaces:**
- Consumes: Tasks 2, 7, 10, 11.
- Planner run (Panama `today`): read settings; for each enabled flow build candidates from `mb_clients` (email normalized, not placeholder, `promo_email_ok` not false) and `mb_appointments` (read in pages of 1000, start ≥ today − 545 days); keep only latest consent `yes`; birthday via `selectBirthdayClients` on today's `birth_md`; win-back catch-up while `today <= winbackCatchupUntil`, at most `CATCHUP_DAILY_CAP` catch-up rows per day; `applyLimits` with the last 30 days of sent rows; for each kept candidate: holdout → row `status 'holdout'`, else create a personal `email_offers` row (`valid_until = today + validDays`, the flow's weekdays, `serviceId` used for the link) and a `queued` row at today 9:00 Panama (14:00 UTC); skipped ones are written with `status 'skipped'` and the reason. Insert with `onConflict: 'client_id,flow,step,period', ignoreDuplicates: true`. When an admin turns `winback` on for the first time, Task 14 sets `winbackCatchupUntil = today + 14`.
- Lifecycle: the birthday **email** is not sent by lifecycle when the birthday flow is enabled, the client's latest consent is `yes` and `isHoldout(client, 'birthday')` is false (the planner sends the gift instead); the WhatsApp greeting is unchanged. Every lifecycle email skips addresses whose latest consent is `no` and gains `marketingFooter(unsubscribeUrl(email))` and `unsubscribeHeaders(email)`.

- [ ] **Step 1:** Tests: planner with birthday enabled, client A consent yes, client B no consent, client C placeholder email → only A queued with an `email_offers` row; win-back with catch-up on and 200 due clients → 150 queued; a holdout client → `holdout` row and no offer row; running the planner twice → no second row (unique key). Lifecycle: birthday flow enabled + yes + not holdout → `sendEmail` not called for the birthday, WhatsApp still sent; holdout → plain birthday email sent with the footer; consent `no` → no email. Sync: client flag `true → false` writes one `mindbody_no` row; `false → false` writes none.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; `npm test -- src/app/api/cron` all PASS.
- [ ] **Step 5:** Commit `feat(mailer): daily planner; birthday email hands over to the gift`.

---

### Task 13: Mailchimp nightly sync

**Files:**
- Create: `src/lib/mailer/mailchimp.ts`, `src/lib/mailer/mailchimp.test.ts`
- Create: `src/app/api/cron/mailer-sync/route.ts`, `src/app/api/cron/mailer-sync/route.test.ts`
- Modify: `src/lib/booking/mindbody.ts` (`UpdateClientData.SendPromotionalEmails?: boolean`)
- Modify: `vercel.json` (cron `/api/cron/mailer-sync` at `0 7 * * *`)

**Interfaces:**
- Produces:

```ts
export interface MailchimpConfig { apiKey: string; listId: string; dc: string }   // dc = text after the last '-' of the key
export function mailchimpConfig(): MailchimpConfig | null
export function subscriberHash(email: string): string                             // md5 of the lowercased email
export async function upsertMember(c: MailchimpConfig, m: { email: string; firstName: string | null; tags: string[] }): Promise<void>   // PUT /3.0/lists/{id}/members/{hash}, status_if_new 'subscribed', never changes an existing status
export async function setTags(c: MailchimpConfig, email: string, tags: Array<{ name: string; status: 'active' | 'inactive' }>): Promise<void>
export async function unsubscribeMember(c: MailchimpConfig, email: string): Promise<void>   // PATCH status 'unsubscribed'; 404 is fine
export async function changedMembers(c: MailchimpConfig, q: { sinceIso: string; status: 'subscribed' | 'unsubscribed' | 'cleaned' }): Promise<Array<{ email: string; status: string; changedAt: string }>>   // pages of 1000 via offset
```

Sync run (cursor `global.mailchimpSyncedAt`, first run = 30 days ago): (1) Mailchimp `unsubscribed` and `cleaned` since cursor → `no`/`mailchimp`; (2) Mailchimp `subscribed` since cursor → `yes`/`mailchimp` unless the address's latest site row is a newer `no`; (3) site `yes` rows since cursor (source ≠ `mailchimp`) → `upsertMember` with tag `cliente` when the address belongs to an `mb_clients` row; (4) site `no` rows since cursor (source ≠ `mailchimp`) → `unsubscribeMember`, and `updateClient({ Id, SendPromotionalEmails: false })` for each matching Mindbody client (skip source `mindbody_no`); (5) `email_offer_uses` since cursor for campaign codes, and Mindbody clients created since cursor whose email has a `yes`/`mailchimp` row → tag `booked`; a completed visit after that → tag `cliente`; (6) move the cursor to the run's start. Inert (200, `{ skipped: 'not configured' }`) without `MAILCHIMP_API_KEY` / `MAILCHIMP_LIST_ID`.

- [ ] **Step 1:** Tests with `fetch` mocked: `mailchimpConfig()` with key `abc-us21` → `dc 'us21'`; `subscriberHash(' Ana@Gmail.com ')` equals md5 of `ana@gmail.com`; sync: a Mailchimp unsubscribe yields a `no` row and a Mindbody update for the matching client; a site `no` from `unsubscribe` calls `unsubscribeMember`; a site `no` from `mindbody_no` does not call `updateClient`; a Mailchimp `subscribed` older than the site's latest `no` writes nothing; cursor saved.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(mailer): nightly Mailchimp sync`.

---

### Task 14: Admin page `/admin/correos`

**Files:**
- Create: `src/lib/mailer/stats.ts`, `src/lib/mailer/stats.test.ts`
- Create: `src/app/api/admin/mailer/route.ts`, `src/app/api/admin/mailer/route.test.ts`
- Create: `src/app/admin/correos/page.tsx`
- Modify: `src/components/admin/adminNav.ts` (entry "Correos", full admins only)

**Interfaces:**
- Consumes: `requireAdmin()` (`src/lib/auth/require-admin.ts`); Tasks 2, 5, 11, 12.
- Produces:

```ts
export interface FlowResult { flow: MailerFlow; sent: number; delivered: number; opened: number; clicked: number; booked: number; visited30: number; holdout: number; holdoutVisited30: number }
export function flowResults(i: { sends: Array<{ client_id: string; flow: MailerFlow; status: SendStatus; sent_at: string | null; created_at: string; offer_code: string | null; resend_id: string | null }>; events: Array<{ resend_id: string; type: string }>; uses: Array<{ code: string }>; completedVisits: Array<{ client_id: string; date: string }> }): FlowResult[]
```

`visited30` / `holdoutVisited30`: clients with a completed visit within 30 days after their row's `created_at` date; opened/clicked count distinct `resend_id`.
- API (all behind `requireAdmin`): `GET` → settings, today's queue counts, 7-day results, consent yes counts by source, paused state; `PUT { flow, enabled, offer }` (first enable of `winback` sets `winbackCatchupUntil`); `POST { action: 'test', flow }` → renders the flow's email with code `PRUEBA` and sends it to the signed-in admin's own email; `POST { action: 'pause' | 'resume' }`; `POST { action: 'lookup', email }` → latest consent; `POST { action: 'set_no', email }` → `no`/`admin`; `POST { action: 'campaign_code', code, offerName, weekdays, validUntil, promotionId }` → `email_offers` row `kind 'campaign', first_visit_only true`.
- Page tabs (spec §14): Flujos, Consentimiento, Arrocha (campaign code + its uses and visits), Resultados, pause/resume banner with the reason.

- [ ] **Step 1:** Tests: `flowResults` on a fixture of 10 sent (3 opened, 1 clicked, 2 with a use, 4 visited in 30 days) and 2 holdout (1 visited) → `{ sent: 10, opened: 3, clicked: 1, booked: 2, visited30: 4, holdout: 2, holdoutVisited30: 1 }`; API without admin → 401/403 and no write; `set_no` writes `{ status: 'no', source: 'admin' }`; first `winback` enable sets `winbackCatchupUntil` to today + 14, a second enable leaves it.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** In the browser pane (owner signs in himself; never his own Chrome): `/admin/correos` loads with every flow off; screenshot.
- [ ] **Step 6:** Commit `feat(mailer): admin page`.

---

### Task 15: Content pack for the owner

**Files:**
- Create: `docs/mailer/arrocha-invitacion.html` — the invitation for Arrocha's Klaviyo: inline-styled, 600 px, Mimosa photos by absolute URL from the live site, both spas, Google rating as shown on the site, one button to `{{MAILCHIMP_SIGNUP_URL}}?utm_source=arrocha&utm_medium=email&utm_campaign=invitacion`, a line "Beneficio para clientes Arrocha", no unsubscribe link of ours (Klaviyo adds Arrocha's).
- Create: `docs/mailer/mailchimp-bienvenida.md` — sign-up page copy (offer, first name + email, the unticked consent line, privacy link) and the three welcome emails (day 0, 4, 10) with subject, preheader, body, and the booking link `https://www.mimosaretreat.com/es/reservar?promotionId={{PROMO_ID}}&oferta={{CODIGO}}&utm_source=arrocha&utm_medium=email&utm_campaign=bienvenida-<n>`.
- Create: `docs/mailer/arrocha-segmentos.md` — the segments in order for Arrocha (spec §8.2, revised Dec 12) with the Klaviyo fields that define each one, as Klaviyo segment rules Arrocha's team can build: (1) list `Big spenders`; (2) segment `Recent customers` AND email consent subscribed; (3) segment `Engaged 90 days` AND (Historic Number Of Orders ≥ 1 OR Shopify tag in `Silver VIP`, `Gold VIP`, `Bronze VIP`, `Comprador Dermo`, `Mail_Dermo`) AND clicked an email in the last 90 days; (4) the same without the click condition; (5) `Engaged 90 days` AND clicked in 90 days; (6) the rest of `Engaged 90 days`. A line saying never to send to subscribers outside `Engaged 90 days`, and why (spec §8.2). Each group's size from spec §8.2. A note that Arrocha excludes nobody for Mimosa (Mimosa's booking check refuses the first-visit price to existing clients).
- Create: `docs/mailer/hoja-recepcion.md` — one page for the desks: what "Oferta email: … (CODE)" in a note means, apply it in Mindbody at checkout, never together with the 20% book-again discount, the QR at reception and what to say.

- [ ] **Step 1:** Write the four files (placeholders in `{{…}}` are for the owner).
- [ ] **Step 2:** Open `arrocha-invitacion.html` in the browser pane at 600 px and 375 px; screenshot both.
- [ ] **Step 3:** Commit `docs(mailer): Arrocha invitation, Mailchimp welcome copy, segments and desk sheet`.

---

### Task 16: Whole-branch check

- [ ] **Step 1:** `npm test` → all pass (report the count). `npx tsc --noEmit` → clean. `npm run lint` → no new errors.
- [ ] **Step 2:** `grep -rn "console\.\(log\|warn\|error\)" src/lib/mailer src/app/api/mailer src/app/api/cron/mailer-*` — no line prints an email address.
- [ ] **Step 3:** With all flows off and no mailer env vars, local dev: booking panel books as before (with and without `?oferta=`), `/api/cron/mailer-plan`, `/api/cron/mailer-send`, `/api/cron/mailer-sync` with the cron bearer answer 200 and send nothing.
- [ ] **Step 4:** Write the owner's to-do list into the final report: run `20261212_mailer.sql`; Resend subdomain DNS + webhook (events: delivered, opened, clicked, bounced, complained) + `RESEND_WEBHOOK_SECRET`; `MAILER_SECRET`, `MAILER_EMAIL_FROM`, `MAILER_REPLY_TO`, `MAILCHIMP_API_KEY`, `MAILCHIMP_LIST_ID` in Vercel; pick the gift and the Arrocha treatment and price; review copy; the release report before each flow goes on.
