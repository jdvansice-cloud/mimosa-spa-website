# Email mailer: decisions taken during the build

The design (`2026-12-12-email-mailer-design.md`) and the plan (`../plans/2026-12-12-email-mailer.md`) were approved by the owner. During the build, the controller settled every point they did not answer. Each decision is listed here with what it costs if it is wrong. They are in the order they were taken. "Owner" marks the ones that are his to confirm or act on.

## Before Task 1

| # | Decision | Cost if wrong |
|---|----------|---------------|
| R1 | The unsubscribe page records the "no" as soon as it is opened (spec §12 "one-click page"). | A link scanner that opens links could unsubscribe a few people. |
| R3 | With no `MAILER_SECRET`, the welcome, thanks and plain birthday emails go out exactly as today, without a footer link. The sender exits early and leaves its rows queued. | None. |
| R4 | Until `20261212_mailer.sql` runs, the site behaves exactly as today. Promotion readers never name `hidden` or `weekdays` in SQL; they filter in code. | None; it keeps the live site safe. |
| R5 | A link-only promotion's weekdays reach the date step through the path that loads the promotion in full. | None. |
| R6 | The planner selects birthdays the way the lifecycle cron does (`birth_md`). `selectBirthdayClients` does not exist. | None. |
| R7 | `duplicate_email`: the same address on several client records gets one email, for the lowest client id. `same_day`: a higher-priority flow already took the address that day. | None. |
| R8 | Second visit: exactly one completed visit and nothing booked ahead. Win-back: nothing booked ahead. The planner checks this; the sender does not check again. | A booking made between 9:20 and the send still gets the email. |
| R9 | Step values: birthday 1; second visit 1 (day 21) and 2 (day 28); win-back = the mark (60, 120 or 180). | None. |
| R10 | The sender reads the first name from `mb_clients` and the valid-until date from `email_offers`. | None. |
| R11 | Emails that are not offers carry the footer "Recibes este correo porque eres cliente de Mimosa Spa Retreat." | None. |
| R12 | `SendPromotionalEmails` is added to `MindbodyClientSummary` (`src/lib/booking/mindbody.ts`). | None. |
| R13 | Every new "no" that does not come from Mindbody is written back to Mindbody. A consent row is written only when it changes the latest answer, so no echo rows. | None. |
| R14 | Running the migration before deploying stays on the owner's release checklist. | None. |
| R15 | Subagent commits keep their own model's co-author line. | None. |

## During the tasks

| Task | Decision | Cost if wrong |
|------|----------|---------------|
| 9 | The reserve route checks the promotion's allowed weekdays itself, so a request made by hand for a Friday is refused. | None. |
| 11 | The sender also waits, rows kept queued, when the Resend key is missing. | None. |
| 11 | The offer name and valid-until date come from the offer row. A missing offer gives `no_offer`; a flow switched off after queueing gives `flow_off`. | A flow switched off and then on again does not resend those rows. |
| 11 | The 7-day safety pause counts only offer emails' own bounces and complaints. Rows are claimed before sending, so each is sent at most once. | A bounce wave on receipts is not caught by this pause. A crashed run can drop a few emails rather than send them twice. |
| 11 | Sending happens only between 9:00 and 18:59 Panama time. Rows more than 2 days old are skipped as `stale`. | After a pause of more than 2 days, rows are dropped, not sent late. |
| 11 | "Reanudar" records `resumedAt`, and the safety counts start no earlier than that. | Right after a resume the counts are small, so a pause comes later. |
| 11 | Rows the sender claimed but never marked count as sent in the limits and show as "posiblemente enviado". | None. |
| 12 | The limits also count queued rows. Nothing is planned while paused or not configured, and the plain birthday email then goes as today. The catch-up takes the most recent last visits first. | None. |
| 12 | A birthday is never dropped by the 3-day or 30-day limit. | A client can get a win-back up to 2 days before the birthday gift. |
| 12 | Mindbody's promotional-email box counts as a "no" only when a stored true changes to false. False is Mindbody's default here: 98% of records, and every new client. | A client who unticked the box before the first sync is not seen as a "no". The owner should check the box is not used as a real opt-out. |
| 13 | After the sync writes a "no" to Mindbody, it also stores the flag as false, so its own write is not read back as a desk change. | None. |
| 13 | The sync cursor moves only when every step succeeds; a failing step repeats nightly. | A stuck step repeats until it is fixed. |
| 13 | Placeholder addresses are left out of the Mindbody write-back. An address on more than 10 records is counted and logged by client ids, not written. | Those few addresses need the owner's hand. |
| 13 | A Mailchimp "subscribed" overturns a "no" from elsewhere only with form sign-up evidence and an opt-in time later than the "no". | A person re-added by hand in Mailchimp stays a "no" on the site. |
| 13 | A Mailchimp unsubscribe is treated like any other "no". | The owner cannot re-add an unsubscribed person by hand. |
| 14 | Branch-desk admins are refused from the Correos page and its API (full admins only). | None. |
| 14 | The full-admin check refuses when the admin's details cannot be read. | None. |
| 15 | The consent wording is the site's own line, not the shorter one in spec §8.3. | None. |
| 15 | Owner: the privacy page must name Mailchimp and Resend before the Mailchimp sign-up page goes live. | A consent page that names no email service. |
| 15 | Owner: no screen lets gerencia check a personal code on a phone booking; the desk sheet says to ask gerencia. Follow-up: a code lookup on /admin/correos. | A personal gift on a phone booking is applied on trust, or held until gerencia checks. |

## Final whole-branch review

| Decision | Cost if wrong |
|----------|---------------|
| A link-only promotion is booked only with an offer code that checks out and belongs to that promotion, in every booking path. This was the review's one Critical: the Arrocha price was open to anyone with the link. | None. |
| The unsubscribe token is encrypted (AES-256-GCM, key derived from `MAILER_SECRET`), so no address shows in request logs. No link has been sent yet. | Longer unsubscribe links. Never rotate `MAILER_SECRET`. |
| Filler birth dates are skipped by the gift and, on the owner's word (Dec 12), by the existing greeting too: one rule in `isFillerBirthDate`, used by `lib/booking/birthday-select` (an uncommitted fix found in the main checkout, folded in) and the planner. A date is a filler when it is the record's creation month-day in any year, or its year is at or after the creation year minus 3. Count, Dec 12: 741 of 1,626 birth dates share the creation day. The greeting also goes once per phone. | A real client who first came on their birthday gets no greeting and no gift. |
| Owner follow-up: an online reschedule drops the "Oferta email" note while the code stays used. For now the desk sheet says to read the replaced appointment's note. | The client loses the gift unless the desk reads the old note. |
| Owner: the existing public read rule on promotions also lists link-only ones. Not changed. | The Arrocha price is visible to anyone who queries for it; Arrocha's email shows it anyway. |
| An unset `CRON_SECRET` reads as "Bearer undefined", the same as the 10 existing crons. Follow-up: one site-wide fix. | None while production has the secret. |
| The fix wave changed three existing tests because the decisions changed the behaviour they asserted. | None. |
| Camila's link-only check lets a booking through when the promotions read fails, like her other checks. | A WhatsApp booking could carry a link-only title during an outage. |
| Owner follow-up: the old `/api/mindbody/book` route copies the browser's free-text notes and accepts a non-string promotion name, so it can carry a forged "Oferta email:" or "Promo:" line. This predates the build. The desk sheet says normal price unless gerencia agrees. | A forged note could talk a desk into a gift. |
| Accepted deviations: second visit is once per lifetime (`period '0'`); win-back's period is the last-visit date. | None. |
