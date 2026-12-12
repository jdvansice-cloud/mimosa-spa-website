# Mimosa mailer — design

Date: 2026-12-12. Status: for the owner's approval. Nothing is built.

Marks used below: **(owner)** = the owner decided it in conversation on 2026-12-12; **(my call)** = Claude's proposal, open to correction; everything else is a fact found in the code, the data or a vendor's page on 2026-12-12.

## 1. Why

Two problems.

1. **Clients don't come back.** 67% of clients visit once. 90-day return of new clients is about 17% (norm 30–40%). In November, 564 of 1,264 regular clients (3+ visits) had no visit in 60+ days. The daily lifecycle job already sends a birthday greeting, but with no offer, and nothing goes to lapsed clients.
2. **New clients.** Farmacias Arrocha's customers look like Mimosa's: 2,835 of Mimosa's 6,208 paying-client emails (about 46%) are on Arrocha's lists. The owner says Mimosa has Arrocha's permission to reach Arrocha's subscribers **(owner)**.

**Success** = more second visits, more lapsed clients back, and new clients from Arrocha's customers, each measured in visits — without ever risking the delivery of receipts, gift cards and booking emails.

## 2. What changed during the design (and why)

- First plan: import the Arrocha lists into the site and email them from Mimosa (approach A below, chosen by the owner).
- Then checked on the vendors' own pages: **Resend** (the site's email service) accepts only recipients who opted in to email from the sender, and lists "Consent the recipient gave to another company or platform" and "an existing business relationship on its own" as not consent; an account may be shut down without warning above 0.08% complaints or 4% bounces. **Mailchimp** forbids uploading or sending to "purchased, rented, third-party, co-reg, publicly available data, or partner lists of any kind". Mimosa's one Resend account also sends receipts, gift cards and booking emails.
- So: **Arrocha sends the invitation itself**, from its own Klaviyo, to its own subscribers. People who want Mimosa's emails sign up on a **Mailchimp** page in the owner's account; Mailchimp sends them the welcome series **(owner, "In Mailchimp")**. Mimosa never imports Arrocha's list.
- And Mimosa's own clients get offer emails **only after they say yes** (section 6) **(my call, following Resend's rule)**.

## 3. Goals, non-goals, anti-goals

**Goals**
- Offer emails to Mimosa's own clients who said yes: birthday gift, second visit, win-back (site, Resend).
- A way for clients to say yes: on the site, in the portal, and at the desk.
- The Arrocha invitation: an email for Arrocha to send, a Mailchimp sign-up page, a Mailchimp welcome series with a first-visit offer, and the code that makes the offer work at booking.
- A monthly newsletter, in Mailchimp, to everyone who said yes **(my call)**.
- Results per email and per flow, including a comparison group for the site's flows.

**Non-goals (v1)**
- WhatsApp changes. The birthday / welcome / first-visit WhatsApp messages stay as they are.
- Any import, upload or storage of Arrocha's customer lists, in the site or in Mailchimp.
- Online application of offers at checkout (online payment for services is off; section 4).
- A newsletter editor on the site (Mailchimp's editor does that).

**Anti-goals** (failure even if it "works")
- Anything that puts the Resend account, and with it receipts, gift cards and booking emails, at risk.
- Emailing an offer to anyone who did not say yes to Mimosa, or who unsubscribed in either system.
- Sharing Mimosa's client list with Arrocha (it would need those clients' consent).
- Offers that stack with the existing 20% "book again today" discount.

## 4. Facts the design rests on

