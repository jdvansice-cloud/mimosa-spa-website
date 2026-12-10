import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const TREATMENTS_TAG = 'treatments'

export interface TreatmentRow {
  mindbody_service_id: number
  service_name: string
  program_id: number
  category: string | null
  price: number | null
  duration: number | null
  description: string | null
  show_booking_button: boolean
  is_top_pick: boolean
  sort_order: number
}

// Cached read of all publicly visible treatments. Source: treatment_settings,
// which the admin flow keeps in sync with Mindbody (names/prices/durations
// stored tax-stripped, exactly what the old client-side menu displayed).
//
// It THROWS when the database did not answer. Next's data cache keeps whatever
// a reader returns, so an empty list returned from inside it would be the menu
// for the next hour. A reader that throws leaves nothing in the cache: the
// function below answers with no treatments for that one call, and the next
// call reads again. Once a menu is in the cache, a later read that throws does
// not replace it: Next keeps handing out the last good one. Supabase answers
// { data, error } instead of throwing, hence the explicit checks.
const readAllVisibleTreatments = unstable_cache(
  async (): Promise<TreatmentRow[]> => {
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { data, error } = await supabase
      .from('treatment_settings')
      .select(
        'mindbody_service_id, service_name, program_id, category, price, duration, description, show_booking_button, is_top_pick, sort_order'
      )
      .eq('is_visible', true)
      .order('sort_order', { ascending: true })
      .order('service_name', { ascending: true })
    if (error) throw new Error(error.message)
    // No visible treatments is an empty list, which is kept; no list at all is a failed read.
    if (!data) throw new Error('treatment_settings answered without a list')
    return data as TreatmentRow[]
  },
  ['treatments-visible'],
  { tags: [TREATMENTS_TAG], revalidate: 3600 }
)

/** Every visible treatment; none, for this call only, when the menu could not be read. */
async function getAllVisibleTreatments(): Promise<TreatmentRow[]> {
  try {
    return await readAllVisibleTreatments()
  } catch (e) {
    console.error('treatment menu not read, none shown for this call:', e instanceof Error ? e.message : e)
    return []
  }
}

/**
 * The treatments starred as recommended in the admin ("top pick") among the visible
 * ones, in the menu's order: the booking panel's "Nuestras recomendaciones". Throws when
 * the menu cannot be read, so "not read" is never taken for "nothing starred".
 */
export async function topPickIdsOrThrow(): Promise<number[]> {
  const all = await readAllVisibleTreatments()
  return all.filter((row) => row.is_top_pick === true).map((row) => row.mindbody_service_id)
}

/** One visible treatment by its Mindbody service id; null when hidden, unknown or the menu could not be read. */
export async function getVisibleTreatmentById(id: number): Promise<TreatmentRow | null> {
  const all = await getAllVisibleTreatments()
  return all.find((row) => row.mindbody_service_id === id) ?? null
}

/** Visible treatments for the given Mindbody programs, de-duplicated by name. */
export async function getVisibleTreatments(programIds: number[]): Promise<TreatmentRow[]> {
  const all = await getAllVisibleTreatments()
  const seen = new Set<string>()
  const out: TreatmentRow[] = []
  for (const row of all) {
    if (!programIds.includes(row.program_id)) continue
    if (seen.has(row.service_name)) continue
    seen.add(row.service_name)
    out.push(row)
  }
  return out
}
