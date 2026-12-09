import { createClient } from '@supabase/supabase-js'
import type { PanelStaff } from '@/lib/bookingPanel/types'
import { getStaffForSessionType } from './mindbody'

const CACHE_MS = 60 * 60 * 1000
const HISTORY_DAYS = 183

export interface QualifiedStaffDeps {
  fetchStaff?: (locationId: number, sessionTypeId: number) => Promise<PanelStaff[]>
  history?: (locationId: number, sessionTypeId: number, since: Date) => Promise<PanelStaff[]>
  now?: () => Date
}

// Only Mindbody's answers are kept; a history fallback is never cached, so
// Mindbody is asked again next time.
const cache = new Map<string, { at: number; staff: PanelStaff[] }>()

export function resetQualifiedStaffCache(): void {
  cache.clear()
}

/** Staff with a non-cancelled appointment of this treatment at this spa since `since`. */
async function historyStaff(
  locationId: number,
  sessionTypeId: number,
  since: Date
): Promise<PanelStaff[]> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  // The table keeps the spa's local clock (Panama, UTC-5 all year) without a zone.
  const sinceLocal = new Date(since.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 19)
  const { data, error } = await supabase
    .from('mb_appointments')
    .select('staff_id, staff_name')
    .eq('location_id', locationId)
    .eq('session_type_id', sessionTypeId)
    .not('status', 'in', '(Cancelled,LateCancelled,NoShow)')
    .not('staff_id', 'is', null)
    .gte('start_datetime', sinceLocal)
    .limit(5000)
  if (error) throw new Error(error.message)

  const seen = new Map<number, PanelStaff>()
  for (const row of (data ?? []) as Array<{ staff_id: number | string; staff_name: string | null }>) {
    const id = Number(row.staff_id)
    if (!seen.has(id)) seen.set(id, { id, name: row.staff_name ?? '', imageUrl: null })
  }
  return [...seen.values()]
}

async function staffFor(
  locationId: number,
  sessionTypeId: number,
  deps: QualifiedStaffDeps
): Promise<PanelStaff[]> {
  const now = (deps.now ?? (() => new Date()))()
  const key = `${locationId}:${sessionTypeId}`
  const hit = cache.get(key)
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.staff

  try {
    const staff = await (deps.fetchStaff ?? getStaffForSessionType)(locationId, sessionTypeId)
    cache.set(key, { at: now.getTime(), staff })
    return staff
  } catch (error) {
    console.error(
      'Qualified staff: Mindbody failed, using history:',
      error instanceof Error ? error.message : 'unknown'
    )
    const since = new Date(now.getTime() - HISTORY_DAYS * 86400000)
    return (deps.history ?? historyStaff)(locationId, sessionTypeId, since)
  }
}

/** Therapists who can do every one of the treatments (intersection). */
export async function getQualifiedStaff(
  locationId: number,
  sessionTypeIds: number[],
  deps: QualifiedStaffDeps = {}
): Promise<PanelStaff[]> {
  const ids = [...new Set(sessionTypeIds)]
  const lists = await Promise.all(ids.map(id => staffFor(locationId, id, deps)))
  if (lists.length === 0) return []
  const [first, ...rest] = lists
  return first.filter(s => rest.every(list => list.some(o => o.id === s.id)))
}
