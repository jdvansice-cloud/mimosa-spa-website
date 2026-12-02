// Which orders have money behind them. Pure (no I/O): shared by the paid-order
// pipeline and the admin order list, which is a client component.

import type { OrderStatus } from './types'

/**
 * Statuses an order only reaches after its payment was claimed: a verified
 * Tilopay approval, Tilopay's own record of the charge, or gift cards covering
 * the whole total. An order anywhere else (draft, totals_verified, expired,
 * cancelled, refunded) has no money behind it, whatever its failure_code says:
 * a declined card leaves `totals_verified` + `auth_declined`.
 *
 * `invoiced` and `fulfilled` belong here: running such an order again only
 * finishes what is left (the invoice, the receipt) and repeats nothing.
 */
const PAYMENT_CLAIMED: readonly OrderStatus[] = ['authorized', 'booked', 'captured', 'posted', 'invoiced', 'fulfilled']

/** Paid, and stopped before the work was done. */
const IN_FLIGHT: readonly OrderStatus[] = ['authorized', 'booked', 'captured']

const isOneOf = (list: readonly OrderStatus[], status: string | null | undefined): boolean =>
  (list as readonly string[]).includes(status ?? '')

export function isPaymentClaimed(status: string | null | undefined): boolean {
  return isOneOf(PAYMENT_CLAIMED, status)
}

/**
 * Whether the admin list offers "Reintentar". The button runs the paid-order
 * pipeline again, so it needs a claimed payment and something left to do: a
 * recorded failure, or an order stopped part-way.
 */
export function canRetryOrder(o: { status: string; failure_code: string | null }): boolean {
  return isPaymentClaimed(o.status) && (!!o.failure_code || isOneOf(IN_FLIGHT, o.status))
}
