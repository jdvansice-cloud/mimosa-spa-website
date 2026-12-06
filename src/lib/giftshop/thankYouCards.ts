// The gift cards of a purchase as the thank-you page shows them. The buyer
// lands there as soon as the payment is recorded; the cards are issued after
// that, one by one, a few seconds each. So every card is listed from the
// purchase's own lines, and gets its link when it exists. Pure (no I/O).

import { cardValueLine, isSelfDelivery, thankYouSentence, type ThankYouOrder } from './thankYou'
import { positionInPurchase, type CardPosition } from './cardNumbering'
import { lineDelivery } from './delivery'

/** A gift-card line of the order (order_items). */
export interface ThankYouLine {
  name_es: string
  name_en: string | null
  gc_recipient_name: string | null
  gc_recipient_email: string | null
  gc_recipient_phone?: string | null
  gc_delivery_method?: string | null
  gc_delivery_date: string | null
  /** A pick-up card's spa (pick-up migration); read only where the column may be absent. */
  gc_pickup_config_id?: string | null
  item_type?: string
  gc_catalog_item_id?: string | null
  total_cents?: number
  tax_cents?: number
}

/**
 * A treatment gift card's line: the checkout stores no catalogue item for a
 * card built from treatments (every other gift card is a catalogue item), and
 * its price always carries the treatments' ITBMS.
 */
export function isTreatmentCardLine(
  l: { item_type?: string; gc_catalog_item_id?: string | null; tax_cents?: number }
): boolean {
  return l.item_type === 'gift_card' && l.gc_catalog_item_id === null && (l.tax_cents ?? 0) > 0
}

/** A card's own row (gc_orders `<order>-G<n>`), once the pipeline made it. */
export interface IssuedCard extends ThankYouOrder {
  id: string
  order_number: string
  item_name: string | null
  gift_card_id: string | null
  receipt_sent_at?: string | null
}

export interface ThankYouCard {
  key: string
  /** "1 de 2"; null for a single card. */
  position: CardPosition | null
  name: string | null
  sentence: string
  /** The card's page (/gift/<token>). Null until the card exists. */
  token: string | null
  selfDelivery: boolean
  /** Under a card that has no link yet: what is happening to it. */
  waitingNote: string | null
  /** A treatment card, once issued: what it holds, one treatment per line. The key is set only then. */
  treatments?: string | null
  /** A treatment card: "Valor de la gift card: $230.05", from its line. The key is set only then. */
  valueLine?: string
}

export interface ThankYouCards {
  cards: ThankYouCard[]
  /** The buyer's receipt went out (it does once every card exists). */
  receiptSent: boolean
  /** Something is still on its way and should be here shortly: the page reloads itself. */
  preparing: boolean
}

/**
 * How long after the payment a missing card is still "a few seconds" away.
 * Issuing takes about 4 s per card and a purchase holds ten at most; past this
 * the run after the payment did not finish and the cron (every 10 min) will.
 */
export const PREPARING_WINDOW_MS = 2 * 60 * 1000

export function thankYouCards(input: {
  orderNumber: string
  buyer: { name: string | null; email: string | null }
  /** The order's gift-card lines, in order. */
  lines: ThankYouLine[]
  /** The cards' own rows, as far as they exist. */
  issued: IssuedCard[]
  /** view_token by gift_cards id. */
  tokens: Map<string, string>
  /** Formatted treatments by gift_cards id; only treatment cards have one. */
  treatments?: Map<string, string>
  /** Spa names by gift_card_serial_config id, for pick-up cards; a missing name reads "el spa". */
  spaNames?: Map<string, string>
  /** When the payment was recorded (orders.captured_at); null when the order was never charged. */
  paidAt: string | null
  now: Date
  locale: 'es' | 'en'
}): ThankYouCards {
  const { orderNumber, buyer, lines, issued, tokens, treatments, spaNames, paidAt, now, locale } = input
  const en = locale === 'en'
  const byNumber = new Map(issued.map((c) => [c.order_number, c]))
  // No payment time means the order was never charged (a service order whose
  // capture failed still counts as paid for this page): no card is seconds away.
  const recentlyPaid = !!paidAt && now.getTime() - Date.parse(paidAt) < PREPARING_WINDOW_MS

  const waitingNote = recentlyPaid
    ? en
      ? 'We are preparing it: its link will appear here in a few seconds.'
      : 'La estamos preparando: su enlace aparece aquí en unos segundos.'
    : en
      ? 'This is taking longer than usual. Its link will reach you with the receipt by email in a few minutes.'
      : 'Está tardando más de lo normal. Su enlace te llega con el comprobante por correo en unos minutos.'

  const cards = lines.map((line, n): ThankYouCard => {
    const row = byNumber.get(`${orderNumber}-G${n + 1}`)
    const token = row?.gift_card_id ? tokens.get(row.gift_card_id) ?? null : null
    // Before its row exists the card is described from the line, the way the
    // row will be written (orders/giftCardItems.ts giftCardChildRow).
    const described: ThankYouOrder = row ?? {
      recipient_name: line.gc_recipient_name ?? buyer.name ?? buyer.email ?? '',
      recipient_email: line.gc_recipient_email,
      recipient_phone: line.gc_recipient_phone ?? null,
      ...lineDelivery(line),
    }
    // The spa of a pick-up card comes from its line, issued or not.
    const pickupId = line.gc_delivery_method === 'pickup' ? line.gc_pickup_config_id ?? null : null
    const card: ThankYouOrder = pickupId ? { ...described, pickup_config_id: pickupId } : described
    const selfDelivery = isSelfDelivery(card)
    // "Here is the card" is only true once there is a card to hand over.
    const sentence =
      selfDelivery && !token
        ? en
          ? `We are preparing ${card.recipient_name}'s gift card.`
          : `Estamos preparando la gift card para ${card.recipient_name}.`
        : thankYouSentence(card, locale, card.pickup_config_id ? spaNames?.get(card.pickup_config_id) : null)
    const held = row?.gift_card_id ? treatments?.get(row.gift_card_id) : undefined
    // The value put on the card, as on the receipt; never an ITBMS figure.
    const valueLine = isTreatmentCardLine(line) ? cardValueLine(line.total_cents ?? 0, locale) : null
    return {
      key: row?.id ?? `line-${n + 1}`,
      position: positionInPurchase(n, lines.length),
      // From the line, issued or not: the card's own row keeps the Spanish name only.
      name: (en ? line.name_en : null) || line.name_es,
      sentence,
      token,
      selfDelivery,
      waitingNote: token ? null : waitingNote,
      ...(held ? { treatments: held } : {}),
      ...(valueLine ? { valueLine } : {}),
    }
  })

  const receiptSent = lines.length > 0 && lines.every((_, n) => !!byNumber.get(`${orderNumber}-G${n + 1}`)?.receipt_sent_at)
  const allIssued = cards.every((c) => !!c.token)
  return { cards, receiptSent, preparing: recentlyPaid && (!allIssued || !receiptSent) }
}
