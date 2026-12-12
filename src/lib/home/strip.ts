import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'
import { TREATMENTS_TAG, type TreatmentRow } from '@/lib/treatments'
import { getSiteImages } from '@/lib/site-images'
import { isPromoBookableOnline } from '@/lib/promotions/quantities'
import { isListedPromotion, normalizeWeekdays } from '@/lib/promotions/visibility'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'
import { plainText } from '@/lib/bookingPanel/services'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const HOME_STRIP_TAG = 'home-strip'

const MAX_CARDS = 6
const MOST_BOOKED_DAYS = 90
const MOST_BOOKED_LIMIT = 20

export interface StripTreatment {
  id: number
  name: string
  durationMinutes: number
  priceCents: number
  photo: string | null
  rank: number | null
  /** The menu's description as plain text; '' when there is none (the card then has no ⓘ). */
  description: string
}

export interface StripPromotion {
  id: string
  titleEs: string
  titleEn: string | null
  priceCents: number
  durationMinutes: number | null
  photo: string | null
  serviceIds: number[]
  validUntil: string
  bookableOnline: boolean
  /** The promotion's own text, plain; '' when there is none. */
  descriptionEs: string
  descriptionEn: string
  /** Its treatments by name, a repeated one once with "×N": what the ⓘ lists. */
  includes: string[]
  /** The days it may be booked on (getDay() numbers, 0 = Sunday); null, any day. */
  weekdays: number[] | null
}

type PhotoKey = 'category_body_treatments' | 'category_facial_treatments' | 'category_packages'

export function categoryPhotoKey(category: string | null): PhotoKey {
  if (category === 'Tratamientos Faciales') return 'category_facial_treatments'
  if (category === 'Paquetes Deluxe') return 'category_packages'
  return 'category_body_treatments'
}

type PickRow = TreatmentRow & {
  is_visible?: boolean
  home_rank: number | null
  home_image_url: string | null
}

function toStrip(row: PickRow, photos: Record<string, string | undefined>): StripTreatment {
  return {
    id: row.mindbody_service_id,
    name: row.service_name,
    durationMinutes: row.duration ?? 0,
    priceCents: Math.round(Number(row.price ?? 0) * 100),
    photo: row.home_image_url || photos[categoryPhotoKey(row.category)] || null,
    rank: row.home_rank,
    description: plainText(row.description),
  }
}

/**
 * A promotion's treatments by name, in its order: a treatment it holds more
 * than once is named once with "×N"; an id with no name is left out.
 */
export function includedTreatments(ids: number[], names: Map<number, string>): string[] {
  const counts = new Map<number, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  const out: string[] = []
  for (const [id, n] of counts) {
    const name = names.get(id)?.replace(/\s+/g, ' ').trim()
    if (name) out.push(n > 1 ? `${name} ×${n}` : name)
  }
  return out
}

/**
 * The strip's treatments: the owner's picks in rank order, or, when he has
 * picked none, the most-booked ones in that order. Visible rows only, max 6.
 */
export function pickStripTreatments(
  rows: PickRow[],
  mostBookedIds: number[],
  photos: Record<string, string | undefined>
): StripTreatment[] {
  const visible = rows.filter(r => r.is_visible !== false)
  const ranked = visible
    .filter(r => r.home_rank != null)
    .sort((a, b) => (a.home_rank as number) - (b.home_rank as number))
  if (ranked.length > 0) return ranked.slice(0, MAX_CARDS).map(r => toStrip(r, photos))

  const byId = new Map(visible.map(r => [r.mindbody_service_id, r]))
  const out: StripTreatment[] = []
  for (const id of mostBookedIds) {
    const row = byId.get(id)
    if (row && !out.some(t => t.id === id)) out.push(toStrip(row, photos))
    if (out.length === MAX_CARDS) break
  }
  return out
}

const PANAMA_OFFSET_MS = 5 * 60 * 60 * 1000 // UTC-5, no daylight saving

/** Panama wall-clock `YYYY-MM-DDTHH:MM:SS`, no zone: how start_datetime is stored. */
function panamaLocal(date: Date): string {
  return new Date(date.getTime() - PANAMA_OFFSET_MS).toISOString().slice(0, 19)
}

const PHOTO_KEYS = ['category_body_treatments', 'category_facial_treatments', 'category_packages']

// Throws on a read error so a failure is not cached (see readAllVisibleTreatments).
const readStripTreatments = unstable_cache(
  async (): Promise<StripTreatment[]> => {
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { data, error } = await supabase
      .from('treatment_settings')
      .select(
        'mindbody_service_id, service_name, program_id, category, price, duration, description, show_booking_button, is_top_pick, sort_order, home_rank, home_image_url'
      )
      .eq('is_visible', true)
      .order('sort_order', { ascending: true })
      .order('service_name', { ascending: true })
    if (error) throw new Error(error.message)
    if (!data) throw new Error('treatment_settings answered without a list')
    const rows = data as PickRow[]

    let mostBooked: number[] = []
    if (!rows.some(r => r.home_rank != null)) {
      const since = panamaLocal(new Date(Date.now() - MOST_BOOKED_DAYS * 24 * 60 * 60 * 1000))
      const res = await supabase.rpc('home_most_booked', { p_since: since, p_limit: MOST_BOOKED_LIMIT })
      if (res.error) throw new Error(res.error.message)
      mostBooked = ((res.data ?? []) as { session_type_id: number }[]).map(r => r.session_type_id)
    }

    const photos = await getSiteImages(PHOTO_KEYS)
    return pickStripTreatments(rows, mostBooked, photos)
  },
  ['home-strip-treatments'],
  { tags: [HOME_STRIP_TAG, TREATMENTS_TAG], revalidate: 3600 }
)

