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
 * What the attention rule reads besides status and failure. All optional: an
 * order given without them is judged on status and failure alone.
 */
type AttentionOrder = OrderState & {
  pos_refund_required?: boolean | null
  pos_refund_done_at?: string | null
  payments?: ReadonlyArray<{ kind: string; status: string }>
  /** The cards of the order (gc_orders), as the admin list returns them. */
  gift_card_children?: ReadonlyArray<{ mindbody_error?: string | null }>
}

/** How registerInMindbody (lib/giftshop/fulfillment.ts) starts the note of a card issued for another value. */
export const VALUE_MISMATCH_PREFIX = 'Valor distinto'

/**
 * A card of this order was issued in Mindbody for another value than it shows.
 * The card stays issued, but it says one value and Mindbody another, so staff
 * correct it there and then say so (`card_value_checked` in
 * api/admin/orders/[id]).
 */
export function cardValueMismatch(o: { gift_card_children?: ReadonlyArray<{ mindbody_error?: string | null }> }): boolean {
  return (o.gift_card_children ?? []).some((c) => (c.mindbody_error ?? '').startsWith(VALUE_MISMATCH_PREFIX))
}

/**
 * The card was refunded and the matching refund is not yet recorded at the
 * Mindbody POS. The API cannot do it (see the refund action in
 * api/admin/orders/[id]), so it stays open until staff confirm they did.
 */
export function posRefundPending(o: Pick<AttentionOrder, 'pos_refund_required' | 'pos_refund_done_at'>): boolean {
  return !!o.pos_refund_required && !o.pos_refund_done_at
}

/**
 * What a card row says while a hold may still be on the card: not released
 * (`voided`) and never turned into a charge. `failed` is Tilopay refusing the
 * release, `pending` and `authorized` a release that was never made or recorded.
 */
export const HOLD_OPEN_STATUSES: readonly string[] = ['pending', 'authorized', 'failed']

/**
 * The slot was lost after the card was authorized, and the hold is not
 * recorded as released: the buyer has no booking and the money is still held
 * on the card. Only for a lost slot. A declined card leaves the same `failed`
 * card row, and nothing was ever held there.
 */
export function holdNotReleased(o: AttentionOrder): boolean {
  if (o.status !== 'cancelled' || o.failure_code !== 'slot_lost_voided') return false
  return (o.payments ?? []).some((p) => p.kind === 'tilopay' && HOLD_OPEN_STATUSES.includes(p.status))
}

/**
 * A capture that did not come back approved and is still open: Tilopay
 * refused it, or never answered. The card may have been charged all the same
 * (the answer was lost, or this was a second capture of a hold Tilopay had
 * already captured), and only the Tilopay portal can tell. Staff then try the
 * capture again, confirm the charge is there (`charge_confirmed` in
 * api/admin/orders/[id]), or give the order up (`close_uncharged`).
 *
 * Narrow on purpose: confirming a charge completes the order with no further
 * check, and closing it marks the money gone for good. Never for an order that
 * already says it was charged (running it again finishes it), nor for one
 * whose hold was released or refunded.
 */
export function captureUnconfirmed(o: AttentionOrder & { captured_at?: string | null }): boolean {
  if (o.failure_code !== 'capture_failed' || o.captured_at) return false
  if (o.status !== 'authorized' && o.status !== 'booked') return false
  return (o.payments ?? []).some((p) => p.kind === 'tilopay' && HOLD_OPEN_STATUSES.includes(p.status))
}

// ---- What the admin money actions (api/admin/orders/[id]) may be asked ----
// The buttons are drawn from a list that can be minutes old, and the route
// answers whatever an admin session sends, so each action reads the order as
// it is now and asks nothing of Tilopay unless the money is where it expects.

const cardRow = (o: AttentionOrder) => (o.payments ?? []).find((p) => p.kind === 'tilopay')

/** Card rows that say the money is gone: the hold was released, or the charge was returned. */
const MONEY_GONE: readonly string[] = ['voided', 'refunded']

/** Statuses an order only has once its card was charged. */
const CHARGED: readonly OrderStatus[] = ['captured', 'posted', 'invoiced', 'fulfilled']

/**
 * `capture`: a claimed payment whose hold was neither released nor refunded.
 * Never a declined, cancelled or refunded order: capturing there charges a
 * card for an order that has no booking.
 */
export function hasPaymentToCapture(o: AttentionOrder): boolean {
  const row = cardRow(o)
  return isPaymentClaimed(o.status) && !!row && !MONEY_GONE.includes(row.status)
}

