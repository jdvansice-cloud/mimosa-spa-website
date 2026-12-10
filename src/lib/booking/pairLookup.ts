import type { SupabaseClient } from '@supabase/supabase-js'
import type { PairRowLike } from './couples'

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
