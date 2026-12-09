import type { SupabaseClient } from '@supabase/supabase-js'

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
    }
  | { ok: false; reason: 'not_found' | 'not_yours' | 'started' | 'paid' }

interface BookingRow {
  id: string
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
    .select('id, mindbody_client_id, location_id, location_name, appointment_start, services, staff_id, therapist_name, staff_requested')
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

  return {
    ok: true,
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
