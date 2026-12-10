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
  /** The booker's first name beside it, when checkout knew it (couples only; "Tú" otherwise). */
  bookerName?: string
}

/** A single booking's record is exactly as before couples: no names in it. */
export function bookedRecord(
  confirmationNumber: string,
  session: BagSession,
  now: Date,
  companionName?: string,
  bookerName?: string,
): BookedRecord {
  return {
    confirmationNumber,
    session,
    at: now.toISOString(),
    ...(companionName ? { companionName } : {}),
    ...(companionName && bookerName ? { bookerName } : {}),
  }
}

/** "Juan" from "  Juan Pérez "; undefined when there is no name. */
export function firstName(name: string | null | undefined): string | undefined {
  const first = (name ?? '').trim().split(/\s+/)[0]
  return first || undefined
}

export interface CouplesPeople {
  /** "{booker} y {companion}"; null when the companion's name was not kept. */
  names: string | null
  /** One line per person: the booker's treatment, then the companion's (`who` null without names). */
  lines: Array<{ who: string | null; treatment: string }>
}

/** The confirmation of a couples booking: who is coming and each one's treatment. Null for a single booking. */
export function couplesPeople(record: BookedRecord, en: boolean): CouplesPeople | null {
  const s = record.session
  if (!s.couples) return null
  const own = s.services.find((x) => !x.isAddon) ?? s.services[0]
  const treatments = [own?.name ?? '', s.couples.companionService.name]
  const companion = record.companionName?.trim()
  if (!companion) return { names: null, lines: treatments.map((treatment) => ({ who: null, treatment })) }
  const booker = record.bookerName?.trim() || (en ? 'You' : 'Tú')
  return {
    names: `${booker} ${en ? 'and' : 'y'} ${companion}`,
    lines: [
      { who: booker, treatment: treatments[0] },
      { who: companion, treatment: treatments[1] },
    ],
  }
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
    session: withReadableCouples(s as BagSession),
    at: r.at,
    ...(typeof r.companionName === 'string' ? { companionName: r.companionName } : {}),
    ...(typeof r.bookerName === 'string' ? { bookerName: r.bookerName } : {}),
  }
}

/** A stored couples part is kept only when its treatment can be read (the pages list it); otherwise it is dropped. */
function withReadableCouples(s: BagSession): BagSession {
  if (s.couples === undefined) return s
  const companion = (s.couples as { companionService?: { name?: unknown } } | null)?.companionService
  if (companion && typeof companion === 'object' && typeof companion.name === 'string') return s
  const rest = { ...s }
  delete rest.couples
  return rest
}
