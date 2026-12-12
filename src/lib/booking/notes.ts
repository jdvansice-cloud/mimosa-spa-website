import { sanitizeOfferCode } from '@/lib/bookingPanel/reservarParams'

// Mindbody appointment note for online bookings. Parts joined by ' | '.
// Camila (the WhatsApp agent) mirrors this format; keep the order stable.

/** The longest offer name the note carries, in characters (an emoji is one). */
const OFFER_NAME_MAX = 80

/**
 * An email's offer as the note writes it: the one reading of it, by the reserve
 * route (what it sends and counts as applied) and the book route (what it
 * notes), so the two can never disagree. A checked offer is never dropped for
 * its name: spaces and line breaks are collapsed, the note's separator `|` is
 * written `/`, and a name over 80 characters is cut to 80 with `…`. null only
 * when the name is empty after that or the code is not an offer code.
 */
export function noteOffer(name: unknown, code: unknown): { name: string; code: string } | null {
  if (typeof name !== 'string') return null
  const cleanCode = sanitizeOfferCode(code)
  if (!cleanCode) return null
  const clean = name.replace(/\s+/g, ' ').replace(/\|/g, '/').trim()
  if (!clean) return null
  const chars = Array.from(clean)
  const cut = chars.length > OFFER_NAME_MAX ? `${chars.slice(0, OFFER_NAME_MAX - 1).join('').trimEnd()}…` : clean
  return { name: cut, code: cleanCode }
}

export function buildAppointmentNotes(o: {
  isPromoService: boolean
  promotionName?: string | null
  globalDiscountPercent?: number | null
  customNotes?: string | null
  giftCode?: string | null
  /** An offer from an email (checked by the reserve route): the desk honours it from this note. */
  emailOffer?: { name: string; code: string } | null
  couples?: { seat: 'booker' | 'companion'; companionName: string; bookerFirstName: string }
}): string {
  const parts: string[] = ['Reservado en línea']
  if (o.isPromoService && o.promotionName) {
    parts.push(`Promo: ${o.promotionName}`)
  } else if (o.globalDiscountPercent && o.globalDiscountPercent > 0) {
    parts.push(`Promo Online ${o.globalDiscountPercent}%`)
  }
  if (o.customNotes) parts.push(o.customNotes)
  if (o.giftCode) parts.push(`Gift card: ${o.giftCode}`)
  if (o.emailOffer) parts.push(`Oferta email: ${o.emailOffer.name} (${o.emailOffer.code})`)
  // The couples part is always last.
  if (o.couples) {
    const { seat, companionName, bookerFirstName } = o.couples
    if (seat === 'booker') {
      parts.push(`Cita en pareja con ${companionName}`)
    } else {
      parts.push(
        bookerFirstName
          ? `Acompañante: ${companionName} · cita en pareja de ${bookerFirstName}`
          : `Acompañante: ${companionName} · cita en pareja`,
      )
    }
  }
  return parts.join(' | ')
}
