import { offerRefusalText, type OfferRefusal } from './offers'

// What checkout's offer line (OfferCodeChip) says for GET /api/offers/check's
// answer. Anything that is not a clear answer says nothing: the line is never
// in the way of booking.

const REFUSALS: readonly OfferRefusal[] = ['not_found', 'inactive', 'expired', 'weekday', 'used', 'not_first_visit']

export interface OfferChipLine {
  /** The offer holds for this appointment (else the line says why not). */
  ok: boolean
  text: string
}

export function offerChipLine(answer: unknown, en: boolean): OfferChipLine | null {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null
  const a = answer as Record<string, unknown>
  if (a.ok === true) {
    const name = typeof a.offerName === 'string' ? a.offerName.trim() : ''
    return name ? { ok: true, text: `${en ? 'Offer' : 'Oferta'}: ${name}` } : null
  }
  if (a.ok === false && REFUSALS.includes(a.reason as OfferRefusal)) {
    const weekdays =
      Array.isArray(a.weekdays) && a.weekdays.length > 0 && a.weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        ? (a.weekdays as number[])
        : undefined
    return { ok: false, text: offerRefusalText(a.reason as OfferRefusal, en, weekdays) }
  }
  return null
}
