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
 * for De parte de when there is one, and nobody otherwise (the owner,
 * 8 December 2026: an empty optional field does not appear, on the certificate
 * or on the gift card).
 */
export function pictureSourceForCard(card: PictureCard, order: { from_name?: string | null } | null): PictureSource {
  return {
    recipientName: card.recipient_name ?? '',
    // Only a name typed for De parte de: with none, neither picture says who it is from.
    senderName: order?.from_name?.trim() || '',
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
 * card. A read that fails throws: it must not look like "no card", nor show the
 * buyer where a sender name may exist. The one exception is the order's
 * from_name column, which a database that has not run its migration yet does
 * not have: then no sender is shown.
 */
export async function loadGiftPictureCard(
  client: SupabaseClient,
  token: string
): Promise<{ kind: PictureKind; source: PictureSource } | null> {
  if (!token || token.length < 8) return null
  const { data: card, error: cardError } = await client
    .from('gift_cards')
    .select(
      'id, serial, recipient_name, buyer_name, amount_cents, gift_treatment_names, print_amount, message, mindbody_barcode_id, expires_at, voided_at'
    )
    .eq('view_token', token)
    .maybeSingle()
  if (cardError) throw new Error(`the gift card could not be read: ${cardError.message ?? cardError.code}`)
  if (!card || card.voided_at) return null

  // A card has one order; the order by only makes the choice defined.
  const { data: order, error: orderError } = await client
    .from('gc_orders')
    .select('from_name')
    .eq('gift_card_id', card.id)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (orderError && !isMissingColumn(orderError)) {
    throw new Error(`the order of the gift card could not be read: ${orderError.message ?? orderError.code}`)
  }
  return { kind: pictureKind(card), source: pictureSourceForCard(card, orderError ? null : order) }
}
