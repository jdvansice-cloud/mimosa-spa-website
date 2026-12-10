import { sanitizeGiftCode } from '@/lib/giftshop/giftCode'

// `/reservar` keeps its address with the booking panel: emails, WhatsApp,
// Camila and campaigns link to it. What its query asks for, read the same way
// today's widget reads it (BookingPageContent).

/** Where a campaign code waits for checkout (`?promo=`), as today. */
export const PROMO_STORAGE_KEY = 'mimosa-promo'

const PROMO_RE = /^[A-Za-z0-9_-]{3,32}$/
const DIGITS = /^\d+$/
// Promotion ids are UUIDs; anything else never goes into a request path.
const PROMOTION_ID = /^[A-Za-z0-9-]{1,64}$/

const positiveId = (raw: string | null): number | null => {
  if (!raw || !DIGITS.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** What the panel opens on, in this order: `?replace=`, `?promotionId=`, `?couples=1`, `?serviceId=`. */
export type ReservarOpen =
  /** Reschedule mode. A `replace` that isn't an appointment number is null: "can't be changed here". */
  | { kind: 'reschedule'; appointmentId: number | null }
  | { kind: 'promotion'; promotionId: string }
  /** Couples mode (only `couples=1`); `serviceId` is the treatment to preselect "Para ti", when it is a number. */
  | { kind: 'couples'; serviceId: number | null }
  | { kind: 'service'; serviceId: number }
  | null

export interface ReservarQuery {
  open: ReservarOpen
  /** `?promo=CODE`, upper case, kept for checkout. */
  promoCode: string | null
  /** `?gc=SERIAL`, kept for the appointment note. */
  giftCode: string | null
}

export function parseReservarParams(p: { get(name: string): string | null }): ReservarQuery {
  const promo = p.get('promo')
  const promoCode = promo && PROMO_RE.test(promo) ? promo.toUpperCase() : null
  const giftCode = sanitizeGiftCode(p.get('gc'))

  const replace = p.get('replace')
  const promotionId = p.get('promotionId')
  const serviceId = positiveId(p.get('serviceId'))
  let open: ReservarOpen = null
  if (replace) open = { kind: 'reschedule', appointmentId: positiveId(replace) }
  else if (promotionId && PROMOTION_ID.test(promotionId)) open = { kind: 'promotion', promotionId }
  else if (p.get('couples') === '1') open = { kind: 'couples', serviceId }
  else if (serviceId !== null) open = { kind: 'service', serviceId }

  return { open, promoCode, giftCode }
}
