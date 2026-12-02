// Which of several cards this is, for the person receiving them.

import type { SupabaseClient } from '@supabase/supabase-js'
import { parentOrderNumber } from '@/lib/orders/giftCardItems'
import { childIndex, positionForRecipient, type CardPosition } from './cardNumbering'

/**
 * This card's place among the cards of its purchase that reach the same person
 * on the same day ("1 de 2"), or null when it is the only one.
 *
 * Read from the purchase's own lines, not from the cards' rows: the cards of a
 * purchase are issued one after another, so when the first one is emailed the
 * second one's row does not exist yet.
 *
 * The number is a courtesy. Whatever goes wrong here, the card is still sent,
 * without one.
 */
export async function recipientPosition(
  supabase: SupabaseClient,
  childOrderNumber: string | null | undefined
): Promise<CardPosition | null> {
  const parent = parentOrderNumber(childOrderNumber)
  const index0 = childIndex(childOrderNumber)
  if (!parent || index0 == null) return null
  try {
    const { data: order } = await supabase.from('orders').select('id').eq('order_number', parent).maybeSingle()
    if (!order) return null
    const { data: lines } = await supabase
      .from('order_items')
      .select('item_type, gc_recipient_email, gc_recipient_name, gc_delivery_date, sort_order')
      .eq('order_id', order.id)
      .order('sort_order')
    const cards = ((lines ?? []) as Array<{ item_type: string; gc_recipient_email: string | null; gc_recipient_name?: string | null; gc_delivery_date: string | null }>)
      .filter(l => l.item_type === 'gift_card')
      .map(l => ({ recipientEmail: l.gc_recipient_email, recipientName: l.gc_recipient_name, sendDate: l.gc_delivery_date }))
    return positionForRecipient(cards, index0)
  } catch (e) {
    console.error(`card numbering for ${childOrderNumber} skipped:`, e instanceof Error ? e.message : e)
    return null
  }
}
