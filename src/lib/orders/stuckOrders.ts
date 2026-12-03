// Which paid orders the orders cron runs again. Kept apart from the cron route
// so the selection can be tested without Mindbody, Tilopay or mail.

import type { SupabaseClient } from '@supabase/supabase-js'
import { parentOrderNumber } from './giftCardItems'

export interface StuckOrder {
  id: string
  status: string
  posting_attempts: number
  failure_code: string | null
}

/**
 * How long nothing must have touched a paid, unfinished order before the cron
 * runs it again. Whatever may still be working on the order has to be over by
 * then: the checkout callback finishes an order after its response, and its
 * time limit is kept under this (api/checkout/callback/route.ts). The cron's
 * receipt retry waits as long after a card is finished, for the same reason.
 */
export const QUIET_BEFORE_RESUME_MS = 3 * 60 * 1000

/**
 * PostgREST filter for "paid, and the pipeline stopped before the end":
 *  - authorized, booked or captured: in flight, whatever the failure;
 *  - posted or invoiced, not fulfilled, posting_failed: the sale could not be
 *    posted, or it is in Mindbody and the gift-card hand-off then failed;
 *  - invoiced, not fulfilled, no sale in Mindbody: the run died between the
 *    invoice and the sale, so no failure was recorded;
 *  - posted or invoiced, not fulfilled, sale in Mindbody: the run died after
 *    the sale, before the gift cards or the final `fulfilled`. Nothing is
 *    posted twice: with a sale number the poster does not post again.
 *
 * Left out on purpose: posted, no sale number, no failure. Running it again
 * could post the sale a second time, so the admin list shows it and a person
 * decides.
 *
 * `invoiced` is not a finished state. The pipeline's invoice step moves a
 * captured order there BEFORE its sale is posted, and the invoicing cron does
 * the same to any captured or posted order it invoices, so an order that still
 * has work left can carry it.
 */
export const STUCK_ORDERS_FILTER = [
  'status.in.(authorized,booked,captured)',
  'and(status.in.(posted,invoiced),fulfilled_at.is.null,failure_code.eq.posting_failed)',
  'and(status.eq.invoiced,fulfilled_at.is.null,mindbody_sale_id.is.null)',
  'and(status.in.(posted,invoiced),fulfilled_at.is.null,mindbody_sale_id.not.is.null)',
].join(',')

/**
 * Stuck orders nothing has touched since `quietSince`, oldest first. The cron
 * runs the pipeline again for each (every step is status-guarded, and the
 * poster looks for a committed sale before it posts again).
 */
export async function stuckOrders(
  supabase: SupabaseClient,
  quietSince: string,
  limit = 20
): Promise<StuckOrder[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('id, status, posting_attempts, failure_code')
    .or(STUCK_ORDERS_FILTER)
    .lt('updated_at', quietSince)
    .order('created_at')
    .limit(limit)
  // Never silent: a filter PostgREST rejects would otherwise look like "nothing is stuck".
  if (error) console.error('ALARM: the stuck-orders query failed, no order was resumed:', error.message)
  return (data ?? []) as StuckOrder[]
}

/**
 * Bag purchases whose receipt did not go out (the mail service was down at the
 * time), by order number: a card of theirs was finished before `quietSince`
 * and carries no receipt stamp. The cron sends the receipt for each, for
 * purchases made since `since`.
 *
 * A card finished later than that may belong to a purchase that is still being
 * issued: the run issuing the cards sends the receipt itself when the last one
 * is done, and a second sender beside it is how a buyer gets two. Seen
 * 2026-12-03 (MO-000401, three cards): the cron ran four seconds after the
 * payment and sent the receipt while the third card was being sold.
 */
export async function purchasesOwedAReceipt(
  supabase: SupabaseClient,
  quietSince: string,
  since: string,
  limit = 40
): Promise<string[]> {
  const { data, error } = await supabase
    .from('gc_orders')
    .select('order_number')
    .eq('status', 'fulfilled')
    .is('receipt_sent_at', null)
    .like('order_number', 'MO-%-G%')
    .lt('fulfilled_at', quietSince)
    .gte('created_at', since)
    .limit(limit)
  if (error) console.error('cron orders: the unsent-receipts query failed, no receipt was retried:', error.message)
  const numbers = (data ?? []).map((row) => parentOrderNumber(row.order_number as string))
  return [...new Set(numbers.filter((number): number is string => !!number))]
}
