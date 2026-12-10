import type { SupabaseClient } from '@supabase/supabase-js'
import { sitePairIds } from './couples'

/** The appointment a client asked to replace, as the site booked it, when they may replace it. */
export type RescheduleTarget =
  | {
      ok: true
      booking: {
        id: string
        locationId: number
        locationName: string | null
        appointmentStart: string
        services: Array<{ sessionTypeId: number; name?: string; duration?: number }>
        staffId: number | null
        therapistName: string | null
        staffRequested: boolean
      }
      /**
       * The Mindbody appointments a replacement cancels, the asked one first.
       * A booking the site made (one appointment per treatment and add-on, one
       * visit): all of them. A row the sync cron made (`MB-…`, a client's whole
       * day, any time and spa) or a couples row: only the asked one, since the
       * others may be another visit or the partner's treatment.
       * Kept out of `booking`, which the browser is sent.
       */
      appointmentIds: number[]
      /**
       * Several separate appointments the panel would rebook as one visit: a
       * cron row with more than one appointment, or any couples row. The panel
       * refuses these (WhatsApp); the booking route still replaces the asked
       * appointment alone, as it always has.
       */
      multiVisit: boolean
      /**
       * One of the two appointments of a couples booking the site made
       * (sitePairIds: an MIM- number, is_couples, a seat on each service).
       * The booking route refuses to replace half of one; changed by WhatsApp.
       */
      sitePair: boolean
    }
  | { ok: false; reason: 'not_found' | 'not_yours' | 'started' | 'paid' }

interface BookingRow {
  id: string
  confirmation_number: string | null
  is_couples: boolean | null
  mindbody_appointment_ids: Array<number | string> | null
  mindbody_client_id: number | string | null
  location_id: number
  location_name: string | null
  appointment_start: string
  services: Array<{ sessionTypeId: number; name?: string; duration?: number }> | null
  staff_id: number | null
  therapist_name: string | null
  staff_requested: boolean | null
}

/**
 * May `clientId` replace Mindbody appointment `appointmentId`? Only an
 * appointment the site booked (a confirmed `bookings` row holds its id), for
 * that client, that has not started by `now`, and that no online order paid
 * for (an `order_items` row holds its id: a paid appointment is changed by
 * WhatsApp, see the spec of 2026-12-09, section 7).
 *
 * Throws when the database does not answer: a read that failed is never
 * taken for "not paid".
 */
export async function rescheduleTarget(
  supabase: SupabaseClient,
  appointmentId: number,
  clientId: number,
  now: Date
): Promise<RescheduleTarget> {
  const { data: row, error } = await supabase
    .from('bookings')
    .select('id, confirmation_number, is_couples, mindbody_client_id, mindbody_appointment_ids, location_id, location_name, appointment_start, services, staff_id, therapist_name, staff_requested')
    .contains('mindbody_appointment_ids', [appointmentId])
    .eq('status', 'confirmed')
    .limit(1)
    .maybeSingle<BookingRow>()
  if (error) throw new Error(`the booking of appointment ${appointmentId} could not be read: ${error.message}`)
  if (!row) return { ok: false, reason: 'not_found' }

  if (Number(row.mindbody_client_id) !== clientId) return { ok: false, reason: 'not_yours' }
  // Written as "not later than now" so a start that cannot be read counts as started.
  if (!(new Date(row.appointment_start).getTime() > now.getTime())) return { ok: false, reason: 'started' }

  const { data: paidLines, error: paidError } = await supabase
    .from('order_items')
    .select('id')
    .contains('mindbody_appointment_ids', [appointmentId])
    .limit(1)
  if (paidError) throw new Error(`the order lines of appointment ${appointmentId} could not be read: ${paidError.message}`)
  if ((paidLines ?? []).length > 0) return { ok: false, reason: 'paid' }

  // The row was found by `appointmentId`, so it is always among them.
  const allIds = [appointmentId]
  for (const raw of row.mindbody_appointment_ids ?? []) {
    const n = Number(raw)
    if (Number.isSafeInteger(n) && n > 0 && !allIds.includes(n)) allIds.push(n)
  }
  // Booked by the site itself: not a cron row (`MB-…`), not couples. A row
  // whose origin can't be read counts as not the site's.
  const couples = row.is_couples === true
  const siteBooked =
    typeof row.confirmation_number === 'string' && !row.confirmation_number.startsWith('MB-') && !couples

  return {
    ok: true,
    appointmentIds: siteBooked ? allIds : [appointmentId],
    multiVisit: !siteBooked && (couples || allIds.length > 1),
    sitePair: sitePairIds(row) !== null,
    booking: {
      id: row.id,
      locationId: row.location_id,
      locationName: row.location_name ?? null,
      appointmentStart: row.appointment_start,
      services: (row.services ?? []).map((s) => ({ sessionTypeId: s.sessionTypeId, name: s.name, duration: s.duration })),
      staffId: row.staff_id ?? null,
      therapistName: row.therapist_name ?? null,
      staffRequested: !!row.staff_requested,
    },
  }
}
