import type { BagSession } from '@/lib/bag/store'
import { isLinkOnlyRefusal, linkOnlyRefusalText } from '@/lib/mailer/offers'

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
  /** An offer code from an email (`?oferta=`): the reserve route checks it and, when it holds, notes it on the appointment. */
  offerCode?: string
  /** A couples appointment: the companion's name (typed at checkout) and treatment; `services` is the booker's. */
  couples?: {
    companionName: string
    companionService: { sessionTypeId: number; name: string; duration?: number }
    /** Present exactly when the booker has an add-on (the second entry of `services`). */
    companionAddon?: { sessionTypeId: number; name: string; duration?: number }
  }
}

/**
 * The bag's appointment as the reserve route reads it. The promotion goes by
 * id only (R6: the route loads it); no discount, client, name or phone is
 * sent (the client comes from the session, and paying at the spa takes no
 * online discount).
 *
 * A couples appointment always goes with its `couples` part, so it can never be
 * booked as one person's: no therapist is sent or asked for (the route pairs
 * two), and a missing name goes empty for the route to refuse. The companion's
 * treatment goes by id and name only (the route reads its length itself).
 */
export function reserveRequestBody(
  session: BagSession,
  giftCode: string | null,
  companionName?: string,
  offerCode?: string | null,
): ReserveRequestBody {
  const couples = session.couples
  return {
    locationId: session.locationId,
    locationName: session.locationName,
    services: session.services.map((s) => ({
      sessionTypeId: s.sessionTypeId,
      name: s.name,
      ...(s.durationMinutes ? { duration: s.durationMinutes } : {}),
    })),
    ...(session.staffId !== undefined && !couples ? { staffId: session.staffId } : {}),
    staffRequested: !couples && !!session.staffRequested,
    startDateTime: session.startDateTime,
    ...(session.promotionId ? { promotion: { id: session.promotionId } } : {}),
    ...(giftCode ? { giftCode } : {}),
    ...(offerCode ? { offerCode } : {}),
    ...(couples
      ? {
          couples: {
            companionName: companionName ?? '',
            // The lengths the bag showed (the booker's rides in `services`), so the route can refuse a catalogue that moved since.
            companionService: {
              sessionTypeId: couples.companionService.sessionTypeId,
              name: couples.companionService.name,
              ...(couples.companionService.durationMinutes ? { duration: couples.companionService.durationMinutes } : {}),
            },
            ...(couples.companionAddon
              ? {
                  companionAddon: {
                    sessionTypeId: couples.companionAddon.sessionTypeId,
                    name: couples.companionAddon.name,
                    ...(couples.companionAddon.durationMinutes ? { duration: couples.companionAddon.durationMinutes } : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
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
  /** `field`: the error belongs under that field (the companion's name), not in the page's error line. */
  | { kind: 'error'; message: string; field?: 'companionName' }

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
  // A link-only promotion (an email's link) without its own code, or with one
  // refused: why, in the page's language (the route's `error` is Spanish).
  if (status === 409 && isLinkOnlyRefusal(b.offerRefusal)) {
    const weekdays = Array.isArray(b.weekdays) && b.weekdays.every((d) => Number.isInteger(d)) ? (b.weekdays as number[]) : undefined
    return { kind: 'error', message: linkOnlyRefusalText(b.offerRefusal, en, weekdays) }
  }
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
  // A couples appointment the route no longer accepts as it is (a treatment
  // unticked or changed since): it is changed from the bag.
  if (status === 400 && b.error === 'couples_invalid') {
    return {
      kind: 'error',
      message: en
        ? 'This couples appointment is no longer available as chosen. Change it from your bag.'
        : 'Esta cita en pareja ya no está disponible así. Cámbiala desde tu bolsa.',
    }
  }
  if (status === 400 && b.error === 'companion_name') {
    return {
      kind: 'error',
      message: en ? "Enter your companion's name" : 'Escribe el nombre de tu acompañante',
      field: 'companionName',
    }
  }
  const message = typeof b.error === 'string' && b.error ? b.error : en ? GENERIC.en : GENERIC.es
  return { kind: 'error', message }
}
