// Books a couples appointment: each person gets a chain (the treatment, then
// optionally their add-on right after it, same therapist), both chains at one
// start, two therapists, all under the booker's client, neither "requested".
// Both chains are made or neither is (couples spec 2026-12-09 §8.4; add-ons
// spec 2026-12-10 §8.3). Orchestration only: every Mindbody call comes in
// through `deps`, so each branch is tested without it.

import { couplePairs, pairsWithout, MAX_PAIR_ATTEMPTS } from './couples'

export interface SeatChain {
  sessionTypeId: number
  duration: number
  addon?: { sessionTypeId: number }
}

export interface CoupleBookingInput {
  clientId: string
  locationId: number
  startDateTime: string
  mine: SeatChain
  companion: SeatChain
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
  /** Who can do every id of the list at that spa, with their names. */
  qualified(sessionTypeIds: number[]): Promise<{ id: number; name: string }[]>
  /** One appointment; the route passes addMultipleAppointments with a one-item list. */
  add(a: AddRequest): Promise<{ success: boolean; appointment?: BookedAppointment; error?: string }>
  remove(appointmentId: number): Promise<boolean>
  /** Mindbody refused this therapist (time just taken, not set up for the treatment): another pair may work. */
  retryable(error: string | undefined): boolean
}

type Booked = { appointmentIds: number[]; staffId: number; staffName: string | null }

export type CoupleBookingResult =
  | { ok: true; booker: Booked; companion: Booked }
  | { ok: false; reason: 'unavailable' | 'failed'; error?: string; leftoverAppointmentIds?: number[] }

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

/** A naive local start plus minutes, as a naive local string; UTC arithmetic so the machine's zone never shifts it. */
function plusMinutes(startDateTime: string, minutes: number): string {
  const t = new Date(`${startDateTime}Z`)
  t.setUTCMinutes(t.getUTCMinutes() + minutes)
  return t.toISOString().slice(0, 19)
}

const idsOf = (c: SeatChain) => (c.addon ? [c.sessionTypeId, c.addon.sessionTypeId] : [c.sessionTypeId])

/**
 * Up to MAX_PAIR_ATTEMPTS pairs (couplePairs), never reusing a therapist
 * Mindbody refused. A refusal anywhere in an attempt removes everything that
 * attempt added, newest first; if any of those cannot be removed the booking
 * stops with them listed as left over, so an attempt never leaves a half couple.
 *
 * Throws only before anything is booked: when `freeStaff` or `qualified`
 * throws, or an input is unusable (a duration that is not a finite number).
 */
export async function bookCouple(input: CoupleBookingInput, deps: CoupleBookingDeps): Promise<CoupleBookingResult> {
  const mineIds = idsOf(input.mine)
  const theirIds = idsOf(input.companion)
  const same = mineIds.length === theirIds.length && mineIds.every((id, i) => id === theirIds[i])
  const [free, ableMine, ableTheirs] = await Promise.all([
    deps.freeStaff(),
    deps.qualified(mineIds),
    same ? null : deps.qualified(theirIds),
  ])
  const namesMine = ableMine
  const namesTheirs = ableTheirs ?? ableMine
  const pairs = couplePairs(free, ableMine.map((q) => q.id), namesTheirs.map((q) => q.id))

  const request = (staffId: number, sessionTypeId: number, startDateTime: string, notes: string): AddRequest => ({
    ClientId: input.clientId,
    LocationId: input.locationId,
    StaffId: staffId,
    SessionTypeId: sessionTypeId,
    StartDateTime: startDateTime,
    Notes: notes,
    StaffRequested: false,
  })
  const nameFor = (a: BookedAppointment, staffId: number, list: { id: number; name: string }[]) =>
    staffName(a) ?? (list.find((q) => q.id === staffId)?.name || null)

  // Every step of both chains is worked out before the first add, so nothing
  // that can throw runs once an appointment exists.
  const stepsOf = (chain: SeatChain): Array<[number, string]> => {
    const steps: Array<[number, string]> = [[chain.sessionTypeId, input.startDateTime]]
    if (chain.addon) steps.push([chain.addon.sessionTypeId, plusMinutes(input.startDateTime, chain.duration)])
    return steps
  }
  const seats = [
    { seat: 'booker' as const, chain: input.mine, note: input.notes.booker, steps: stepsOf(input.mine) },
    { seat: 'companion' as const, chain: input.companion, note: input.notes.companion, steps: stepsOf(input.companion) },
  ]

  const refused = new Set<number>()
  let lastError: string | undefined
  for (let attempt = 0; attempt < MAX_PAIR_ATTEMPTS; attempt++) {
    const pair = pairsWithout(pairs, refused)[0]
    if (!pair) break
    const [x, y] = pair

    const added: number[] = []
    const bookedBy = { booker: [] as BookedAppointment[], companion: [] as BookedAppointment[] }
    let refusal: { seat: 'booker' | 'companion'; error: string | undefined } | null = null

    const staffOf = { booker: x, companion: y }
    for (const { seat, note, steps } of seats) {
      const staffId = staffOf[seat]
      for (const [sessionTypeId, start] of steps) {
        const one = await addOne(deps, request(staffId, sessionTypeId, start, note))
        if (!one.booked) {
          refusal = { seat, error: one.error }
          break
        }
        added.push(one.booked.Id)
        bookedBy[seat].push(one.booked)
      }
      if (refusal) break
    }

    if (!refusal) {
      return {
        ok: true,
        booker: { appointmentIds: bookedBy.booker.map((a) => a.Id), staffId: x, staffName: nameFor(bookedBy.booker[0], x, namesMine) },
        companion: { appointmentIds: bookedBy.companion.map((a) => a.Id), staffId: y, staffName: nameFor(bookedBy.companion[0], y, namesTheirs) },
      }
    }

    // Never half a couple: newest first, every one attempted even after a failure.
    const leftover: number[] = []
    for (const id of [...added].reverse()) {
      let removed = false
      try {
        removed = await deps.remove(id)
      } catch {
        removed = false
      }
      if (!removed) leftover.push(id)
    }
    if (leftover.length > 0) return { ok: false, reason: 'failed', error: refusal.error, leftoverAppointmentIds: leftover }
    if (!deps.retryable(refusal.error)) return { ok: false, reason: 'failed', error: refusal.error }
    refused.add(refusal.seat === 'booker' ? x : y)
    lastError = refusal.error
  }
  return lastError === undefined ? { ok: false, reason: 'unavailable' } : { ok: false, reason: 'unavailable', error: lastError }
}
