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
