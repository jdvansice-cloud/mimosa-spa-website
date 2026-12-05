import { usd, usdWhole } from '@/lib/money'

/**
 * "Valor de la gift card: $230.05": the value put on a treatment card, the
 * same on the receipt and the thank-you page. After the payment a gift card is
 * a value and nothing mentions ITBMS (owner, 4 Dec 2026).
 */
export function cardValueLine(valueCents: number, locale: string): string {
  return `${locale === 'en' ? 'Gift card value' : 'Valor de la gift card'}: ${usd(valueCents)}`
}

// One sentence for the post-payment page: who receives the card, through
// which channel, and when. Built from the order row, no other input.
export interface ThankYouOrder {
  recipient_name: string
  recipient_email: string | null
  recipient_phone: string | null
  delivery_email: boolean
  delivery_whatsapp: boolean
  scheduled_send_at: string | null
  buyer_email?: string | null
  /** A physical card picked up at a spa (gc_orders.pickup_config_id, pick-up migration); absent on every other card. */
  pickup_config_id?: string | null
}

// Order statuses that mean the money is in; anything else is "confirming".
const PAID_STATUSES = ['captured', 'posted', 'invoiced', 'fulfilled', 'booked']
export function isPaidStatus(status: string | null | undefined): boolean {
  return !!status && PAID_STATUSES.includes(status)
}

// wa.me link the buyer uses to forward a self-delivered card.
export function giftForwardUrl(giftUrl: string, locale: 'es' | 'en'): string {
  const text = locale === 'en'
    ? `A Mimosa Spa gift for you 🎁 ${giftUrl}`
    : `Un regalo de Mimosa Spa para ti 🎁 ${giftUrl}`
  return `https://wa.me/?text=${encodeURIComponent(text)}`
}

/**
 * "You paid X and get Y" for a card that is worth more than it cost, or null
 * when value and price are the same (baseAmountCents is the pre-tax price).
 */
export function discountLine(o: {
  faceValueCents: number | null | undefined
  baseAmountCents: number
  totalCents: number
  itbmsCents: number
  locale: string | null | undefined
}): string | null {
  if (!o.faceValueCents || o.faceValueCents <= o.baseAmountCents) return null
  // A full-price experience card is worth its tax-inclusive total: nothing was discounted.
  if (o.itbmsCents > 0 && o.faceValueCents <= o.totalCents) return null
  const en = o.locale === 'en'
  const usd = usdWhole
  // "Compra 100, recibe 120": always in dollars, the way the spa advertises
  // these cards (seasonal and Privilege alike), never as a percentage.
  return en
    ? `You paid ${usd(o.totalCents)} and get ${usd(o.faceValueCents)}`
    : `Pagaste ${usd(o.totalCents)} y recibes ${usd(o.faceValueCents)}`
}

export function isPickup(o: Pick<ThankYouOrder, 'pickup_config_id'>): boolean {
  return !!o.pickup_config_id
}

/** No channel and no spa: the buyer hands the card over. A pick-up card has no channel either, but it is not that. */
export function isSelfDelivery(o: ThankYouOrder): boolean {
  return !o.delivery_email && !o.delivery_whatsapp && !isPickup(o)
}

/**
 * "Para recoger en {sede}: te avisaremos por correo cuando esté lista." The
 * same line on the pay step, the bag, the thank-you page and the receipt. A
 * spa whose name could not be read is "el spa".
 */
export function pickupLine(spaName: string | null | undefined, locale: string): string {
  const name = spaName?.trim()
  return locale === 'en'
    ? `To pick up at ${name || 'the spa'}: we will let you know by email when it is ready.`
    : `Para recoger en ${name || 'el spa'}: te avisaremos por correo cuando esté lista.`
}

export function longDateLabel(iso: string, locale: 'es' | 'en'): string {
  const d = new Date(iso)
  return locale === 'en'
    ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/Panama' })
    : d.toLocaleDateString('es-PA', { day: 'numeric', month: 'long', timeZone: 'America/Panama' })
}

export function thankYouSentence(o: ThankYouOrder, locale: 'es' | 'en', spaName?: string | null): string {
  const en = locale === 'en'
  if (isPickup(o)) return pickupLine(spaName, locale)
  if (isSelfDelivery(o)) {
    return en
      ? `Here is ${o.recipient_name}'s gift card. Share it whenever you like.`
      : `Aquí tienes la gift card para ${o.recipient_name}. Envíasela cuando quieras.`
  }
  const channel = o.delivery_email
    ? { es: 'por correo', en: 'by email', contact: o.recipient_email ?? '' }
    : { es: 'por WhatsApp', en: 'by WhatsApp', contact: o.recipient_phone ? `+${o.recipient_phone}` : '' }
  const when = o.scheduled_send_at
    ? en ? `on ${longDateLabel(o.scheduled_send_at, 'en')}` : `el ${longDateLabel(o.scheduled_send_at, 'es')}`
    : en ? 'in the next few minutes' : 'en los próximos minutos'
  return en
    ? `${o.recipient_name} will receive the gift card ${channel.en} (${channel.contact}) ${when}.`
    : `${o.recipient_name} recibirá su gift card ${channel.es} (${channel.contact}) ${when}.`
}
