import type { BagSession } from '@/lib/bag/store'

// Pay at the spa: what checkout sends to POST /api/checkout/reserve, and what
// each answer means for the page.

export interface ReserveRequestBody {
  locationId: number
  locationName: string
  services: Array<{ sessionTypeId: number; name: string; duration?: number }>
  staffId?: number
  staffRequested: boolean
  startDateTime: string
  promotion?: { id: string }
  giftCode?: string
}

/**
 * The bag's appointment as the reserve route reads it. The promotion goes by
 * id only (R6: the route loads it); no discount, client, name or phone is
 * sent (the client comes from the session, and paying at the spa takes no
 * online discount).
 */
export function reserveRequestBody(session: BagSession, giftCode: string | null): ReserveRequestBody {
  return {
    locationId: session.locationId,
    locationName: session.locationName,
    services: session.services.map((s) => ({
      sessionTypeId: s.sessionTypeId,
      name: s.name,
      ...(s.durationMinutes ? { duration: s.durationMinutes } : {}),
    })),
    ...(session.staffId !== undefined ? { staffId: session.staffId } : {}),
    staffRequested: !!session.staffRequested,
    startDateTime: session.startDateTime,
    ...(session.promotionId ? { promotion: { id: session.promotionId } } : {}),
    ...(giftCode ? { giftCode } : {}),
  }
}

export type ReserveOutcome =
  | { kind: 'booked'; confirmationNumber: string }
  /** The session is gone (expired, other device): show the sign-in again. */
  | { kind: 'sign-in' }
  /** The time was taken since it went into the bag: "Elige otra hora". */
  | { kind: 'slot-lost' }
  /** The rules now say this appointment is paid online (settings changed since the page loaded). */
  | { kind: 'pay-online'; reason: string; message: string }
  | { kind: 'error'; message: string }

const GENERIC = {
  es: 'No pudimos completar la reserva. Intenta de nuevo.',
  en: 'We could not complete the booking. Please try again.',
}

/** What the reserve route's answer means. Any 2xx is a booking: it is never offered again. */
export function reserveOutcome(status: number, body: unknown, en = false): ReserveOutcome {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  if (status >= 200 && status < 300) {
    return { kind: 'booked', confirmationNumber: typeof b.confirmationNumber === 'string' ? b.confirmationNumber : '' }
  }
  // Only the reserve route's own session check asks to sign in (`signIn: true`).
  // Any other 401 is the site's fault: showing the sign-in for it again would
  // send the client round in a loop.
  if (status === 401 && b.signIn === true) return { kind: 'sign-in' }
  if (status === 409 && b.timeUnavailable === true) return { kind: 'slot-lost' }
  if (status === 409 && typeof b.reason === 'string' && b.reason) {
    return {
      kind: 'pay-online',
      reason: b.reason,
      message: en ? 'This appointment must be paid online.' : 'Esta cita debe pagarse en línea.',
    }
  }
  if (status === 400 && b.error === 'promotion_invalid') {
    return {
      kind: 'error',
      message: en ? 'This promotion is no longer available.' : 'La promoción ya no está disponible.',
    }
  }
  const message = typeof b.error === 'string' && b.error ? b.error : en ? GENERIC.en : GENERIC.es
  return { kind: 'error', message }
}
