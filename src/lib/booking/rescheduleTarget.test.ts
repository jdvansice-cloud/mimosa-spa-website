import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { rescheduleTarget } from './rescheduleTarget'

// May this client replace this Mindbody appointment? Only their own, before it
// starts, and not one paid online (an order line holds its id).

type Row = Record<string, unknown>

const NOW = new Date('2026-12-15T12:00:00-05:00')

/** Ana's (client 111) appointment 9001: a massage and an add-on, with the therapist she chose. */
const BOOKING: Row = {
  id: 'booking-1',
  confirmation_number: 'MIM-MJ4K2Q',
  is_couples: false,
  status: 'confirmed',
  mindbody_appointment_ids: [9001, 9002],
  mindbody_client_id: 111,
  location_id: 1,
  location_name: 'Costa del Este',
  appointment_start: '2026-12-20T15:00:00-05:00',
  services: [
    { sessionTypeId: 11, name: 'Masaje Relajante', duration: 60 },
    { sessionTypeId: 12, name: 'Exfoliación de pies', duration: 15 },
  ],
  staff_id: 55,
  therapist_name: 'Laura',
  staff_requested: true,
}

/**
 * The database, with a `bookings` row (none when `booking` is null) and the
 * `order_items` rows given. The filters the code asks for really apply.
 * `unanswered` names a table whose read answers with an error.
 */
function db(rows: { booking?: Row | null; orderItems?: Row[]; unanswered?: string } = {}): SupabaseClient {
  const tables: Record<string, Row[]> = {
    bookings: rows.booking === null ? [] : [{ ...BOOKING, ...rows.booking }],
    order_items: rows.orderItems ?? [],
  }
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = []
    let max = Infinity
    const answer = <T>(shape: (found: Row[]) => T) =>
      rows.unanswered === table
        ? { data: null, error: { message: 'the database did not answer' } }
        : { data: shape((tables[table] ?? []).filter((r) => filters.every((f) => f(r))).slice(0, max)), error: null }
    const q = {
      select: () => q,
      contains: (col: string, values: unknown[]) => {
        filters.push((r) => Array.isArray(r[col]) && values.every((v) => (r[col] as unknown[]).includes(v)))
        return q
      },
      eq: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v)
        return q
      },
      limit: (n: number) => {
        max = n
        return q
      },
      maybeSingle: async () => answer((found) => found[0] ?? null),
      then: <T>(resolve: (v: unknown) => T, reject?: (e: unknown) => T) =>
        Promise.resolve(answer((found) => found)).then(resolve, reject),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

