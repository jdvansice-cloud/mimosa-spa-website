import type { SupabaseClient } from '@supabase/supabase-js'
import { parentOrderNumber } from '@/lib/orders/giftCardItems'
import type { PickupRow } from '@/lib/giftshop/pickup'

/** The gc_orders columns the pick-up screens read (all after the migration but the first ones). */
export interface PickupOrderRow {
  id: string
  order_number: string
  status: string
  paid_at: string | null
  gift_card_id: string | null
  pickup_config_id?: string | null
  pickup_ready_at?: string | null
  pickup_ready_by?: string | null
  pickup_ready_notified_at?: string | null
  pickup_delivered_at?: string | null
  pickup_delivered_by?: string | null
  pickup_delivered_to?: string | null
  refunded_at?: string | null
  refund_amount_cents?: number | null
  [key: string]: unknown
}

/**
 * The read named a column the database does not have: the pick-up migration
 * has not been run. Postgres answers 42703 (undefined_column) for a selected
 * or filtered column, and PostgREST passes it through; PGRST204 is PostgREST's
 * own "column not in the schema cache", which a write naming the column gets.
 */
export function isMissingColumn(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

/** The number the buyer knows the purchase by: the bag order (MO-…) for a bag card, else the shop order. */
export function purchaseNumber(o: Pick<PickupOrderRow, 'order_number'>): string {
  return parentOrderNumber(o.order_number) ?? o.order_number
}

export function toPickupRow(o: PickupOrderRow, refunded: boolean): PickupRow {
  return {
    pickup_config_id: o.pickup_config_id ?? null,
    pickup_ready_at: o.pickup_ready_at ?? null,
    pickup_delivered_at: o.pickup_delivered_at ?? null,
    order_status: o.status,
    refunded,
  }
}

/**
 * Which of these cards belong to a purchase with a refund, partial included.
 *
 *  - The card's own row (gc_orders): `status = 'refunded'`, or `refunded_at` /
 *    a `refund_amount_cents` above zero (the columns a standalone shop order,
 *    GC…, has for it; nothing else records a refund for one).
 *  - A bag card (`<MO-number>-G<n>`): its purchase is the orders row of that
 *    number. The refund action of /admin/pedidos sets `orders.status =
 *    'refunded'` and the refunded payment's `order_payments.status =
 *    'refunded'`, whatever amount was sent back; either one counts.
 *
 * `null` when the purchases or their payments cannot be read: a card is never
 * shown as "no refund" on a guess.
 */
export async function refundedCardOrders(
  supabase: SupabaseClient,
  rows: PickupOrderRow[],
): Promise<Set<string> | null> {
  const refunded = new Set<string>()
  for (const r of rows) {
    if (r.status === 'refunded' || r.refunded_at || (r.refund_amount_cents ?? 0) > 0) refunded.add(r.id)
  }
  const parents = [...new Set(rows.map(r => parentOrderNumber(r.order_number)).filter((n): n is string => !!n))]
  if (parents.length === 0) return refunded

  const { data: purchases, error } = await supabase
    .from('orders')
    .select('id, order_number, status')
    .in('order_number', parents)
  if (error || !purchases) {
    console.error('pick-up: purchases could not be read for refunds:', error?.message ?? 'no rows')
    return null
  }
  const refundedNumbers = new Set<string>()
  for (const p of purchases) if (p.status === 'refunded') refundedNumbers.add(p.order_number as string)

  const ids = purchases.map(p => p.id as string)
  if (ids.length > 0) {
    const { data: payments, error: paymentsError } = await supabase
      .from('order_payments')
      .select('order_id, status')
      .in('order_id', ids)
    if (paymentsError || !payments) {
      console.error('pick-up: payments could not be read for refunds:', paymentsError?.message ?? 'no rows')
      return null
    }
    const numberOf = new Map(purchases.map(p => [p.id as string, p.order_number as string]))
    for (const pay of payments) {
      if (pay.status === 'refunded') refundedNumbers.add(numberOf.get(pay.order_id as string) ?? '')
    }
  }

  for (const r of rows) {
    const parent = parentOrderNumber(r.order_number)
    if (parent && refundedNumbers.has(parent)) refunded.add(r.id)
  }
  return refunded
}