**Email today**
- `src/lib/email/resend.ts`: `sendEmail()` posts one email to Resend's `/emails` API with a `kind` that picks the sender (`compras@`, `citas@`, `regalos@`, `hola@` on `mimosaretreat.com`). No extra headers, no batch call, no Resend webhook route.
- `src/app/api/cron/lifecycle/route.ts` (daily 14:00 UTC = 9:00 Panama): syncs Mindbody clients into `mb_clients` (email, phone, birth_date), then sends welcome, first-visit thanks and birthday by WhatsApp (WATI) and email (`hola@`). Once-only ledger `lifecycle_notifications` (one row per client/kind/year for both channels). Templates in `src/lib/email/templates/lifecycle.ts`, layout helpers `shell` / `button` in `templates/booking.ts`. No unsubscribe link anywhere.
- The site's sign-up (`addClient` in `src/app/api/mindbody/auth/route.ts`) asks no marketing consent. The privacy text (`src/content/legal.ts`) promises promotions only with the client's acceptance.
- Mindbody's client record carries `SendPromotionalEmails`; the `MindbodyClient` type omits it and `mb_clients` does not store it. Mindbody may set it on by default, so a "true" there is not proof of a yes.

**Visits**
- `mb_appointments` (KPI cache, synced by `/api/cron/sync-kpis` at :30 past each hour 12:00–02:00 UTC): id, start/end, status (Booked, Confirmed, Arrived, Completed, NoShow, Cancelled, LateCancelled…), location, `client_id`, `session_type_id`, `first_appointment`. The cache starts 2024-07-02.
- Sale times in the KPI cache carry the spa's date with a UTC time of day (`src/lib/kpis/saleTime.ts`); use dates, not hours.
- About 3,560 Mindbody records carry placeholder emails like `editar.correo@hotmail.com`; phone `6000-0000`; placeholder birth dates (handled by `selectBirthdayClients`).

**Booking and offers**
- Online payment for services is off (`checkout_settings.services_enabled = false`): every booking is paid at the spa; promotions are always paid at the spa (`paymentChoices`).
- `/reservar` reads `?promo=` (online checkout code), `?promotionId=`, `?serviceId=`, `?couples=1`, `?gc=SERIAL` (written into the appointment note). `buildAppointmentNotes()` (`src/lib/booking/notes.ts`) joins parts with `' | '`; Camila mirrors the format; the couples part stays last.
- `promotions`: title, Mindbody service ids, price, valid_from/valid_until, is_active. No weekday rule, no "hidden" flag, no "new clients only" rule.
- Booking needs sign-in (WhatsApp code), so the booking client's Mindbody id is known.
- The add-on step is switched off (`addonsStep: false` in `src/lib/nav.ts`).
- `src/lib/track.ts` captures `utm_source / utm_medium / utm_campaign` first-touch per session into `web_events`.

**Owner's standing rules**
- Server logs name a person by Mindbody id only, never email or phone.
- Before any release: report site bookings since the last release vs the same hours before, the booking funnel and live errors.
- Migrations are run by hand by the owner in the Supabase SQL editor.

**Vendor rules and prices (checked 2026-12-12)**
- Resend: opt-in to the sender only; complaints under 0.08% and bounces under 4%; visible unsubscribe link plus `List-Unsubscribe` and `List-Unsubscribe-Post` headers on any `/emails` newsletter; no second account to get around limits. Per-email prices: Pro $20/50k or $35/100k a month.
- Mailchimp: evidence of opt-in for every marketing email; no partner or third-party lists; must use Mailchimp's own unsubscribe.

**The Arrocha data** (in `~/Downloads`, never committed, never uploaded): Shopify export `Export_2026-12-11_122502/` and Klaviyo exports "Active profiles (Email)" and "Big spenders", 999,285 distinct emails. Share already Mimosa clients by Arrocha group (list average 0.28%): Silver VIP 4.0%, online spend $500+ 3.7%, Gold VIP 3.5%, Bronze VIP 3.1%, spend $150–500 2.6%, 4+ orders 2.3%, dermocosmetics buyers 1.8%, street address on file 1.3%, Panama City 0.75%, no city 0.12%. Location is IP-based: Panama City vs elsewhere only.

## 5. Approaches

