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
 * `fulfilled` belongs here too: running a finished order again only completes
 * what is left (the invoice, the receipt) and repeats nothing.
 */
const PAYMENT_CLAIMED: readonly OrderStatus[] = ['authorized', 'booked', 'captured', 'posted', 'invoiced', 'fulfilled']

/**
 * Paid and not finished: every claimed status short of `fulfilled`. `posted`
 * and `invoiced` are steps on the way, not places an order rests; one that
 * stays there had its run cut short.
 */
const IN_FLIGHT: readonly OrderStatus[] = ['authorized', 'booked', 'captured', 'posted', 'invoiced']

const isOneOf = (list: readonly OrderStatus[], status: string | null | undefined): boolean =>
  (list as readonly string[]).includes(status ?? '')

export function isPaymentClaimed(status: string | null | undefined): boolean {
  return isOneOf(PAYMENT_CLAIMED, status)
}

/**
 * What the admin list counts as "necesitan atención": a recorded failure, or a
 * paid order that is not finished.
 */
export function needsAttention(o: { status: string; failure_code: string | null }): boolean {
  return !!o.failure_code || isOneOf(IN_FLIGHT, o.status)
}

/** The same rule as a PostgREST `or` filter, for the list's "solo los que necesitan atención". */
export const ATTENTION_FILTER = `failure_code.not.is.null,status.in.(${IN_FLIGHT.join(',')})`

/**
 * Whether the admin list offers "Reintentar". The button runs the paid-order
 * pipeline again, so it needs a claimed payment and something left to do: a
 * recorded failure, or an order stopped part-way.
 */
export function canRetryOrder(o: { status: string; failure_code: string | null }): boolean {
  return isPaymentClaimed(o.status) && needsAttention(o)
}
