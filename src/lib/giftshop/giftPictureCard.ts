import type { SupabaseClient } from '@supabase/supabase-js'
import { pictureKind, type PictureKind, type PictureSource } from '@/lib/giftshop/giftPicture'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'

export interface PictureCard {
  recipient_name: string | null
  buyer_name: string | null
  amount_cents: number
  gift_treatment_names: string[] | null
  print_amount: boolean | null
  message: string | null
  serial: string
  mindbody_barcode_id: string | null
  expires_at: string | null
}

/**
 * What the picture says for a card. The code is the Mindbody barcode when it is
 * registered, else our serial (as the card page does); "from" is the name typed
 * for De parte de when there is one, else the buyer.
 */
export function pictureSourceForCard(card: PictureCard, order: { from_name?: string | null } | null): PictureSource {
  return {
    recipientName: card.recipient_name ?? '',
    senderName: order?.from_name?.trim() || card.buyer_name || '',
    treatmentNames: card.gift_treatment_names,
    amountCents: card.amount_cents,
    printAmount: card.print_amount,
    message: card.message,
    code: card.mindbody_barcode_id || card.serial,
    validUntil: card.expires_at,
  }
}

/**
 * The picture for the card behind a view link, or null for an unknown or voided
 * card. The sender name comes from the order's from_name column, which a
 * database that has not run its migration yet does not have: then the buyer's
 * name stands in.
 */
export async function loadGiftPictureCard(
  client: SupabaseClient,
  token: string
): Promise<{ kind: PictureKind; source: PictureSource } | null> {
  if (!token || token.length < 8) return null
  const { data: card } = await client
    .from('gift_cards')
    .select(
      'id, serial, recipient_name, buyer_name, amount_cents, gift_treatment_names, print_amount, message, mindbody_barcode_id, expires_at, voided_at'
    )
    .eq('view_token', token)
    .single()
  if (!card || card.voided_at) return null

  const { data: order, error } = await client
    .from('gc_orders')
    .select('from_name')
    .eq('gift_card_id', card.id)
    .limit(1)
    .maybeSingle()
  // Only a missing column is tolerated; any other failure also falls back to
  // the buyer's name, since the picture is still right without the sender's.
  const fromName = error && !isMissingColumn(error) ? null : order
  return { kind: pictureKind(card), source: pictureSourceForCard(card, fromName ?? null) }
}
