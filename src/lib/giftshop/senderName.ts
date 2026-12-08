import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'

/** The longest "De parte de" name a card keeps; the database refuses a longer one. */
export const SENDER_NAME_MAX = 80

/**
 * The first `max` characters of `text`, counted as characters and not as
 * UTF-16 units: a cut through an emoji would leave half of it, which Postgres
 * refuses as invalid text and the buyer's payment would fail.
 */
export function cutCodePoints(text: string, max: number): string {
  return text.length <= max ? text : Array.from(text).slice(0, max).join('')
}

/**
 * The name a buyer typed for "De parte de", as it is stored: trimmed, inner
 * white space collapsed, cut to 80 (the buyer has paid, so we cut rather than
 * refuse). null when it is empty or not text.
 */
export function cleanSenderName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = cutCodePoints(raw.replace(/\s+/g, ' ').trim(), SENDER_NAME_MAX).trim()
  return name || null
}

/** Who the card says it is from: the name typed for it, else the buyer's name, else the buyer's email. */
export function shownSender(o: { from_name?: string | null; buyer_name?: string | null; buyer_email?: string | null }): string {
  return o.from_name?.trim() || o.buyer_name?.trim() || o.buyer_email?.trim() || ''
}

/**
 * Whether the database has the sender-name columns (migration 20261208_gc_from_name
 * is run by hand, after the code ships). Until it is, nothing may name them:
 * an insert naming a missing column is refused and the customer cannot pay.
 * It asks about gc_orders.from_name only, while the bag writes order_items.gc_from_name:
 * that is safe because one migration adds both, and a migration that splits them
 * must change this check.
 * Asked once per request by the caller; never throws, and any answer but a
 * clean read counts as "not there".
 */
export async function senderNameAvailable(client: SupabaseClient): Promise<boolean> {
  try {
    const { error } = await client.from('gc_orders').select('from_name').limit(0)
    if (error) {
      if (!isMissingColumn(error)) console.error('sender name column could not be checked:', error.message)
      return false
    }
    return true
  } catch (e) {
    console.error('sender name column could not be checked:', e instanceof Error ? e.message : e)
    return false
  }
}
