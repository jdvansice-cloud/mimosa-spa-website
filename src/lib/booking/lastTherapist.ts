import type { SupabaseClient } from '@supabase/supabase-js'

/** The spa's local clock (Panama, UTC-5 all year) written like `start_datetime`. */
function panamaLocal(now: Date): string {
  return new Date(now.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 19)
}

/** Who looked after this client the last time, at this spa; null when nobody did. */
export async function lastTherapistFor(
  supabase: SupabaseClient,
  clientId: number,
  locationId: number,
  now: Date
): Promise<{ staffId: number; staffName: string } | null> {
  const { data, error } = await supabase
    .from('mb_appointments')
    .select('staff_id, staff_name')
    .eq('client_id', String(clientId))
    .eq('location_id', locationId)
    .lt('start_datetime', panamaLocal(now))
    .not('status', 'in', '(Cancelled,LateCancelled,NoShow)')
    .not('staff_id', 'is', null)
    .order('start_datetime', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)

  const row = (data as Array<{ staff_id: number | string; staff_name: string | null }> | null)?.[0]
  if (!row?.staff_name) return null
  return { staffId: Number(row.staff_id), staffName: row.staff_name }
}

/** What this client had the last time at this spa, and who did it (null when no therapist is on record). */
export async function lastVisitFor(
  supabase: SupabaseClient,
  clientId: number,
  locationId: number,
  now: Date
): Promise<{ sessionTypeId: number; staffId: number | null; staffName: string | null } | null> {
  const { data, error } = await supabase
    .from('mb_appointments')
    .select('session_type_id, staff_id, staff_name')
    .eq('client_id', String(clientId))
    .eq('location_id', locationId)
    .lt('start_datetime', panamaLocal(now))
    .not('status', 'in', '(Cancelled,LateCancelled,NoShow)')
    .order('start_datetime', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)

  const row = (
    data as Array<{
      session_type_id: number | string | null
      staff_id: number | string | null
      staff_name: string | null
    }> | null
  )?.[0]
  // A visit with no treatment on record cannot be offered again.
  if (!row || row.session_type_id == null) return null
  const hasStaff = row.staff_id != null && !!row.staff_name
  return {
    sessionTypeId: Number(row.session_type_id),
    staffId: hasStaff ? Number(row.staff_id) : null,
    staffName: hasStaff ? row.staff_name : null,
  }
}
