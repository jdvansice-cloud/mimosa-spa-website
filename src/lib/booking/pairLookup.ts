import type { SupabaseClient } from '@supabase/supabase-js'
import { linkActions, type PairRowLike } from './couples'

/** The confirmed bookings row holding `appointmentId` (any of its ids), or null. Throws when the read fails. */
export async function siteBookingRowFor(
  supabase: SupabaseClient,
  appointmentId: number,
): Promise<(PairRowLike & { status: string }) | null> {
  // mindbody_appointment_ids is INTEGER[], so ids are always stored as numbers.
  const { data, error } = await supabase
    .from('bookings')
    .select('confirmation_number, is_couples, mindbody_appointment_ids, services, status')
    .contains('mindbody_appointment_ids', [appointmentId])
    .eq('status', 'confirmed')
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message ?? 'booking lookup failed')
  return (data as (PairRowLike & { status: string }) | null) ?? null
}

/**
 * What a cita link does for `askedId`: on a confirmed MIM- row, every appointment of the booking is attempted
 * (`required` in order, then `others`; never stopping at a failure) and the answer is true only when every
 * `required` one succeeded. Each failure is logged with the appointment id and booking number only.
 * Any other row, or a failed lookup, acts on the asked id alone (a throw there propagates, as it always did).
 */
export async function actOnSiteBooking(
  supabase: SupabaseClient,
  askedId: number,
  act: (appointmentId: number) => Promise<boolean>,
): Promise<boolean> {
  let actions: { required: number[]; others: number[] } | null = null
  let confirmationNumber: string | null = null
  try {
    const row = Number.isFinite(askedId) ? await siteBookingRowFor(supabase, askedId) : null
    actions = linkActions(row, askedId)
    confirmationNumber = row?.confirmation_number ?? null
  } catch {
    console.error('Cita link: the pair lookup failed', { appointmentId: askedId })
  }
  if (!actions) return act(askedId)

  let success = true
  for (const id of [...actions.required, ...actions.others]) {
    let done = false
    try {
      done = await act(id)
    } catch {
      done = false
    }
    if (!done) {
      console.error('Cita link: an appointment of the booking was not done', { appointmentId: id, confirmationNumber })
      if (actions.required.includes(id)) success = false
    }
  }
  return success
}
