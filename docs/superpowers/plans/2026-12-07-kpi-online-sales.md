# Online sales in the KPIs page: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Money paid online counts in the KPIs page's company total ("Todas") as a separate Online line, and in neither spa's total.

**Architecture:** One pure module holds the payment rules and a sale's shares (spa / gift card / online). One new view, `kpi_daily_sales_online`, gives the online share per day and bucket with `location_id = -1`. The dashboard and the sales report add those rows, and apply the same share to rows they read one by one, only when the location filter is "Todas" and the view exists.

**Tech Stack:** Next.js 16.3 (App Router), TypeScript, Supabase (PostgREST, views with `security_invoker`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-kpi-online-sales-design.md`

## Global Constraints

- A payment type is online when, lower-cased and trimmed, it contains `tilopay` or ends in ` web`. Same rule in code and in the view.
- Online share of a sale = `least(online paid, comp_paid) / (total_paid − tips)`, never above `1 − gift card share`, between 0 and 1, and 0 when `total_paid − tips` is not above 0. **Superseded after the final review (2026-12-07):** the cap is `comp_paid − courtesies paid`, see the spec's Rules; the task steps below still show the first wording.
- Spa share and gift card share: exactly today's formulas. A spa's figures must not change.
- `mb_sales.comp_paid` keeps its meaning (courtesy or online). The sync must write the same values as before.
- Existing views and tables are not redefined or altered. The only database change is the new view.
- A missing `kpi_daily_sales_online` view means "no online sales": the page behaves exactly as before the change, with no error.
- Online rows carry `location_id = -1` and the name `Online`.
- `git add` files by path, never `-A` (tracked `node_modules` and `.next` are dirty in the worktree). Never commit `tsconfig.tsbuildinfo` or `next-env.d.ts`.
- Test command: `npm test`. Type check: `npx tsc --noEmit`. Lint: `npm run lint` (0 errors; 38 warnings is the baseline).

## Review Focus

1. The view is missing (SQL not run yet): "Todas" equals the sum of the spas, as today. Tests in Tasks 3 and 4.
2. A sale synced before August, whose `comp_paid` does not include its online payment: counted once, under its spa. Tests in Tasks 1 and 2.
3. A sale paid part online, part gift card (or anything else): the shares never add up to more than the sale. Tests in Tasks 1 and 2.
4. A spa filter: no online money anywhere (period total, last year, months, the per-spa budget line). Test in Task 3.
5. A refund or a sale with nothing paid that carries an online payment type: no Online row, spa share as today. Tests in Tasks 1 and 2.

---

### Task 1: Payment rules and a sale's shares

**Files:**
- Create: `src/lib/kpis/payments.ts`
- Test: `src/lib/kpis/payments.test.ts`
- Modify: `src/lib/kpis/sync.ts` (drop the local `isGiftCardPayment` / `isCompPayment`, import them)

**Interfaces:**
- Produces:

```ts
export const ONLINE_LOCATION_ID = -1
export const ONLINE_LOCATION_NAME = 'Online'
export interface StoredPayment { type?: string | null; amount?: number | null }
export function isGiftCardPayment(type: string | null | undefined): boolean // contains "gift"
export function isOnlinePayment(type: string | null | undefined): boolean
export function isCompPayment(type: string | null | undefined): boolean     // courtesy ("cortes", "invitado") or online
export function onlinePaid(payments: StoredPayment[] | null | undefined): number
export interface SaleMoney {
  total_paid: number | null
  gc_paid: number | null
  comp_paid: number | null
  payments?: StoredPayment[] | null
}
export interface SaleShares { spa: number; gc: number; online: number }
export function saleShares(sale: SaleMoney, tips: number): SaleShares
```

`saleShares`: `total = total_paid || 0`, `denom = total − tips`. `total <= 0` gives `{ spa: 1, gc: 0, online: 0 }`; `denom <= 0` gives all zeros; otherwise `gc = clamp01(gc_paid / denom)`, `comp = clamp01(comp_paid / denom)`, `spa = max(0, 1 − gc − comp)`, `online = min(clamp01(min(onlinePaid, comp_paid) / denom), 1 − gc)`.

- [ ] **Step 1: Write the failing tests** in `src/lib/kpis/payments.test.ts`:

```ts
describe('isOnlinePayment', () => {
  it.each(['Visa/MC Web', 'Yappy Web', 'AMEX Web ', 'visa/mc web', 'Tilopay', 'Pago TILOPAY link'])('%s is online', t => expect(isOnlinePayment(t)).toBe(true))
  it.each(['Visa/MC', 'Efectivo', 'Cortesía/Invitado', 'Gift Card', 'Webpay', '', null, undefined])('%s is not online', t => expect(isOnlinePayment(t)).toBe(false))
})
describe('isCompPayment', () => {
  it('is true for a courtesy and for an online payment, as the sync has stored it since August', () => {
    for (const t of ['Cortesía/Invitado', 'cortesia', 'Invitado', 'Visa/MC Web', 'Tilopay']) expect(isCompPayment(t)).toBe(true)
    for (const t of ['Visa/MC', 'Efectivo', 'Gift Card', 'ACH']) expect(isCompPayment(t)).toBe(false)
  })
})
describe('onlinePaid', () => {
  it('adds up only the online payments', () => expect(onlinePaid([{ type: 'Visa/MC Web', amount: 50 }, { type: 'Gift Card', amount: 20 }, { type: 'Yappy Web', amount: 4.53 }])).toBeCloseTo(54.53))
  it('is 0 with no payment details', () => { expect(onlinePaid(null)).toBe(0); expect(onlinePaid([])).toBe(0) })
})
describe('saleShares', () => {
  const web = (amount: number) => [{ type: 'Visa/MC Web', amount }]
  it('a sale paid online: all Online, nothing for the spa', () => expect(saleShares({ total_paid: 50, gc_paid: 0, comp_paid: 50, payments: web(50) }, 0)).toEqual({ spa: 0, gc: 0, online: 1 }))
  it('a desk sale: all for the spa', () => expect(saleShares({ total_paid: 100, gc_paid: 0, comp_paid: 0, payments: [{ type: 'Visa/MC', amount: 100 }] }, 0)).toEqual({ spa: 1, gc: 0, online: 0 }))
  it('a gift card redemption: neither', () => expect(saleShares({ total_paid: 100, gc_paid: 100, comp_paid: 0, payments: [{ type: 'Gift Card', amount: 100 }] }, 0)).toEqual({ spa: 0, gc: 1, online: 0 }))
  it('a courtesy is not online', () => { const s = saleShares({ total_paid: 100, gc_paid: 0, comp_paid: 80, payments: [{ type: 'Cortesía/Invitado', amount: 80 }, { type: 'Efectivo', amount: 20 }] }, 0); expect(s.spa).toBeCloseTo(0.2); expect(s.online).toBe(0) })
  it('part online, part gift card: the shares add up to the sale', () => { const s = saleShares({ total_paid: 100, gc_paid: 40, comp_paid: 60, payments: [...web(60), { type: 'Gift Card', amount: 40 }] }, 0); expect(s).toEqual({ spa: 0, gc: 0.4, online: 0.6 }) })
  it('leaves tips out of the base', () => expect(saleShares({ total_paid: 110, gc_paid: 0, comp_paid: 100, payments: web(100) }, 10).online).toBe(1))
  it('a sale stored before online payments counted as comp stays with its spa, once', () => expect(saleShares({ total_paid: 50, gc_paid: 0, comp_paid: 0, payments: web(50) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 }))
  it('never gives Online more than the gift card share leaves', () => expect(saleShares({ total_paid: 100, gc_paid: 50, comp_paid: 80, payments: web(80) }, 0)).toEqual({ spa: 0, gc: 0.5, online: 0.5 }))
  it('nothing paid, or a refund: the spa keeps it as today, no Online', () => { expect(saleShares({ total_paid: 0, gc_paid: 0, comp_paid: 0, payments: web(0) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 }); expect(saleShares({ total_paid: -50, gc_paid: 0, comp_paid: -50, payments: web(-50) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 }); expect(saleShares({ total_paid: null, gc_paid: null, comp_paid: null }, 0)).toEqual({ spa: 1, gc: 0, online: 0 }) })
  it('only a tip was paid: nothing counts', () => expect(saleShares({ total_paid: 10, gc_paid: 0, comp_paid: 0 }, 10)).toEqual({ spa: 0, gc: 0, online: 0 }))
})
```

- [ ] **Step 2: Run** `npx vitest run src/lib/kpis/payments.test.ts`. Expected: FAIL, cannot resolve `./payments`.
- [ ] **Step 3: Implement** `src/lib/kpis/payments.ts` with the interfaces above. Move the two rules out of `sync.ts` word for word (`isGiftCardPayment`: lower-cased contains `gift`; courtesy: lower-cased trimmed contains `cortes` or `invitado`; online: contains `tilopay` or ends in ` web`), and make `sync.ts` import `isGiftCardPayment` and `isCompPayment` from `./payments`. Keep the August comment about why online payments are "no new cash at the register", and add that the KPIs page counts them as Online.
- [ ] **Step 4: Run** `npx vitest run src/lib/kpis/payments.test.ts`. Expected: PASS. Run `npx tsc --noEmit`. Expected: no output.
- [ ] **Step 5: Commit** `src/lib/kpis/payments.ts src/lib/kpis/payments.test.ts src/lib/kpis/sync.ts`.

### Task 2: The view and the owner's check

**Files:**
- Create: `supabase/migrations/20261207_kpi_online_sales.sql`
- Create: `supabase/checks/kpi_online_sales.sql`

**Interfaces:**
- Consumes: the rule and the share formula of Task 1 (the view must give the same numbers).
- Produces: view `public.kpi_daily_sales_online (sale_date date, location_id int, bucket text, net numeric)`, `security_invoker = true`, `location_id` always `-1`, one row per day and bucket, tips and returned items left out, only sales with an online share above 0.

- [ ] **Step 1: Write the failing check.** A script outside the repo (session scratchpad, PGlite) that: creates `mb_sales` and `mb_sale_items` from `supabase/migrations/20260706_kpi_mindbody_cache.sql`, `20260710_gift_card_cash_basis.sql`, `20260711_comp_payments.sql` and `20260712_tip_aware_proration.sql`; inserts one sale per `saleShares` case of Task 1 (plus one two-item sale with a tip, one returned item, and two online sales on the same day in different buckets); applies the new migration twice; then asserts (a) for every sale, the view's net equals `item net × saleShares(...).online` computed by importing `src/lib/kpis/payments.ts`, summed per day and bucket; (b) `kpi_daily_sales_cash` returns the same rows before and after the migration; (c) every row has `location_id = -1`.
- [ ] **Step 2: Run it.** Expected: FAIL, the migration file does not exist.
- [ ] **Step 3: Write the migration.** `create or replace view public.kpi_daily_sales_online with (security_invoker = true)`: a CTE summing `(p->>'amount')::numeric` over `jsonb_array_elements(coalesce(payments, '[]'))` where `lower(btrim(p->>'type')) like '% web' or lower(p->>'type') like '%tilopay%'`, restricted to sales with `comp_paid > 0`; the same `sale_tips` CTE as the cash view; `net = sum(i.net_amount * least(least(web_paid, comp_paid) / denom, greatest(0, 1 − gc_paid / denom), 1))` with `denom = total_paid − tip`, for `denom > 0`, `web_paid > 0`, `i.bucket <> 'tip'`, `not i.returned`; `group by sale_date, bucket`. Header comment: what it is for, that nothing else is changed, and how to undo it (`drop view`).
- [ ] **Step 4: Write the check file** `supabase/checks/kpi_online_sales.sql` (read-only): by month and Mindbody location, the number of sales and the dollars paid with online payment types, split into "counted as comp" (will show as Online) and "not counted as comp" (stays with its spa); then, if the view exists, its last 20 rows.
- [ ] **Step 5: Run the script.** Expected: PASS on (a), (b), (c).
- [ ] **Step 6: Commit** the two SQL files.

### Task 3: The dashboard counts online money under "Todas"

**Files:**
- Modify: `src/lib/kpis/queries.ts`
- Create: `src/lib/kpis/fakeSupabase.testutil.ts` (test helper: an in-memory stand-in for the Supabase client)
- Test: `src/lib/kpis/queries.test.ts`

**Interfaces:**
- Consumes: Task 1 (`saleShares`, `ONLINE_LOCATION_ID`, `ONLINE_LOCATION_NAME`, `StoredPayment`), Task 2 (view name and columns).
- Produces:

```ts
/** Rows of kpi_daily_sales_online for the dates, or null when the view does not exist yet. */
export async function fetchOnlineDaily(supabase: Supabase, start: string, end: string): Promise<DailySaleRow[] | null>
export function aggregateSales(items: ItemRow[], mode?: MoneyMode, includeOnline?: boolean): SalesAgg   // now exported, with ItemRow and SalesAgg
export function buildLocationSplit(rows: DailySaleRow[], range: { start: string; end: string }, totalNet: number): NonNullable<KpiPayload['locationSplit']>
```

`fetchOnlineDaily`: pages with `fetchAll`, ordered by `sale_date, bucket`; an error with code `PGRST205` or `42P01` gives `null`, any other error throws. `buildLocationSplit`: Costa del Este and San Francisco always, then `{ locationId: -1, name: 'Online' }` only when its rounded net is not 0. `ItemRow['sale']` gains `payments: StoredPayment[] | null`, and `fetchItems` selects it.

In `getKpis`: fetch the online rows (same dates as the cash view) only when `location === 'all' && !gcMode`; `includeOnline` is true only when that fetch returned rows-or-empty (not `null`); the online rows join `salesDaily`; `aggregateSales`, `hourlySeries` and `buildSaleFactors` take `includeOnline`.

- [ ] **Step 1: Write the test helper and the failing tests.** `fakeSupabase(tables)` returns `{ from(name) }` whose builder supports `select`, `eq`, `gte`, `lte`, `in`, `order`, `range`, `limit`, `maybeSingle` (dotted column paths such as `sale.sale_date` read the nested object; unknown methods return the builder; a table given as `{ error }` resolves with that error; a table not given resolves with `PGRST205`). `queries.test.ts` mocks `@supabase/supabase-js` so `serviceClient()` returns the fake, and fixes the clock at 2026-12-07 12:00 Panama (so `asOf` is 2026-12-06). Fixture: on 2026-12-06 one desk service sale at each spa ($100 at 1, $60 at 2), one desk gift card $30 at 1, and the two online gift card sales at 2 ($50 and $84.53, `comp_paid` = total, `payments` "Visa/MC Web"); matching rows in `kpi_daily_sales_cash`, and `kpi_daily_sales_online` with `{ sale_date: '2026-12-06', location_id: -1, bucket: 'giftcard', net: 134.53 }` plus one row on 2025-12-03 for $20. Tests:
  - `aggregateSales`: the online sale adds to `net` and `mixNet.giftcard` with `includeOnline` true, adds nothing with false or in `gc` mode.
  - `buildLocationSplit`: three lines (130 / 60 / 134.53 with shares of 324.53) and two lines when there are no online rows.
  - `fetchOnlineDaily`: rows; `null` for `PGRST205` and for `42P01`; throws on another error.
  - `getKpis('mtd', 'all')`: `sales.net` 324.53, `sales.mix.giftcard` 164.53, `sales.lyNet` includes the $20, the December entry of `monthly.net.cur` is 324.53, `locationSplit` has the Online line, `budget.perLocation` has two entries with `netYtd` 130 and 60.
  - `getKpis('mtd', 2)`: `sales.net` 60, mix gift card 0, `lyNet` 0, `locationSplit` null.
  - `getKpis('mtd', 'all')` with the online view missing: `sales.net` 190, `locationSplit` has two lines, no error.
  - `getKpis('mtd', 'all', true)` (gift card usage view): the online view is not read and `sales.net` is 0.
- [ ] **Step 2: Run** `npx vitest run src/lib/kpis/queries.test.ts`. Expected: FAIL (missing exports, wrong totals).
- [ ] **Step 3: Implement** in `queries.ts` as described under Interfaces.
- [ ] **Step 4: Run** the file's tests, then `npm test` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** the three files.

### Task 4: The sales report follows the same rule

**Files:**
- Modify: `src/lib/kpis/report.ts`
- Test: `src/lib/kpis/report.test.ts`

**Interfaces:**
- Consumes: `fetchOnlineDaily` (Task 3), `saleShares` (Task 1), `fakeSupabase` (Task 3).
- Produces: no new exports. `getSalesReport(start, end, 'all')` includes the online rows in each day's net, in the totals and in last year's column; `getDayTransactions(date, 'all')` gives an online sale its money (`net = item net × (spa + online)`); with a spa, with the gift card view, or with the view missing, both behave as before.

- [ ] **Step 1: Write the failing tests** with the Task 3 fixture: `getSalesReport('2026-12-01', '2026-12-06', 'all')` has the day 2026-12-06 with net 324.53 and the report total 324.53; with location 2 the day's net is 60; with the view missing and 'all' it is 190. `getDayTransactions('2026-12-06', 'all')` gives the two online sales nets 50 and 84.53; with location 2 they are 0; with the view missing they are 0.
- [ ] **Step 2: Run** `npx vitest run src/lib/kpis/report.test.ts`. Expected: FAIL on the 'all' figures.
- [ ] **Step 3: Implement.** `getSalesReport`: when `location === 'all' && !gcMode`, fetch the online rows for the range and for last year's range and add them to `sales` / `lySales`. `getDayTransactions`: select `payments`; `includeOnline = location === 'all' && !gcMode && (await fetchOnlineDaily(supabase, date, date)) !== null`; replace the inline share arithmetic with `saleShares`.
- [ ] **Step 4: Run** the file's tests, then `npm test` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** the two files.

### Task 5: The explanation texts

**Files:**
- Modify: `src/app/admin/kpis/explain.tsx` (keys `neto` and `sucursal`, both languages)

**Interfaces:** none.

- [ ] **Step 1: Change the texts.**
  - `neto` es: `Ventas sin ITBMS y sin propinas, en método de caja: dinero recibido. La porción pagada con gift card o cortesía se excluye (ese dinero entró cuando se vendió la gift card). Lo pagado en línea (página web) cuenta en "Todas" como Online y no en el total de ninguna sucursal; en los reportes de Mindbody aparece bajo San Francisco.`
  - `neto` en: `Sales excluding ITBMS and tips, on a cash basis: money received. The portion paid with a gift card or cortesía is excluded (that money came in when the gift card was sold). Money paid online (website) counts in "All" as Online and in no location's own total; Mindbody's reports show it under San Francisco.`
  - `sucursal` es: `Ventas netas del período por sucursal, con el % del total y (en Año) el avance del presupuesto de cada gerente. Online = lo pagado en la página web; no cuenta para el presupuesto de ninguna sucursal.`
  - `sucursal` en: `Period net sales per location, with share of total and (on Year) each manager's budget progress. Online = money paid on the website; it counts toward no location's budget.`
- [ ] **Step 2: Run** `npm test`, `npx tsc --noEmit`, `npm run lint`. Expected: tests pass, no type errors, 0 lint errors.
- [ ] **Step 3: Commit** the file.
