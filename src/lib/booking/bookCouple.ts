// Books a couples appointment: two Mindbody appointments at one start, two
// therapists, both under the booker's client, neither "requested". Both are
// made or neither is (couples spec 2026-12-09 §8.4). Orchestration only: every
// Mindbody call comes in through `deps`, so each branch is tested without it.

import { couplePairs, pairsWithout, MAX_PAIR_ATTEMPTS } from './couples'

export interface CoupleBookingInput {
  clientId: string
  locationId: number
  startDateTime: string
  mine: { sessionTypeId: number }
  companion: { sessionTypeId: number }
  notes: { booker: string; companion: string }
}

type AddRequest = {
  ClientId: string
  LocationId: number
  StaffId: number
  SessionTypeId: number
  StartDateTime: string
  Notes: string
  StaffRequested: false
}
type BookedAppointment = { Id: number; Staff?: { FirstName?: string; LastName?: string; DisplayName?: string } }

export interface CoupleBookingDeps {
  /** The therapists free at that start for the whole length. */
  freeStaff(): Promise<number[]>
  /** The therapists able to do this treatment at that spa. */
  qualified(sessionTypeId: number): Promise<number[]>
  /** One appointment; the route passes addMultipleAppointments with a one-item list. */
  add(a: AddRequest): Promise<{ success: boolean; appointment?: BookedAppointment; error?: string }>
  remove(appointmentId: number): Promise<boolean>
  /** Mindbody refused this therapist (time just taken, not set up for the treatment): another pair may work. */
  retryable(error: string | undefined): boolean
}

type Booked = { appointmentId: number; staffId: number; staffName: string | null }

export type CoupleBookingResult =
  | { ok: true; booker: Booked; companion: Booked }
  | { ok: false; reason: 'unavailable' | 'failed'; error?: string; leftoverAppointmentId?: number }

function staffName(appointment: BookedAppointment): string | null {
  const s = appointment.Staff
  if (!s) return null
  return s.DisplayName || [s.FirstName, s.LastName].filter(Boolean).join(' ') || null
}

/** One appointment; a throw, or an answer with no appointment id, is a refusal like any other. */
async function addOne(
  deps: CoupleBookingDeps,
  a: AddRequest
): Promise<{ booked: BookedAppointment } | { booked: null; error: string | undefined }> {
  try {
    const answer = await deps.add(a)
    if (answer.success && answer.appointment && typeof answer.appointment.Id === 'number') {
      return { booked: answer.appointment }
    }
    return { booked: null, error: answer.error ?? (answer.success ? 'Mindbody answered without an appointment id' : undefined) }
  } catch (err) {
    return { booked: null, error: String(err) }
  }
}

/**
 * Up to MAX_PAIR_ATTEMPTS pairs (couplePairs), never reusing a therapist
 * Mindbody refused. When the companion's appointment fails, the booker's is
 * removed before anything else; if that removal fails the booking stops with
 * the appointment left over, so a pair attempt never leaves two.
 *
 * Throws only when `freeStaff` or `qualified` throws, before anything is booked.
 */
export async function bookCouple(input: CoupleBookingInput, deps: CoupleBookingDeps): Promise<CoupleBookingResult> {
  const sameTreatment = input.companion.sessionTypeId === input.mine.sessionTypeId
  const [free, ableMine, ableTheirs] = await Promise.all([
    deps.freeStaff(),
    deps.qualified(input.mine.sessionTypeId),
    sameTreatment ? null : deps.qualified(input.companion.sessionTypeId),
  ])
  const pairs = couplePairs(free, ableMine, ableTheirs ?? ableMine)

  const appointment = (staffId: number, sessionTypeId: number, notes: string): AddRequest => ({
    ClientId: input.clientId,
    LocationId: input.locationId,
    StaffId: staffId,
    SessionTypeId: sessionTypeId,
    StartDateTime: input.startDateTime,
    Notes: notes,
    StaffRequested: false,
  })

  const refused = new Set<number>()
  let lastError: string | undefined
  for (let attempt = 0; attempt < MAX_PAIR_ATTEMPTS; attempt++) {
    const pair = pairsWithout(pairs, refused)[0]
    if (!pair) break
    const [x, y] = pair

    const mine = await addOne(deps, appointment(x, input.mine.sessionTypeId, input.notes.booker))
    if (!mine.booked) {
      if (!deps.retryable(mine.error)) return { ok: false, reason: 'failed', error: mine.error }
      refused.add(x)
      lastError = mine.error
      continue
    }

    const theirs = await addOne(deps, appointment(y, input.companion.sessionTypeId, input.notes.companion))
    if (theirs.booked) {
      return {
        ok: true,
        booker: { appointmentId: mine.booked.Id, staffId: x, staffName: staffName(mine.booked) },
        companion: { appointmentId: theirs.booked.Id, staffId: y, staffName: staffName(theirs.booked) },
      }
    }

    // Never half a couple: the booker's goes before anything else is tried.
    let removed = false
    try {
      removed = await deps.remove(mine.booked.Id)
    } catch {
      removed = false
    }
    if (!removed) return { ok: false, reason: 'failed', error: theirs.error, leftoverAppointmentId: mine.booked.Id }
    if (!deps.retryable(theirs.error)) return { ok: false, reason: 'failed', error: theirs.error }
    refused.add(y)
    lastError = theirs.error
  }
  return lastError === undefined ? { ok: false, reason: 'unavailable' } : { ok: false, reason: 'unavailable', error: lastError }
}