| | How | Trade-off |
|---|---|---|
| **A. Built into the site (chosen, owner)** | The site decides who gets what from its Mindbody mirror and bookings, queues and sends through Resend from a separate subdomain, handles unsubscribes, bounces and results. | More to build; no visual editor |
| B. Resend Broadcasts | Contacts copied into Resend; emails in its editor. | Visit timing still needs daily data pushes |
| C. Mix | Client flows in the site, newsletters elsewhere. | Two places for results and unsubscribes |

A stays for Mimosa's own clients. For the Arrocha part the vendors' rules (section 2) removed every option where Mimosa sends to Arrocha's list; the owner chose Mailchimp for the people who sign up. The monthly newsletter moves to Mailchimp too **(my call)**, because the editor and audience are already there; the site keeps the visit-based flows, which need Mindbody data. The two systems share one "no" (section 9).

## 6. Saying yes (consent)

A client receives Mimosa's offer emails only with a recorded yes **(my call)**. Ways to say yes:
- **Site sign-in** (WhatsApp code / new client form): an unticked box "Quiero recibir ofertas y novedades de Mimosa por correo".
- **Client portal** profile: the same switch, on or off at any time.
- **At the desk**: a QR code / short link at reception opening a one-tap page for the signed-in or phone-verified client **(my call)**; staff do not tick boxes for clients.
- **Mailchimp sign-up page** (Arrocha invitation or anywhere else): Mailchimp's own opt-in.

Rules:
- Every yes is stored with when, where, and the wording shown.
- Mindbody's `SendPromotionalEmails` is never a yes, and **only a switch from on to off counts as a no** (revised during the build, Dec 12: a read-only count found the box off on 98% of client records and on every client created in the last 30 days, so off is Mindbody's default here, not a client's answer; treating it as "never email" would block nearly everyone, including every yes given on the site). A "no" in Mimosa's records is written back to Mindbody **(my call)**.
- Not affected: receipts, booking emails, gift cards, and today's welcome / first-visit thanks / plain birthday greeting (no offer). They stay as they are, gain the unsubscribe link, and respect a "no".

## 7. The site's flows (Mimosa's own clients, with a yes)

Offers follow **the mix (owner)**: own clients get a **weekday gift** (Monday to Thursday); which gift and how long it is valid are set in the admin, none chosen yet. A gift that adds time is booked as what the client gets: the email link opens the 90-minute treatment and the desk charges the 60-minute price; add-on gifts wait until the add-on step is on **(my call)**.

| # | Flow | Who | When | Emails | Stops when |
|---|---|---|---|---|---|
| 1 | Birthday gift | Clients with a real birth date | On the birthday, 9:00 Panama | 1 (gift valid 30 days, my call) | — |
| 2 | Second visit | First completed visit 21 days ago, no future appointment | Day 21, reminder day 28 | 2 | They book |
| 3 | Win-back | Last completed visit 60, 120 or 180 days ago, no future appointment | At each mark | up to 3 | They book |

- **At launch** (my call): win-back also reaches clients already 60–540 days out, spread over the first two weeks.
- **Comparison group** (my call): 10% of each flow's audience, chosen once per person and flow, gets no offer email; the birthday group still gets today's plain greeting, so the comparison measures the offer.
- **Limits** (my call): at most one offer email per person every 3 days and 4 per 30 days; on a clash birthday wins, then second visit, then win-back. Sent 9:00–19:00 Panama.
- **Every email** carries "Darme de baja", `List-Unsubscribe` + `List-Unsubscribe-Post`, business name and address, and why the person gets it.
- No offer combines with the 20% book-again discount or another email offer.

## 8. The Arrocha invitation (Arrocha's Klaviyo + the owner's Mailchimp)