describe('rescheduleTarget', () => {
  it('refuses an appointment of another client', async () => {
    expect(await rescheduleTarget(db({ booking: { mindbody_client_id: 222, appointment_start: '2026-12-20T15:00:00-05:00' } }), 9001, 111, NOW))
      .toEqual({ ok: false, reason: 'not_yours' })
  })

  it('refuses one that has started', async () => {
    expect(await rescheduleTarget(db({ booking: { appointment_start: '2026-12-15T11:30:00-05:00' } }), 9001, 111, NOW))
      .toEqual({ ok: false, reason: 'started' })
  })

  it('refuses one that starts right now', async () => {
    expect(await rescheduleTarget(db({ booking: { appointment_start: '2026-12-15T12:00:00-05:00' } }), 9001, 111, NOW))
      .toEqual({ ok: false, reason: 'started' })
  })

  it('counts a start it cannot read as started', async () => {
    expect(await rescheduleTarget(db({ booking: { appointment_start: 'pronto' } }), 9001, 111, NOW))
      .toEqual({ ok: false, reason: 'started' })
  })

  it('refuses a paid one', async () => {
    const orderItems = [{ id: 'line-1', mindbody_appointment_ids: [9001, 9002] }]
    expect(await rescheduleTarget(db({ orderItems }), 9001, 111, NOW)).toEqual({ ok: false, reason: 'paid' })
  })

  it('answers not_found without a bookings row', async () => {
    expect(await rescheduleTarget(db({ booking: null }), 9001, 111, NOW)).toEqual({ ok: false, reason: 'not_found' })
  })

  it('answers not_found for a booking that is no longer confirmed', async () => {
    expect(await rescheduleTarget(db({ booking: { status: 'cancelled' } }), 9001, 111, NOW))
      .toEqual({ ok: false, reason: 'not_found' })
  })

  it('answers not_found for an appointment id no booking holds', async () => {
    expect(await rescheduleTarget(db(), 9003, 111, NOW)).toEqual({ ok: false, reason: 'not_found' })
  })

  it('returns the booking for its own future, unpaid appointment', async () => {
    // An order line for another appointment does not make this one paid.
    const orderItems = [{ id: 'line-1', mindbody_appointment_ids: [7001] }]
    expect(await rescheduleTarget(db({ orderItems }), 9001, 111, NOW)).toEqual({
      ok: true,
      appointmentIds: [9001, 9002],
      multiVisit: false,
      sitePair: false,
      booking: {
        id: 'booking-1',
        locationId: 1,
        locationName: 'Costa del Este',
        appointmentStart: '2026-12-20T15:00:00-05:00',
        services: [
          { sessionTypeId: 11, name: 'Masaje Relajante', duration: 60 },
          { sessionTypeId: 12, name: 'Exfoliación de pies', duration: 15 },
        ],
        staffId: 55,
        therapistName: 'Laura',
        staffRequested: true,
      },
    })
  })

  it('maps a booking with no therapist, no spa name and no services', async () => {
    const booking = { location_name: null, services: null, staff_id: null, therapist_name: null, staff_requested: false }
    const target = await rescheduleTarget(db({ booking }), 9001, 111, NOW)
    expect(target).toMatchObject({
      ok: true,
      booking: { locationName: null, services: [], staffId: null, therapistName: null, staffRequested: false },
    })
  })

  it('lists every appointment of the booking, the asked one first, from the row itself', async () => {
    const target = await rescheduleTarget(db(), 9002, 111, NOW)
    expect(target).toMatchObject({ ok: true, appointmentIds: [9002, 9001] })
  })

  it('reads appointment ids handed back as text, and drops what is not an id', async () => {
    const target = await rescheduleTarget(db({ booking: { mindbody_appointment_ids: [9001, '9002', 'x', 0, 9001] } }), 9001, 111, NOW)
    expect(target).toMatchObject({ ok: true, appointmentIds: [9001, 9002] })
  })

  // A row the sync cron made is a client's whole day (any time, any spa); a
  // couples row holds the partner's treatment. Only the site's own booking is one visit.
  it('a row the sync cron made (MB-) cancels only the asked appointment, and with several is a multi-visit', async () => {
    const booking = { confirmation_number: 'MB-9001', mindbody_appointment_ids: [9001, 9002, 9003] }
    expect(await rescheduleTarget(db({ booking }), 9002, 111, NOW)).toMatchObject({
      ok: true,
      appointmentIds: [9002],
      multiVisit: true,
    })
  })

  it('a row the sync cron made with one appointment can be changed online', async () => {
    const booking = { confirmation_number: 'MB-9001', mindbody_appointment_ids: [9001] }
    expect(await rescheduleTarget(db({ booking }), 9001, 111, NOW)).toMatchObject({
      ok: true,
      appointmentIds: [9001],
      multiVisit: false,
    })
  })

  it('a couples row cancels only the asked appointment and is a multi-visit, whoever booked it', async () => {
    for (const confirmation_number of ['MIM-MJ4K2Q', 'MB-9001']) {
      const booking = { confirmation_number, is_couples: true }
      expect(await rescheduleTarget(db({ booking }), 9001, 111, NOW)).toMatchObject({
        ok: true,
        appointmentIds: [9001],
        multiVisit: true,
      })
    }
  })

  // A pair the site made (couples spec §7): a MIM- number, is_couples, two
  // appointments and a seat on each of its two services.
  const PAIR: Row = {
    confirmation_number: 'MIM-MJ4K2Q',
    is_couples: true,
    mindbody_appointment_ids: [9001, 9002],
    services: [
      { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60, seat: 'booker', therapistName: 'Laura' },
      { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60, seat: 'companion', therapistName: 'Ana' },
    ],
  }

  it('says a pair the site made is one, whichever of its two appointments is asked', async () => {
    for (const id of [9001, 9002]) {
      expect(await rescheduleTarget(db({ booking: PAIR }), id, 111, NOW)).toMatchObject({ ok: true, sitePair: true, multiVisit: true })
    }
  })

  it('a couples row the sync cron made (MB-) is not a pair the site made', async () => {
    const target = await rescheduleTarget(db({ booking: { ...PAIR, confirmation_number: 'MB-9001' } }), 9001, 111, NOW)
    expect(target).toMatchObject({ ok: true, sitePair: false })
  })

  it('an older couples row the site made, with no seats on its services, is not a pair the site made', async () => {
    const services = [{ sessionTypeId: 11, name: 'Masaje en pareja', duration: 60 }, { sessionTypeId: 11, name: 'Masaje en pareja', duration: 60 }]
    const target = await rescheduleTarget(db({ booking: { ...PAIR, services } }), 9001, 111, NOW)
    expect(target).toMatchObject({ ok: true, sitePair: false })
  })

  it('a single booking is not a pair', async () => {
    expect(await rescheduleTarget(db(), 9001, 111, NOW)).toMatchObject({ ok: true, sitePair: false })
  })

  it('a row whose origin cannot be read counts as not the site\'s', async () => {
    const target = await rescheduleTarget(db({ booking: { confirmation_number: null } }), 9001, 111, NOW)
    expect(target).toMatchObject({ ok: true, appointmentIds: [9001], multiVisit: true })
  })

  it('reads a client id the database hands back as text', async () => {
    const target = await rescheduleTarget(db({ booking: { mindbody_client_id: '111' } }), 9001, 111, NOW)
    expect(target.ok).toBe(true)
  })

  // A read that fails is never taken for "not paid" or "not found".
  it.each(['bookings', 'order_items'])('throws when the %s read is not answered', async (table) => {
    await expect(rescheduleTarget(db({ unanswered: table }), 9001, 111, NOW)).rejects.toThrow('the database did not answer')
  })
})
