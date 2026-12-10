import type { BagSession } from '@/lib/bag/store'

// What checkout does once an appointment is booked to be paid at the spa.
// The appointment always leaves the bag right after booking (Review Focus 3):
// if the gift cards beside it then fail to pay, or the client leaves the
// payment page, a retry pays only the cards and never books twice.

export type AfterReserve =
  | { clearAppointment: true; next: 'confirmation' }
  | { clearAppointment: true; next: 'pay-gift-cards' }

export function afterReserve(bag: { giftCards: unknown[] }): AfterReserve {
  return bag.giftCards.length > 0
    ? { clearAppointment: true, next: 'pay-gift-cards' }
    : { clearAppointment: true, next: 'confirmation' }
}

/** sessionStorage key of the appointment just booked, read by the confirmation pages. */
export const BOOKED_KEY = 'mimosa-booked'

export interface BookedRecord {
  /** The booking route's MIM- number; empty when the answer had none. */
  confirmationNumber: string
  session: BagSession
  /** ISO time it was booked. */
  at: string
  /** The companion's first name of a couples booking, for the confirmation page only (session storage). */
  companionName?: string
}

export function bookedRecord(confirmationNumber: string, session: BagSession, now: Date, companionName?: string): BookedRecord {
  return { confirmationNumber, session, at: now.toISOString(), ...(companionName ? { companionName } : {}) }
}

/** The stored record, or null when the key is missing or does not hold one. */
export function parseBooked(raw: string | null): BookedRecord | null {
  if (!raw) return null
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const s = r.session as Partial<BagSession> | undefined
  const sessionOk =
    !!s &&
    typeof s === 'object' &&
    typeof s.locationName === 'string' &&
    typeof s.startDateTime === 'string' &&
    Array.isArray(s.services) &&
    s.services.length > 0 &&
    s.services.every((x) => x && typeof x.name === 'string')
  if (!sessionOk || typeof r.confirmationNumber !== 'string' || typeof r.at !== 'string') return null
  return {
    confirmationNumber: r.confirmationNumber,
    session: s as BagSession,
    at: r.at,
    ...(typeof r.companionName === 'string' ? { companionName: r.companionName } : {}),
  }
}
