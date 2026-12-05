# Every Card at Both Spas, and Spa Pick-up — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Both spa desks can find, open and print any gift card, and a buyer can pay online and pick up a free physical card that the chosen spa prepares, announces and hands over.

**Architecture:** Part A relaxes the read side of the gift card admin APIs through one pure access function and leaves writes own-branch. Part B adds `pickup` as a delivery method carried from the bag to the card's `gc_orders` row, where timestamps record the state; a "Por entregar" screen works those rows. Part B sits behind a shop setting so the code can ship before the hand-run migration.

**Tech Stack:** Next.js 16 App Router, TypeScript, Supabase (service key in admin routes), vitest (no DOM), Resend emails, QZ Tray label printing.

**Spec:** `docs/superpowers/specs/2026-12-05-all-cards-and-spa-pickup-design.md`

## Global Constraints

- Tests are vitest, `src/**/*.test.ts`, no DOM, written first and seen failing.
- `node_modules/`, `.next/` and `tsconfig.tsbuildinfo` are tracked: `git add` by path only; `git restore tsconfig.tsbuildinfo` after `tsc`. Never `npm ... --omit=dev`.
- Work on a branch off `feat/wati-ai-receptionist`. No push, merge or deploy without the owner's word.
- Before reporting any task: `npm test`, `npx tsc --noEmit`, `npx eslint .`.
- Nothing runs against the live database, Mindbody or Tilopay. Pick-up makes no Mindbody call. Never re-post or look up a Mindbody gift card sale with unknown outcome.
- The migration is tested on PGlite in the scratchpad and run by the owner by hand.
- Screen wording is Spanish; "Origen", never "registrada en"; nothing on a Costa del Este screen says where a sale is recorded.
- A branch desk never edits, voids or deletes a card that is not its own. The one exception is the four print options of a pick-up card assigned to its branch, until delivered.
- Price, Mindbody sale and its branch are untouched. Privilege cards are out. No delivery date and no WhatsApp for pick-up.

## Review Focus

1. A desk types a search while the origin filter is on its own branch: the card of the other branch or of Online must still be found.
2. A purchase with two pick-up cards and a partial refund: both cards must show "Con reembolso: consultar a la gerencia" and refuse the desk's buttons.
3. The code is live and the migration is not: checkout, "Emitidas" and the cron must work exactly as before, and pick-up must not be offered.
4. A buyer's browser sends `deliveryMethod: 'pickup'` with a branch id that is the shop's own series, inactive, or made up: refused, nothing stored.
5. "Marcar lista" pressed twice, or while the ready email fails: one email at most, state changes, row says "aviso no enviado".

---

## Part A — every card at both spas (no database change, releasable alone)

### Task A1: who may do what on a card

**Files:**
- Create: `src/lib/giftcards/cardAccess.ts`, `src/lib/giftcards/cardAccess.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CardAction = 'view' | 'print' | 'sync' | 'resend' | 'edit' | 'void' | 'delete' | 'mark_sold' | 'print_options'
  export interface CardRef { gift_card_serial_config_id: string | null; pickup_config_id?: string | null; pickup_delivered_at?: string | null }
  export function mayDoCardAction(ctx: { locationConfigId: string | null }, card: CardRef, action: CardAction): boolean
  ```

- [ ] **Step 1: failing tests.** A full admin (`locationConfigId: null`): every action true. A desk on its own card: every action true. A desk on another series' card or one with a null series: `view`, `print`, `sync`, `resend` true; `edit`, `void`, `delete`, `mark_sold` false. `print_options`: true for own card; for a foreign card true only when `pickup_config_id === ctx.locationConfigId` and `pickup_delivered_at` is null.
- [ ] **Step 2:** run `npx vitest run src/lib/giftcards/cardAccess.test.ts`, see it fail on the missing module.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run, pass. **Step 5:** commit.

### Task A2: the list shows every origin

**Files:**
- Modify: `src/app/api/admin/giftcards/issued/route.ts` (the `applyFilters` branch filter, ~line 50), its `route.test.ts` (create if absent, using `src/lib/testing/fakeSupabase.ts`)
- Modify: `src/app/admin/giftcards/issued/page.tsx`

