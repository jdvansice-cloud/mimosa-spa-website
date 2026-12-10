import { reserveRequestBody, type ReserveRequestBody } from './reserveOutcome'
import { KNOWN_SPAS } from './spas'
import { toBagSession } from './toBagSession'
import { panelTotals } from './treatmentStep'
import type { PanelChoice, PanelTreatment } from './types'

// Reschedule mode (`/reservar?replace=ID`, spec section 7): the appointment
// check before the panel opens, the panel's choice from the old appointment,
// and "Cambiar mi cita" (POST /api/mindbody/book with replaceAppointmentId).
// The client always comes from the session on the server, never from here.

/** GET /api/booking/appointment/[id]'s `booking` (see rescheduleTarget). */
export interface RescheduleBooking {
  id: string
  locationId: number
  locationName: string | null
  appointmentStart: string
  services: Array<{ sessionTypeId: number; name?: string; duration?: number }>
  staffId: number | null
  therapistName: string | null
  staffRequested: boolean
}

export type AppointmentCheck =
  | { kind: 'open'; booking: RescheduleBooking }
  /** Nobody signed in: SignIn first, then ask again. */
  | { kind: 'sign-in' }
  /** Paid online: changed by WhatsApp in this version. */
  | { kind: 'paid' }
  /** Several separate appointments (a day of visits, a couples visit): changed by WhatsApp. */
  | { kind: 'multi-visit' }
  /** Not this client's, started, unknown or not an appointment number. */
  | { kind: 'refused' }
  /** The server or the connection failed: worth asking again. */
  | { kind: 'error' }

function readBooking(v: unknown): RescheduleBooking | null {
  if (!v || typeof v !== 'object') return null
  const b = v as Record<string, unknown>
  if (typeof b.locationId !== 'number' || !Array.isArray(b.services)) return null
  const services: RescheduleBooking['services'] = []
  for (const s of b.services as unknown[]) {
    const o = (s ?? {}) as Record<string, unknown>
    if (typeof o.sessionTypeId !== 'number') return null
    services.push({
      sessionTypeId: o.sessionTypeId,
      ...(typeof o.name === 'string' ? { name: o.name } : {}),
      ...(typeof o.duration === 'number' ? { duration: o.duration } : {}),
    })
  }
  if (services.length === 0) return null
  return {
    id: typeof b.id === 'string' ? b.id : '',
    locationId: b.locationId,
    locationName: typeof b.locationName === 'string' ? b.locationName : null,
    appointmentStart: typeof b.appointmentStart === 'string' ? b.appointmentStart : '',
    services,
    staffId: typeof b.staffId === 'number' ? b.staffId : null,
    therapistName: typeof b.therapistName === 'string' ? b.therapistName : null,
    staffRequested: b.staffRequested === true,
  }
}

/** What GET /api/booking/appointment/[id] answered. */
export function appointmentCheck(status: number, body: unknown): AppointmentCheck {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  if (status === 200) {
    const booking = readBooking(b.booking)
    return booking ? { kind: 'open', booking } : { kind: 'error' }
  }
  if (status === 401) return { kind: 'sign-in' }
  if (status === 403 && b.reason === 'paid') return { kind: 'paid' }
  if (status === 409 && b.reason === 'multi_visit') return { kind: 'multi-visit' }
  if (status === 400 || status === 403 || status === 404 || status === 409) return { kind: 'refused' }
  return { kind: 'error' }
}

export async function checkAppointment(appointmentId: number, fetchImpl: typeof fetch = fetch): Promise<AppointmentCheck> {
  try {
    const res = await fetchImpl(`/api/booking/appointment/${appointmentId}`)
    return appointmentCheck(res.status, await res.json().catch(() => null))
  } catch {
    return { kind: 'error' }
  }
}

/**
 * The panel's choice for the old appointment: its spa, treatments and
 * add-ons, and its therapist when the client had asked for one. The booking
 * row has no prices or add-on marks, so each id is looked up in the spa's
 * lists (null when a list failed): an id only the add-ons list has is an
 * add-on; prices come from the lists (display only). The booked length is
 * kept; a missing one is 0 and step 4 fills it (R2). No promotion: the row
 * doesn't say, as today's widget never carried one into a change.
 */
export function rescheduleChoice(
  b: RescheduleBooking,
  lists: { main: readonly PanelTreatment[] | null; addons: readonly PanelTreatment[] | null },
): Omit<PanelChoice, 'date' | 'time'> {
  const treatments: PanelTreatment[] = []
  const addons: PanelTreatment[] = []
  for (const s of b.services) {
    const main = lists.main?.find((r) => r.id === s.sessionTypeId)
    const extra = main ? undefined : lists.addons?.find((r) => r.id === s.sessionTypeId)
    const row = main ?? extra
    const item: PanelTreatment = {
      id: s.sessionTypeId,
      name: s.name || row?.name || '',
      durationMinutes: s.duration && s.duration > 0 ? s.duration : (row?.durationMinutes ?? 0),
      priceCents: row?.priceCents ?? 0,
      isAddon: !!extra,
    }
    if (extra) {
      if (!addons.some((a) => a.id === item.id)) addons.push(item)
    } else if (!treatments.some((t) => t.id === item.id)) {
      treatments.push(item)
    }
  }
  const spaName = b.locationName || KNOWN_SPAS.find((s) => s.id === b.locationId)?.name || ''
  return {
    location: { id: b.locationId, name: spaName },
    treatments,
    addons,
    staff:
      b.staffRequested && b.staffId !== null ? { id: b.staffId, name: b.therapistName ?? '', imageUrl: null } : null,
  }
}