1. **Mimosa writes the invitation email** (Spanish, Mimosa's photos, both spas, Google rating) for Arrocha to send from its Klaviyo, as an Arrocha benefit. Arrocha's team sends it; Mimosa never receives the list.
2. **Who Arrocha sends it to** (our suggested segments, in this order; revised Dec 12 with Arrocha's Klaviyo engagement segments, counts are subscribed contacts who are not Mimosa clients): the "Big spenders" list (214); "Recent customers" who are subscribed (1,162); "Engaged 90 days" contacts who bought online or carry a VIP / dermo tag (Silver / Gold / Bronze VIP, Comprador Dermo, Mail_Dermo), those who clicked first (1,881), then the rest of them (15,573); then, only if those bring bookings, "Engaged 90 days" clickers with no purchase (11,946), and last the other engaged contacts (155,487). **Never the 587,548 subscribers with no engagement in 90 days**: they are 4.6 times less likely to look like a Mimosa client (0.18% against 0.82%) and would hurt Arrocha's sending reputation. Opens are inflated by Apple's privacy feature (91% of "engaged" contacts opened but never clicked), so clicks rank higher than opens. Who and when is Arrocha's to run, on Arrocha's consent.
3. **The button** opens a **Mailchimp sign-up page** in the owner's account: the first-visit offer, first name and email, an unticked "Quiero recibir correos de Mimosa" box (required to receive the offer by email), and links to the privacy text.
4. **Mailchimp welcome series** (automation, 3 emails, my call on timing): day 0 welcome + offer code and booking link; day 4 what to book and both spas; day 10 last reminder before the offer ends. Stops when the contact is tagged "booked" (section 9).
5. **The offer**: a first-visit price, Monday to Thursday, on one treatment (owner chooses which and the price). Booking link `/reservar?promotionId=<link-only promotion>&oferta=<CODE>&utm_source=arrocha&utm_medium=email&utm_campaign=bienvenida-<step>`. One campaign code (my call; Mailchimp can't mint personal codes without extra build); the site checks it at booking (section 10).
6. **Mimosa's existing clients** may receive Arrocha's email (Arrocha can't exclude them without our client list, which we don't share). The booking check refuses the first-visit price to anyone with an earlier completed visit and says so before they confirm.

## 9. Keeping the two systems in step

A nightly job on the site, using Mailchimp's API with a key in Vercel env **(my call)**:
- **Mimosa clients with a yes → Mailchimp audience**, tagged `cliente` (first name, email; nothing else), so the monthly newsletter reaches them.
- **Unsubscribes and cleaned (bounced) addresses in Mailchimp → the site's "no" list**, and the reverse: a "no" on the site unsubscribes the person in Mailchimp.
- **Booked**: when a Mailchimp contact's email or the campaign code turns up on a booking, the contact is tagged `booked` (ends the welcome series) and, once the visit is completed, `cliente`.

## 10. The offer at the spa

Online payment is off, so the desk honours every offer from the appointment note.
- The booking panel keeps `?oferta=CODE` like `?gc=`.
- At booking the site checks: the code exists and is active, it is not past its end date, the appointment falls on an allowed weekday, it has not been used by this client before, and — for the Arrocha first-visit price — the signed-in client has no earlier completed visit. Only then it adds `Oferta email: <offer name> (<CODE>)` to the note, before the couples part. If a check fails, the panel says why before the client confirms ("Tu regalo aplica de lunes a jueves").
- For the site's own flows the code is personal, one per email (e.g. `M7K2QX`), so each booking traces back to its email **(my call)**.
- `promotions` gains `hidden` (link-only, never listed) and `weekdays` (allowed days); the date step offers only those days for such a promotion.
- A one-page staff sheet explains the note (same style as the December 5 sheets).

## 11. Data (site)

One migration, run by hand; RLS on, no policies (service role only), like the lifecycle tables.
- `email_consents` — `email` (lowercased), `client_id`, `status` ('yes' | 'no'), `source` ('signin' | 'portal' | 'desk_qr' | 'mailchimp' | 'mindbody_no' | 'unsubscribe'), `wording`, `at`. Latest row per email wins.
- `email_sends` — queue and record: `id`, `email`, `client_id`, `flow`, `step`, `offer_code`, `holdout`, `status` ('queued' | 'sent' | 'failed' | 'skipped' | 'holdout'), `skip_reason`, `resend_id`, `scheduled_for`, `sent_at`. Unique per (client, flow, step, period).
- `email_events` — from Resend's webhook: `resend_id`, `type` (delivered, opened, clicked, bounced, complained), `at`, `url`.
- `email_offers` — codes: `code`, `flow` or campaign, `offer_name`, `weekdays`, `valid_until`, `first_visit_only`, `promotion_id`, `client_id` (personal codes), `used_at`, `appointment_id`.
- `mailer_settings` — per flow: `enabled`, offer fields; global: paused flag and reason.
- `mb_clients` gains `promo_email_ok` (from Mindbody; only "false" is acted on).

## 12. Sending (site)

- **Sender**: a new Resend subdomain, e.g. `Mimosa Spa Retreat <hola@novedades.mimosaretreat.com>` **(my call on the name)**, replies to the address the owner names. Receipts, booking and gift card emails stay on `mimosaretreat.com`.
- **Planner** (daily, after the lifecycle sync) picks each flow's recipients and writes `email_sends` (holdout rows included). **Sender** (every 10 minutes, 9:00–19:00) sends queued rows through Resend's batch API.
- **Safety**: volumes are small (only clients with a yes), but the sender pauses all offer emails by itself when the last 7 days pass 0.05% complaints (at least 2) or 3% bounces, below Resend's 0.08% / 4%; the admin shows why; the owner resumes.
- **Resend webhook** (new route, signature checked): bounces and complaints become a "no" at once; opens and clicks go to `email_events`.
- **Unsubscribe**: signed link → one-click page "Te diste de baja" (no sign-in) and the one-click POST endpoint; effective immediately, mirrored to Mailchimp and Mindbody.
- `sendEmail()` gains optional headers and a batch variant; existing callers unchanged.

## 13. Measuring

- Site flows: sent, delivered, opened, clicked, unsubscribed, bookings with the code, completed visits within 30 days, and the visit rate of the sent group vs the comparison group over the same window.
- Arrocha: Arrocha's send numbers (from Arrocha), Mailchimp sign-ups and opens, bookings carrying the campaign code, first completed visits and their spend (`mb_sales`).
- Consent: yes count by source per week.
- Shown on the admin page; the owner's release report applies before each flow is switched on.

## 14. Admin

New page `/admin/correos`, full admins only: **Flujos** (on/off, offer fields, preview, "send a test to me", last 7 days), **Consentimiento** (yes count by source, look up an email, set a no), **Arrocha** (campaign code, its bookings and visits, Mailchimp sign-ups), **Resultados**, and pause/resume.

## 15. Rollout

1. Owner: Resend subdomain DNS records; Mailchimp API key into Vercel; choose the gift, the Arrocha treatment and price.
2. Release with every flow off; owner runs the migration. Consent boxes and the desk QR go live first, so yeses start building.
3. Owner sets up the Mailchimp sign-up page and welcome series (Claude drafts the copy; can build them through the Mailchimp connector if it is signed in).
4. Owner hands Arrocha the invitation email and segment list; Arrocha sends.
5. Site flows switched on one by one as the yes list grows, each after the release report.
6. After Arrocha has its segment list, delete the Arrocha CSVs from `~/Downloads` **(my call)**: Mimosa has no further use for them.

## 16. Left to the builder

Template HTML and Spanish copy (owner reviews before any flow goes on), exact table and column names, cron cadence within the rules above, the Mailchimp API calls, test structure, admin layout.

## 17. Open

- Does Mimosa send any marketing email from Mindbody itself today? If yes, the 3-day limit can't be kept by the site alone. Assumed no until the owner says otherwise.
