import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'

/** The longest "De parte de" name a card keeps; the database refuses a longer one. */
export const SENDER_NAME_MAX = 80

/**
 * The name a buyer typed for "De parte de", as it is stored: trimmed, inner
 * white space collapsed, cut to 80 (the buyer has paid, so we cut rather than
 * refuse). null when it is empty or not text.
 */
export function cleanSenderName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, SENDER_NAME_MAX).trim()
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
