// The "necesitan atención" rule (lib/orders/paidStatus.ts) as the database
// needs it. One part of the rule is about the order's card payment, which is
// in another table, so the filter takes a lookup first.

import type { SupabaseClient } from '@supabase/supabase-js'
import { HOLD_OPEN_STATUSES, attentionFilter } from './paidStatus'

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

/** The complete filter, for `.or(...)` on `orders`. */
export async function attentionFilterFor(supabase: SupabaseClient): Promise<string> {
  return attentionFilter(await openHoldOrderIds(supabase))
}