export type RescheduleRequestBody = Omit<ReserveRequestBody, 'promotion' | 'giftCode'> & {
  replaceAppointmentId: number
  therapistName?: string
  totalDuration?: number
}

/**
 * "Cambiar mi cita": the new time for the old treatments, as the booking
 * route reads it, with the appointment to replace. The therapist is recorded
 * as the bag would record it (a requested one, else the slot's first free
 * one). No client, name, phone, discount, promotion or gift code.
 */
export function rescheduleRequestBody(c: PanelChoice, slotStaffIds: number[], appointmentId: number): RescheduleRequestBody {
  const session = toBagSession({ ...c, promotion: undefined }, slotStaffIds)
  const { minutes } = panelTotals(c.treatments, c.addons)
  return {
    ...reserveRequestBody(session, null),
    replaceAppointmentId: appointmentId,
    ...(session.staffRequested && session.staffName ? { therapistName: session.staffName } : {}),
    ...(minutes > 0 ? { totalDuration: minutes } : {}),
  }
}

export type RescheduleOutcome =
  /** Booked. `oldCancelled` false: the old appointment is still there (the client must ask for it to be cancelled). */
  | { kind: 'changed'; confirmationNumber: string; oldCancelled: boolean }
  /** The session is gone: SignIn, then "Cambiar mi cita" again. */
  | { kind: 'sign-in' }
  /** The time was just taken: pick another. */
  | { kind: 'slot-lost'; message: string }
  /** The appointment can't be changed here: the WhatsApp line. */
  | { kind: 'refused'; paid: boolean; message: string }
  | { kind: 'error'; message: string }

const REFUSAL_REASONS = new Set(['not_found', 'not_yours', 'paid', 'started'])

export const PAID_LINE = {
  es: 'Para cambiar una cita pagada, escríbenos por WhatsApp',
  en: 'To change a paid appointment, message us on WhatsApp',
}
export const MULTI_VISIT_LINE = {
  es: 'Esta cita tiene varios servicios. Escríbenos por WhatsApp y te ayudamos a cambiarla.',
  en: 'This appointment has several services. Message us on WhatsApp and we’ll help you change it.',
}
export const REFUSED_LINE = {
  es: 'Esta cita no se puede cambiar aquí',
  en: 'This appointment can’t be changed here',
}
/** The WhatsApp button where an appointment is changed, not booked (booking keeps "Reservar por WhatsApp"). */
export const CHANGE_ON_WHATSAPP = {
  es: 'Escríbenos por WhatsApp',
  en: 'Message us on WhatsApp',
}
const SLOT_LOST = {
  es: 'Ese horario se acaba de ocupar. Elige otra hora.',
  en: 'That time was just taken. Choose another time.',
}
/** "No pudimos cambiar tu cita": any failure that is not a refusal or a lost time. */
export const CHANGE_FAILED_LINE = {
  es: 'No pudimos cambiar tu cita. Intenta de nuevo.',
  en: 'We couldn’t change your appointment. Please try again.',
}

/** What the booking route's answer to "Cambiar mi cita" means. Any 2xx is a booking: it is never sent again. */
export function rescheduleOutcome(status: number, body: unknown, en = false): RescheduleOutcome {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  if (status >= 200 && status < 300) {
    return {
      kind: 'changed',
      confirmationNumber: typeof b.confirmationNumber === 'string' ? b.confirmationNumber : '',
      oldCancelled: b.replaced !== false,
    }
  }
  if (status === 401) return { kind: 'sign-in' }
  if (status === 409 && b.timeUnavailable === true) return { kind: 'slot-lost', message: en ? SLOT_LOST.en : SLOT_LOST.es }
  if ((status === 403 || status === 404 || status === 409) && typeof b.reason === 'string' && REFUSAL_REASONS.has(b.reason)) {
    const paid = b.reason === 'paid'
    const line = paid ? PAID_LINE : REFUSED_LINE
    return { kind: 'refused', paid, message: en ? line.en : line.es }
  }
  const message = typeof b.error === 'string' && b.error ? b.error : en ? CHANGE_FAILED_LINE.en : CHANGE_FAILED_LINE.es
  return { kind: 'error', message }
}

export async function submitReschedule(
  body: RescheduleRequestBody,
  en: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<RescheduleOutcome> {
  try {
    const res = await fetchImpl('/api/mindbody/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return rescheduleOutcome(res.status, await res.json().catch(() => null), en)
  } catch {
    return { kind: 'error', message: en ? CHANGE_FAILED_LINE.en : CHANGE_FAILED_LINE.es }
  }
}

/**
 * After a change went through: the address to put in place of /reservar?replace=…
 * (the same locale's /reservar, with nothing to open), since a reload would
 * find the old appointment gone and say it cannot be changed. Null to stay.
 */
export function addressAfterChange(pathname: string, search: string): string | null {
  if (!/^\/[a-z]{2}\/reservar\/?$/.test(pathname)) return null
  return new URLSearchParams(search).has('replace') ? pathname.replace(/\/$/, '') : null
}