/**
 * `void`: a hold that may still be on the card and was never turned into a
 * charge. An order waiting for its booking or its capture, or a lost slot
 * whose hold was not released. Never an order that was charged (that needs a
 * refund), nor one where nothing is held (a declined card leaves the same
 * `failed` card row).
 */
export function hasHoldToRelease(o: AttentionOrder & { captured_at?: string | null }): boolean {
  const row = cardRow(o)
  if (o.captured_at || !row || !HOLD_OPEN_STATUSES.includes(row.status)) return false
  return o.status === 'authorized' || o.status === 'booked' || holdNotReleased(o)
}

/** `refund`: a charge that was taken and not yet returned. */
export function hasChargeToRefund(o: AttentionOrder): boolean {
  const row = cardRow(o)
  return isOneOf(CHARGED, o.status) && !!row && !MONEY_GONE.includes(row.status)
}

/**
 * The question staff answer before a refund. It names the order, the buyer
 * (name, else email) and the amount the refund sends back, which is the card
 * payment's amount, not the order total (part may have been paid another
 * way), so a click on the wrong row is caught. `money` is the list's own
 * formatter. Without a card payment the amount is left out.
 */
export function refundQuestion(
  o: {
    order_number: string
    buyer_name: string | null
    buyer_email: string | null
    payments?: ReadonlyArray<{ kind: string; amount_cents: number }> | null
  },
  money: (cents: number) => string
): string {
  const card = (o.payments ?? []).find((p) => p.kind === 'tilopay')
  const person = o.buyer_name?.trim() || o.buyer_email?.trim() || null
  const what = card ? money(card.amount_cents) : 'el pago'
  const first = person
    ? `¿Reembolsar ${what} ${card ? 'a' : 'de'} ${person} (${o.order_number})?`
    : `¿Reembolsar ${what} del pedido ${o.order_number}?`
  return `${first}\n\nLuego debes anular la venta en Mindbody y emitir la nota de crédito.`
}

/** Paid, and the paid-order pipeline has something left to do for it. */
function hasPipelineWorkLeft(o: OrderState): boolean {
  if (isOneOf(IN_FLIGHT, o.status)) return true
  return o.status === 'fulfilled' && currentFailure(o) !== null
}

/**
 * What the admin list counts as "necesitan atención": an order with money
 * behind it and something left to do.
 *  - paid and not finished, or finished with its invoice failed;
 *  - refunded on the card, with the refund still to record in Mindbody;
 *  - a lost slot whose hold on the card was not released;
 *  - a gift card issued in Mindbody for another value than it shows.
 *
 * An order with no money behind it never counts, whatever it recorded: a
 * declined card, an abandoned checkout, a slot that was lost and its hold
 * released, a refund that is fully recorded. There is nothing for staff to do
 * about those, and counting them would bury the orders that do need someone.
 */
export function needsAttention(o: AttentionOrder): boolean {
  return hasPipelineWorkLeft(o) || posRefundPending(o) || holdNotReleased(o) || cardValueMismatch(o)
}

/**
 * The same rule as a PostgREST `or` filter. Whether a hold was released is
 * written on the card row, in another table, so the caller looks those orders
 * up first: use attentionFilterFor (lib/orders/attentionQuery.ts), which does.
 * The same goes for a card issued for another value: its note is on gc_orders.
 */
export function attentionFilter(openHoldOrderIds: readonly string[], valueMismatchOrderIds: readonly string[] = []): string {
  const ids = [...openHoldOrderIds, ...valueMismatchOrderIds]
  return [
    `status.in.(${IN_FLIGHT.join(',')})`,
    `and(status.eq.fulfilled,failure_code.in.(${OPEN_ON_A_FINISHED_ORDER.join(',')}))`,
    'and(pos_refund_required.eq.true,pos_refund_done_at.is.null)',
    // PostgREST rejects an empty `in.()`.
    ...(ids.length > 0 ? [`id.in.(${ids.join(',')})`] : []),
  ].join(',')
}

/**
 * Whether the admin list offers "Reintentar". The button runs the paid-order
 * pipeline again, so it needs a claimed payment and something the pipeline can
 * still do: an order stopped part-way, or a finished one whose invoice failed.
 * Never for a refund to record or a hold to release: the pipeline does neither.
 */
export function canRetryOrder(o: AttentionOrder): boolean {
  return isPaymentClaimed(o.status) && hasPipelineWorkLeft(o)
}