**Interfaces:**
- Produces: `GET /api/admin/giftcards/issued?origin=<configId>|all` (replaces `configId`, which is kept as an alias); each row gains `origin: string` (the series' branch name, or `Online` when the series is `gc_shop_settings.serial_config_id`); the response gains `origins: { id: string; label: string }[]` and `ownOrigin: string | null`.

- [ ] **Step 1: failing tests.** As the desk of `cfg-cde` with cards on `cfg-cde`, `cfg-sf` and the shop series: no `origin` → only its own; `origin=all` → all three, each with the right `origin` label; `origin=cfg-sf` → that one; `q=<serial of the online card>` with no `origin` → found (Review Focus 1); `q` with `origin=cfg-sf` → searched within it.
- [ ] **Step 2:** fail. **Step 3:** implement: the desk's default filter is its own series unless `origin` is given or `q` is non-empty. **Step 4:** pass.
- [ ] **Step 5: page.** An "Origen" select fed by `origins` (first option "Todas"), preselected to `ownOrigin`; an "Origen" column. The full-admin branch select becomes this one.
- [ ] **Step 6:** commit.

### Task A3: open and print any card, write only your own

**Files:**
- Modify: `src/app/api/admin/giftcards/issued/[id]/route.ts` (GET ~line 29, PATCH ~line 104, DELETE/void if present), its test
- Modify: `src/app/admin/giftcards/issued/[id]/page.tsx`, `.../[id]/print/page.tsx`, `src/app/admin/giftcards/orders/page.tsx:149` (stale comment)

**Interfaces:**
- Consumes: `mayDoCardAction` (A1).
- Produces: GET answers any staff and adds `may: Record<CardAction, boolean>` and `origin: string`.

- [ ] **Step 1: failing tests.** Desk of `cfg-cde`, card of `cfg-sf`: GET 200 with `may.edit === false`, `may.print === true`; PATCH with a `buyer_name` → 403 and the row unchanged; same for void/delete. Own card: unchanged behaviour. `POST issued/[id]/sync` by that desk on the foreign card → not refused (pins that the balance refresh stays open to both desks).
- [ ] **Step 2:** fail. **Step 3:** implement with `mayDoCardAction`. **Step 4:** pass.
- [ ] **Step 5: pages.** Buttons render from `may`; a foreign card shows the line "Tarjeta de otra sede: solo consulta" and its "Origen". The print page prints for any card.
- [ ] **Step 6:** commit.

### Task A4: resend an online card's email from the card page

**Files:**
- Modify: `src/app/api/admin/giftcards/orders/[id]/route.ts`, its `route.test.ts`
- Modify: `src/lib/giftcards/onlineSalesAccess.ts` + test (comment only: `resend` is also reachable by any gift card staff through the route below)
- Modify: `src/app/api/admin/giftcards/issued/[id]/route.ts` (GET adds `onlineOrder: { id: string; scheduled_send_at: string | null; email_sent_at: string | null } | null`), `src/app/admin/giftcards/issued/[id]/page.tsx`

**Interfaces:**
- Produces: `POST /api/admin/giftcards/orders/[id] { action: 'resend' }` skips `onlineSalesGate` for this one action (any `getGiftCardAdminContext`), and answers 409 `{ error: 'Este regalo está programado para el <fecha>. Todavía no se ha enviado.' }` when `scheduled_send_at` is in the future and `email_sent_at` is null **and the caller's `onlineSalesScope` access is `none`**.

- [ ] **Step 1: failing tests.** Desk of `cfg-cde` (access `none`): `resend` on a sent card → 200 and delivery re-run; on a card scheduled for tomorrow and unsent → 409, `email_sent_at` untouched; `retry_mindbody` → 403 as today. San Francisco desk and full admin: unchanged.
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** pass.
- [ ] **Step 5: page.** "Reenviar correo" on a card with `onlineOrder`, hidden when scheduled and unsent.
- [ ] **Step 6:** commit. Then the full three checks; Part A is releasable here.

---

## Part B — pick-up at a spa

### Task B1: the migration

**Files:**
- Create: `supabase/migrations/20261206_gc_pickup.sql`, `supabase/checks/gc_pickup.sql`
- Test: a PGlite script in the scratchpad (see memory note "Local Postgres for migrations"); not committed

- [ ] **Step 1:** write the SQL, all `IF NOT EXISTS`, re-runnable:
  - `order_items`: drop and re-add the `gc_delivery_method` check as `IN ('email','whatsapp','self','pickup')`; `gc_pickup_config_id uuid references gift_card_serial_config(id)`.
  - `gc_orders`: `pickup_config_id uuid references gift_card_serial_config(id)`, `pickup_ready_at timestamptz`, `pickup_ready_by text`, `pickup_ready_notified_at timestamptz`, `pickup_delivered_at timestamptz`, `pickup_delivered_by text`, `pickup_delivered_to text`; partial index on `(pickup_config_id) where pickup_config_id is not null and pickup_delivered_at is null`.
  - `gift_card_serial_config`: `pickup_notify_email text`.
  - `gc_shop_settings`: `pickup_enabled boolean not null default false`.
- [ ] **Step 2:** on PGlite with the prior schema: run twice without error; an `order_items` row with `'pickup'` is accepted and `'courier'` refused; no new policy exists for `anon` or `authenticated` on the new columns' tables beyond what was there.
- [ ] **Step 3:** `supabase/checks/gc_pickup.sql`: read-only, lists the new columns and whether each exists. Commit both files.

### Task B2: `pickup` in the delivery rules

**Files:**
- Modify: `src/lib/giftshop/delivery.ts`, `src/lib/giftshop/delivery.test.ts`

**Interfaces:**
- Produces: `DeliveryMethod = 'email' | 'whatsapp' | 'self' | 'pickup'`; `DeliveryInput.pickupConfigId?: unknown`; `DeliveryResolved.pickupConfigId: string | null`; `resolveDelivery(input, opts?: { pickupBranches?: readonly string[] })`; `lineDelivery` accepts `gc_delivery_method: 'pickup'` and returns both flags false and `scheduled_send_at: null` whatever `gc_delivery_date` says.

- [ ] **Step 1: failing tests.** `pickup` with an id in `pickupBranches` → ok, no recipient contact, `allowSchedule: false`, `pickupConfigId` set. `pickup` with an id not in the list, with no id, or with `pickupBranches` empty or absent → `{ ok: false, error: 'Elige el spa donde se recoge la tarjeta' }` (Review Focus 4). Other methods → `pickupConfigId: null`.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** commit.

### Task B3: which spas offer pick-up

**Files:**
- Create: `src/lib/giftshop/pickupBranches.ts`, test
- Modify: `src/lib/giftshop/data.ts` (public shop settings include `pickupBranches`), `src/app/api/admin/giftcards/shop/route.ts` + `src/app/admin/giftcards/shop` page (the "Recoger en el spa activo" switch), `src/app/api/admin/giftcards/config/[id]/route.ts` + config page (`pickup_notify_email`, full admins only)

**Interfaces:**
- Produces: `async function pickupBranches(supabase): Promise<{ id: string; name: string }[]>`: the active rows of `gift_card_serial_config` except `gc_shop_settings.serial_config_id`, and `[]` when `pickup_enabled` is not true **or when the read errors or the column does not exist** (Review Focus 3).

- [ ] **Step 1: failing tests.** Enabled with two branches and the shop series → the two branches. Disabled → `[]`. `readFails` on `gc_shop_settings` → `[]`. A settings row without `pickup_enabled` → `[]`.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** settings switch and the notify field; tests for the two admin routes (a branch desk cannot set either). Commit.

### Task B4: carry the choice from the bag to the card

**Files:**
- Modify: `src/lib/bag/store.ts`, `src/lib/bag/checkoutPayload.ts`, `src/app/api/checkout/route.ts` (~line 369), `src/app/api/giftcards/checkout/route.ts`, `src/lib/orders/giftCardItems.ts` (~265, ~314–350), `src/lib/orders/pipeline.ts` (~93–99, ~854), `src/lib/orders/types.ts`, with their tests

**Interfaces:**
- Consumes: `resolveDelivery(..., { pickupBranches })` (B2), `pickupBranches()` (B3).
- Produces: bag line field `gcPickupConfigId?: string`; `order_items.gc_pickup_config_id`; `gc_orders.pickup_config_id` set when the method is `pickup`, with `delivery_email` and `delivery_whatsapp` false and `scheduled_send_at` null.

- [ ] **Step 1: failing tests** in the existing checkout and pipeline tests (`orderPipelineWorld`): a bag with one pick-up card for `cfg-cde` and one email card → the paid order produces two `gc_orders`, the first with `pickup_config_id: 'cfg-cde'` and no recipient email sent, the second unchanged; the Mindbody sale calls are identical to a non-pick-up order (same branch, same amounts). Checkout with `pickup` while `pickupBranches()` is `[]` → 400 and no order row. A write of `gc_pickup_config_id` is omitted from the insert when the method is not `pickup` (so pre-migration inserts keep working).
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** commit.

### Task B5: the buyer's side

**Files:**
- Modify: `src/components/giftshop/GiftShopClient.tsx` (~545 delivery options), the treatment and promotion card builders that share the picker, `src/components/bag/BagDrawer.tsx`, `src/lib/giftshop/recap.ts`, `src/lib/giftshop/thankYouCards.ts`, `src/app/[locale]/checkout/gracias/page.tsx`, `src/lib/orders/orderReceipt.ts`, `src/lib/giftshop/fulfillment.ts` (~835–917 staff notice), `messages/es.json`, `messages/en.json`, tests of `recap`, `thankYouCards`, `orderReceipt`

**Interfaces:**
- Produces: option "Recoger en el spa" shown only when the public settings' `pickupBranches` is non-empty, with a required branch select and the line "Tarjeta física con su estuche, sin costo. El spa te avisa por correo cuando esté lista." Recap, thank-you and receipt line: "Para recoger en {sede}: te avisaremos por correo cuando esté lista." Staff notice gains "Para recoger en {sede}"; a second notice goes to that branch's `pickup_notify_email` when set.

- [ ] **Step 1: failing tests** for the three text builders (pick-up card → the line with the branch name; the digital link still present in the receipt) and for the notice (branch address set → one extra email to it; unset → none; the extra email failing does not fail fulfilment).
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** UI; date field hidden for pick-up; PrivilegeBuy untouched. **Step 6:** commit.

### Task B6: the state of a pick-up and who may move it

**Files:**
- Create: `src/lib/giftshop/pickup.ts`, test

**Interfaces:**
- Produces:
  ```ts
  export type PickupState = 'por_preparar' | 'lista' | 'entregada'
  export interface PickupRow { pickup_config_id: string | null; pickup_ready_at: string | null; pickup_delivered_at: string | null; order_status: string; refunded: boolean }
  export function pickupState(r: PickupRow): PickupState
  export type PickupAction = 'ready' | 'delivered' | 'undo' | 'resend_notice' | 'print_options'
  export function mayDoPickupAction(ctx: { locationConfigId: string | null }, r: PickupRow, action: PickupAction): boolean
  export function isStale(r: PickupRow & { paid_at: string }, now: Date): boolean  // por_preparar for more than 3 days
  ```
- [ ] **Step 1: failing tests.** State from the timestamps. A desk acts only on its own branch's rows; a full admin on any. `refunded: true` → every action false for a desk, true for a full admin (Review Focus 2). `delivered` needs state `lista`; `ready` needs `por_preparar`; `undo` needs `lista` or `entregada`; `print_options` false once `entregada`. `isStale` at 3 days minus a minute false, plus a minute true.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** commit.

### Task B7: the pick-up API and the ready email

**Files:**
- Create: `src/app/api/admin/giftcards/pickups/route.ts` (GET), `src/app/api/admin/giftcards/pickups/[id]/route.ts` (POST), tests for both, `src/lib/email/pickupReady.ts` + test
- Modify: `src/app/api/admin/giftcards/issued/[id]/route.ts` (PATCH accepts only the four `print_*` fields when `mayDoCardAction(..., 'print_options')` is the caller's only right)

**Interfaces:**
- Consumes: B6, A1.
- Produces: `GET /api/admin/giftcards/pickups?branch=&state=` → `{ rows, pending: number }`, a desk forced to its own branch; only rows with `pickup_config_id` and `gift_card_id` set (paid and issued); each row carries `refunded`, true when the purchase the card belongs to has `orders.status = 'refunded'` or any refund recorded on its payments (partial included); a missing `pickup_config_id` column answers `{ rows: [], pending: 0 }` (Review Focus 3). `POST .../[id] { action, deliveredTo? }`:
  - `ready`: guarded update `pickup_ready_at is null`; then, only if `pickup_ready_notified_at is null`, send the email and set it. Email failure → 200 `{ ok: true, noticeSent: false }` (Review Focus 5).
  - `delivered`: guarded on `pickup_delivered_at is null`; stores `pickup_delivered_by` (staff email) and `pickup_delivered_to` (trimmed, ≤120 chars, optional).
  - `undo`: `entregada` → clears the three delivered fields; `lista` → clears `pickup_ready_at`/`pickup_ready_by`, keeps `pickup_ready_notified_at`.
  - `resend_notice`: sends again whatever `pickup_ready_notified_at` says, only in state `lista`.
  - `sendPickupReadyEmail({ to, buyerName, branchName, branchAddress, branchHours, orderNumber, locale })` (address and hours from the site's existing location data, not typed again), subject "Tu gift card está lista para recoger en {sede}" / "Your gift card is ready for pick-up at {sede}".
- [ ] **Step 1: failing tests**: each action's happy path; `ready` twice → one email; email throws → state `lista`, `noticeSent: false`, `pickup_ready_notified_at` null; desk of the other branch → 403, row unchanged; refunded purchase → 403 for a desk, 200 for a full admin; PATCH of `print_amount` by the pick-up branch on an MO card → 200, PATCH of `buyer_name` by it → 403, PATCH of `print_amount` after delivery → 403.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5:** commit.

### Task B8: the "Por entregar" screen

**Files:**
- Create: `src/app/admin/giftcards/pickups/page.tsx`
- Modify: `src/components/admin/adminNav.ts` + `adminNav.test.ts`, `src/lib/admin/locationAdminPages.ts` + test, `src/proxy.ts` if it lists allowed desk pages, `src/app/admin/giftcards/issued/[id]/print/page.tsx` (the four print switches, shown when `may.print_options`)

**Interfaces:**
- Consumes: B7.
- Produces: menu entry "Por entregar" (`/admin/giftcards/pickups`) for every gift card staff, with the `pending` count; shown only when the GET says pick-up is enabled or `pending > 0`.

- [ ] **Step 1: failing tests** for the nav and the allowed-pages list (both desks get the entry; it is absent when pick-up is off and nothing is pending).
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: page.** Columns pedido, tarjeta, comprador (nombre, teléfono, correo), para quién, pagada el, estado. Buttons from `mayDoPickupAction`: "Imprimir etiqueta" (link to the print page), "Marcar lista", "Marcar entregada" (asks "¿Quién la recoge?"), "Deshacer", "Reenviar aviso" with "aviso no enviado" when applicable. Refunded rows: "Con reembolso: consultar a la gerencia", no buttons for a desk. Stale rows highlighted. Full admins get a branch select.
- [ ] **Step 6:** verify in the built-in browser on port 3200 with made-up rows (the temporary-page technique in the memory note "Gift card staff manual"); remove the temporary page. Commit.

### Task B9: the staff documents

**Files:**
- Modify: `src/app/admin/giftcards/manual` (the in-app manual), and the two Claude Docs sheets (San Francisco `ACHXioRzgK992DsUuKpm73`, Costa del Este `4D6CvuhpwPMgdWRaMvgm3y`), then re-export their PDFs to `docs/hojas-informativas/`

- [ ] **Step 1:** add "Todas las tarjetas (Origen)" and "Por entregar" sections with captures; owner's wording rules (Online, "la gerencia", name the location, infinitive); nothing in the Costa del Este sheet about where the sale is recorded.
- [ ] **Step 2:** full three checks on the branch tip; report with the migration file name the owner must run and the switch he must turn on.
