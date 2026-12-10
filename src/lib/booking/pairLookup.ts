import type { SupabaseClient } from '@supabase/supabase-js'
import { sitePairIds } from './couples'

/** Both appointment ids when `appointmentId` belongs to a confirmed pair the site made, else null. Throws when the read fails. */
export async function pairIdsFor(
  supabase: SupabaseClient,
  appointmentId: number,
): Promise<[number, number] | null> {
  // mindbody_appointment_ids is INTEGER[], so ids are always stored as numbers.
  const { data, error } = await supabase
    .from('bookings')
    .select('confirmation_number, is_couples, mindbody_appointment_ids, services')
    .contains('mindbody_appointment_ids', [appointmentId])
    .eq('status', 'confirmed')
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message ?? 'pair lookup failed')
  return sitePairIds(data)
}
