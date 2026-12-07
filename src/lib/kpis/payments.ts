// ===========================================
// How a Mindbody sale was paid, and what part of it each KPI view counts.
// Pure rules shared by the sales sync, the dashboard and the sales report.
// The view kpi_daily_sales_online (migration 20261207) applies the same
// online rule and the same online share in SQL: change them together.
// ===========================================

/** Stand-in location for money paid online: it counts in "Todas" and in no spa's own total. */
export const ONLINE_LOCATION_ID = -1
export const ONLINE_LOCATION_NAME = 'Online'

/** A payment as mb_sales.payments stores it. */
export interface StoredPayment {
  type?: string | null
  amount?: number | null
}

export function isGiftCardPayment(type: string | null | undefined): boolean {
  return (type ?? '').toLowerCase().includes('gift')
}

/**
 * The online-sale tenders ("Yappy Web", "Visa/MC Web", "AMEX Web", anything
 * Tilopay): paid on the website, never at a desk.
 */
export function isOnlinePayment(type: string | null | undefined): boolean {
  const t = (type ?? '').toLowerCase().trim()
  return t.includes('tilopay') || t.endsWith(' web')
}

/**
 * Tenders that carry no new cash at the register: comps ("Cortesía/Invitado")
 * and the online-sale tenders, whose money arrives through the Tilopay
 * settlement in the bank. Their sum is mb_sales.comp_paid, which the invoice
 * step also reads, so this meaning must not change. The KPIs page counts the
 * online part of it separately, as Online (see saleShares).
 */
export function isCompPayment(type: string | null | undefined): boolean {
  const t = (type ?? '').toLowerCase().trim()
  return t.includes('cortes') || t.includes('invitado') || isOnlinePayment(t)
}

/** The payments of a sale that can be read: a stored value that is not a list counts as none. */
function readable(payments: unknown): StoredPayment[] {
  if (!Array.isArray(payments)) return []
  return payments.filter((p): p is StoredPayment => typeof p === 'object' && p !== null)
}

function paidWith(payments: unknown, test: (type: string | null | undefined) => boolean): number {
  let sum = 0
  for (const p of readable(payments)) if (test(p.type)) sum += Number(p.amount) || 0
  return sum
}

/** Dollars of a sale paid with online tenders. */
export function onlinePaid(payments: StoredPayment[] | null | undefined): number {
  return paidWith(payments, isOnlinePayment)
}

/** Dollars of a sale given as a courtesy: the part of comp_paid that is not online. */
export function courtesyPaid(payments: StoredPayment[] | null | undefined): number {
  return paidWith(payments, t => isCompPayment(t) && !isOnlinePayment(t))
}

export interface SaleMoney {
  total_paid: number | null
  gc_paid: number | null
  comp_paid: number | null
  payments?: StoredPayment[] | null
}

/**
 * The part of a sale's items (0..1 each) that counts as:
 *  - spa: cash received at the desk, under the sale's own location;
 *  - gc: paid with a gift card (the "Uso de gift cards" view);
 *  - online: paid on the website, counted in "Todas" as Online.
 */
export interface SaleShares {
  spa: number
  gc: number
  online: number
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/**
 * Splits a sale by how it was paid. `tips` is the sale's tip items: paid, but
 * not an item, so left out of the base. Online takes only what comp_paid holds
 * beyond the courtesies: the spa share gave up exactly comp_paid, so the same
 * money cannot count under a spa and as Online. A row stored before August
 * 2026, when comp_paid held the courtesies alone, gives Online nothing: its
 * online money is already in its spa's total.
 */
export function saleShares(sale: SaleMoney, tips: number): SaleShares {
  const total = Number(sale.total_paid) || 0
  // Nothing paid (or a refund, or a row synced before payments were stored):
  // the spa keeps the items whole, as it always has.
  if (total <= 0) return { spa: 1, gc: 0, online: 0 }
  const denom = total - tips
  if (denom <= 0) return { spa: 0, gc: 0, online: 0 }
  const compPaid = Number(sale.comp_paid) || 0
  const gc = clamp01((Number(sale.gc_paid) || 0) / denom)
  const comp = clamp01(compPaid / denom)
  const onlineInComp = Math.min(onlinePaid(sale.payments), Math.max(0, compPaid - courtesyPaid(sale.payments)))
  const online = Math.min(clamp01(onlineInComp / denom), 1 - gc)
  return { spa: Math.max(0, 1 - gc - comp), gc, online }
}
