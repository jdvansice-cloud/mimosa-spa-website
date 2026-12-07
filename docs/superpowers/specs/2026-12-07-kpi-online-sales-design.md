# Online sales in the KPIs page: design

Approved by the owner on 7 December 2026 ("approved, build it").

## Why

The online gift card shop opened on 6 December 2026. The owner's two real purchases ($50 and $84.53) are in Mindbody but add $0 to the KPIs page: since August the page treats the online payment types ("Visa/MC Web", "Yappy Web", "AMEX Web", anything Tilopay) like a courtesy. His words: "we need to include giftcard sales in the kpis page". Gift cards sold at a desk are already counted.

## His two decisions

1. **Count online sales.** Money paid online is added to "Ventas netas" and to the "Gift cards" slice of the revenue mix, the same way desk gift card sales already are.
2. **A separate "Online" line.** Mindbody records every online sale under San Francisco. Online money counts in the company total ("Todas") but in neither spa's own total or budget progress. The "Por sucursal" card shows a third line, Online.

## Goals

- "Todas": net sales, the mix, the charts, last year's figures, the goals and the company's budget progress include money paid online.
- Costa del Este / San Francisco: every figure exactly as before this change.
- "Por sucursal": Costa del Este, San Francisco, and an Online line when there is online money in the period.
- "Reporte de Ventas": the same rule. "Todas" includes online, a single spa does not. In the day's list of sales under "Todas", an online sale shows its money instead of $0.
- The admin home's month figure (it reads the same "Todas" data) follows.
- The rule covers anything paid with an online payment type, so treatments paid online later count the same way.

## Not goals

- No new gift card panel (sold / redeemed / outstanding). He chose the smaller option.
- The therapists' page is unchanged: online money belongs to no therapist.
- The "Uso de gift cards" view is unchanged.
- No "Online" choice in the location filter.
- The count of sales per day in the sales report is unchanged (it never looked at how a sale was paid).

## Must not happen

- The same money counted twice (once under a spa and once as Online).
- A spa's total, or a manager's budget progress, moving because of the website.
- Invoicing changing. `mb_sales.comp_paid` keeps its meaning ("no new cash at the register", which includes online payments): the invoice step reads it to skip a Mindbody sale that the online order already covers.
- The page breaking if the code is live before the owner runs the SQL.

## Approach

Considered:

- **A. One new view, existing data untouched (chosen).** A new view `kpi_daily_sales_online` picks out, per day and bucket, the part of each sale paid with an online payment type, read from the payment details `mb_sales.payments` already stores. The page adds those rows under a stand-in location (`-1`, "Online") when the filter is "Todas". Rows fetched one by one (current period, day list) apply the same share in code. Nothing existing is redefined, so the spa numbers cannot move; the page treats a missing view as "no online sales" and behaves exactly as today.
- **B. Stop treating online payments as a courtesy in `comp_paid`.** Smallest diff, but the invoice step relies on `comp_paid`, the money would land under San Francisco, and every stored sale would need a new sync. Rejected.
- **C. A stored `web_paid` column plus redefining the cash view.** Faster to read, but it alters the view that was reconciled to the cent, needs a back-fill, and breaks the sales sync if the code is live before the SQL. Rejected.

## Rules

- A payment type is online when, lower-cased and trimmed, it contains `tilopay` or ends in ` web`. The same rule in code and in the view.
- A sale's online share = `least(online paid, comp_paid − courtesies paid) / (total_paid − tips)`, between 0 and 1, never above what the gift card share leaves, and 0 when nothing was paid in all (`total_paid` not above 0) or `total_paid − tips` is not above 0. Taking only what `comp_paid` holds beyond the courtesies is what prevents double counting: the spa's cash share already excludes exactly `comp_paid`, so Online can only take what the spa's share gave up. (A sale synced before August, whose `comp_paid` does not include its online payment, stays counted under its spa, once, also when the same sale has a courtesy.)
  - *Amended 2026-12-07 after the final review.* The first wording capped at `comp_paid` alone, which counted the online part twice for a pre-August sale that also had a courtesy.
- Payment details that are not a list, an entry that is not a payment, and an amount that is not a number count as nothing, in code and in the view, without an error.
- The payment details are read only where the online share is counted ("Todas", not the gift card usage view). A spa's page runs the queries it ran before this change.
- A sale's spa share is unchanged: `1 − gift card share − comp share`.
- The view gives its rows `location_id = -1`.

## The owner's part

- Run `supabase/migrations/20261207_kpi_online_sales.sql` in the Supabase SQL editor (one new view).
- Before that, run the read-only `supabase/checks/kpi_online_sales.sql`: it lists, by month and Mindbody location, the money paid with online payment types, so past months that will show an Online line are known before anything is live.

## Left to the builder

File layout, function names, test structure, and the exact wording of the two explanation texts (they must say that online payments count in "Todas" as Online and in no spa's total, and that Mindbody shows them under San Francisco).