let loggedMissingColumns = false

/**
 * The strip's treatments for a cache that must not keep a failure: throws on a
 * read error. Before 20261209_home_strip.sql runs, the new columns / function
 * do not exist: none (said once in the log), which may be kept.
 */
export async function stripTreatmentsOrThrow(): Promise<StripTreatment[]> {
  try {
    return await readStripTreatments()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (!/home_rank|home_image_url|home_most_booked/.test(message)) throw e
    if (!loggedMissingColumns) {
      loggedMissingColumns = true
      console.error('home strip: migration 20261209_home_strip.sql not run yet, no treatments shown:', message)
    }
    return []
  }
}

/** The strip's treatments; none, for this call only, when they could not be read. */
export async function getStripTreatments(): Promise<StripTreatment[]> {
  try {
    return await stripTreatmentsOrThrow()
  } catch (e) {
    console.error('home strip treatments not read, none shown for this call:', e instanceof Error ? e.message : String(e))
    return []
  }
}

interface PromoRow {
  id: string
  title_es: string
  title_en: string | null
  price: number | string | null
  duration_minutes: number | null
  image_url: string | null
  mindbody_service_ids: number[] | null
  valid_until: string
  description_es: string | null
  description_en: string | null
  /** Absent before 20261212_mailer.sql has been run. */
  hidden?: boolean
  weekdays?: number[] | null
}

const PROMO_COLUMNS = 'id, title_es, title_en, price, duration_minutes, image_url, mindbody_service_ids, valid_until, description_es, description_en'
// Added by 20261212_mailer.sql. Until it has been run the read names them, is
// answered "no such column", and is asked again without them: every promotion
// is then listed, any day, as before.
const MAILER_COLUMNS = 'hidden, weekdays'

/** Panama's calendar date, `YYYY-MM-DD` (UTC-5). */
function panamaDate(date: Date): string {
  return panamaLocal(date).slice(0, 10)
}

const readStripPromotions = unstable_cache(
  async (): Promise<StripPromotion[]> => {
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const today = panamaDate(new Date())
    const read = (columns: string) =>
      supabase
        .from('promotions')
        .select(columns)
        .eq('is_active', true)
        .gte('valid_until', today)
        .order('sort_order', { ascending: true })
    let { data, error } = await read(`${PROMO_COLUMNS}, ${MAILER_COLUMNS}`)
    if (isMissingColumn(error)) ({ data, error } = await read(PROMO_COLUMNS))
    if (error) throw new Error(error.message)
    if (!data) throw new Error('promotions answered without a list')
    // A link-only promotion is reached only from an email's link: never on the strip
    // nor in the booking panel's list (the same read).
    const promos = (data as unknown as PromoRow[]).filter(isListedPromotion)

    // The names of their treatments, add-ons hidden from the menu included.
    const ids = [...new Set(promos.flatMap(p => p.mindbody_service_ids ?? []))]
    const names = new Map<number, string>()
    if (ids.length > 0) {
      const res = await supabase.from('treatment_settings').select('mindbody_service_id, service_name').in('mindbody_service_id', ids)
      if (res.error) throw new Error(res.error.message)
      for (const r of (res.data ?? []) as { mindbody_service_id: number; service_name: string }[]) {
        names.set(r.mindbody_service_id, r.service_name)
      }
    }

    const { category_promotions: fallback } = await getSiteImages(['category_promotions'])
    return promos.map(p => ({
      id: p.id,
      titleEs: p.title_es,
      titleEn: p.title_en,
      priceCents: Math.round(Number(p.price ?? 0) * 100),
      durationMinutes: p.duration_minutes,
      photo: p.image_url || fallback || null,
      serviceIds: p.mindbody_service_ids ?? [],
      validUntil: p.valid_until,
      bookableOnline: isPromoBookableOnline({ mindbody_service_ids: p.mindbody_service_ids ?? [] }),
      descriptionEs: plainText(p.description_es),
      descriptionEn: plainText(p.description_en),
      includes: includedTreatments(p.mindbody_service_ids ?? [], names),
      weekdays: normalizeWeekdays(p.weekdays),
    }))
  },
  ['home-strip-promotions'],
  { tags: [HOME_STRIP_TAG], revalidate: 300 }
)

/** Active promotions for a cache that must not keep a failure: throws on a read error. */
export function stripPromotionsOrThrow(): Promise<StripPromotion[]> {
  return readStripPromotions()
}

/** Active promotions for the strip; none, for this call only, when they could not be read. */
export async function getStripPromotions(): Promise<StripPromotion[]> {
  try {
    return await readStripPromotions()
  } catch (e) {
    console.error('home strip promotions not read, none shown for this call:', e instanceof Error ? e.message : e)
    return []
  }
}
