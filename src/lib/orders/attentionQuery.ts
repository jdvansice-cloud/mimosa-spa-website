// The "necesitan atención" rule (lib/orders/paidStatus.ts) as the database
// needs it. One part of the rule is about the order's card payment, which is
// in another table, so the filter takes a lookup first.

import type { SupabaseClient } from '@supabase/supabase-js'
import { HOLD_OPEN_STATUSES, VALUE_MISMATCH_PREFIX, attentionFilter } from './paidStatus'
import { parentOrderNumber } from './giftCardItems'

/**
 * Lost slots whose card hold is not recorded as released: holdNotReleased, as
 * a query. `!inner` keeps an order only when it has a card row that passes the
 * two `order_payments.` filters.
 */
export async function openHoldOrderIds(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_payments!inner(status)')
    .eq('status', 'cancelled')
    .eq('failure_code', 'slot_lost_voided')
    .eq('order_payments.kind', 'tilopay')
    .in('order_payments.status', [...HOLD_OPEN_STATUSES])
  if (error) {
    // The rest of the filter still stands: paid orders that are stuck must
    // not drop out of the list because this one lookup failed.
    console.error('ALARM: could not look up lost slots with an unreleased hold; they are missing from "necesitan atención":', error.message)
    return []
  }
  return (data ?? []).map((o) => o.id as string)
}

/**
 * Purchases with a card issued in Mindbody for another value than it shows:
 * cardValueMismatch, as a query. The note is on the card's own row (gc_orders),
 * whose number is the purchase's plus `-G<n>`.
 */
export async function valueMismatchOrderIds(supabase: SupabaseClient): Promise<string[]> {
  const fail = (message: string): string[] => {
    // The rest of the filter still stands, as for the holds above.
    console.error('ALARM: could not look up gift cards issued for another value; they are missing from "necesitan atención":', message)
    return []
  }
  try {
    const { data: cards, error } = await supabase
      .from('gc_orders')
      .select('order_number')
      .like('mindbody_error', `${VALUE_MISMATCH_PREFIX}%`)
    if (error) return fail(error.message)
    const parents = [...new Set(
      (cards ?? []).map((c) => parentOrderNumber(c.order_number as string)).filter((n): n is string => n !== null)
    )]
    if (parents.length === 0) return []
    const { data: orders, error: ordersError } = await supabase.from('orders').select('id').in('order_number', parents)
    if (ordersError) return fail(ordersError.message)
    return [...new Set((orders ?? []).map((o) => o.id as string))]
  } catch (e) {
    // A lookup that cannot run must not take the whole list down with it.
    return fail(e instanceof Error ? e.message : String(e))
  }
}

/** The complete filter, for `.or(...)` on `orders`. */
export async function attentionFilterFor(supabase: SupabaseClient): Promise<string> {
  return attentionFilter(await openHoldOrderIds(supabase), await valueMismatchOrderIds(supabase))
}
