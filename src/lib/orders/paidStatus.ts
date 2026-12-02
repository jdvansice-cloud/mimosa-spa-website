// Which orders have money behind them. Pure (no I/O): shared by the paid-order
// pipeline and the admin order list, which is a client component.

import type { OrderFailureCode, OrderStatus } from './types'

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
 * The one failure a finished order can still have. `fulfilled` is written only
 * once the money is in, the sale is posted and every gift card is issued, so a
 * capture or posting failure on a finished order is left over from an earlier
 * attempt. The invoice is different: it never holds an order back, so an order
 * can finish while its invoice is still owed.
 */
const OPEN_ON_A_FINISHED_ORDER: readonly OrderFailureCode[] = ['invoice_failed']

type OrderState = { status: string; failure_code: string | null }

/**
 * The failure the admin list shows on an order: the recorded one, unless the
 * order finished since and its status proves that failure is over. A declined
 * or cancelled order keeps its label ("Pago rechazado"): it says why the order
 * went no further.
 */
export function currentFailure(o: OrderState): string | null {
  if (!o.failure_code) return null
  if (o.status === 'fulfilled' && !(OPEN_ON_A_FINISHED_ORDER as readonly string[]).includes(o.failure_code)) return null
  return o.failure_code
}

/**
 * True when the order carries a failure that currentFailure no longer shows.
 * The admin list then hides the error text that attempt left as well.
 */
export function failureIsOver(o: OrderState): boolean {
  return !!o.failure_code && currentFailure(o) === null
}

/**
 * What the admin list counts as "necesitan atención": an order with money
 * behind it that is not done. Either it is paid and not finished, or it is
 * finished and its invoice failed.
 *
 * An order with no money behind it never counts, whatever it recorded: a
 * declined card, an abandoned checkout, a slot that was lost and its hold
 * released, a refund. There is nothing for staff to do about those, and
 * counting them would bury the orders that do need someone.
 */
export function needsAttention(o: OrderState): boolean {
  if (isOneOf(IN_FLIGHT, o.status)) return true
  return o.status === 'fulfilled' && currentFailure(o) !== null
}

/**
 * The same rule as a PostgREST `or` filter, for the list's "solo los que
 * necesitan atención" and the dashboard's count.
 */
export const ATTENTION_FILTER = [
  `status.in.(${IN_FLIGHT.join(',')})`,
  `and(status.eq.fulfilled,failure_code.in.(${OPEN_ON_A_FINISHED_ORDER.join(',')}))`,
].join(',')

/**
 * Whether the admin list offers "Reintentar". The button runs the paid-order
 * pipeline again, so it needs a claimed payment and something left to do: an
 * order stopped part-way, or a finished one whose invoice failed.
 */
export function canRetryOrder(o: OrderState): boolean {
  return isPaymentClaimed(o.status) && needsAttention(o)
}
