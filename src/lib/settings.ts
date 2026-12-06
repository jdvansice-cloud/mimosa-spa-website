import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const SETTINGS_TAG = 'settings'

export interface ServerSiteSettings {
  phone_costa_del_este: string
  phone_san_francisco: string
  email: string
  whatsapp_number: string
  whatsapp_message: string
  weekday_open: string
  weekday_close: string
  weekend_open: string
  weekend_close: string
  instagram_url: string
  facebook_url: string
  google_rating: number
  google_review_count: number
  google_reviews_url: string
  google_rating_cde: number | null
  google_review_count_cde: number | null
  google_reviews_url_cde: string | null
  google_rating_sfc: number | null
  google_review_count_sfc: number | null
  google_reviews_url_sfc: string | null
}

export interface LocationRating {
  rating: number
  count: number
  url: string
}

export interface AggregateRatingInfo {
  rating: number
  count: number
  url: string
  cde: LocationRating | null
  sfc: LocationRating | null
}

/**
 * Combined Google rating across both locations: total review count and the
 * review-count-weighted average rating. Falls back to the legacy single
 * fields when per-location values are absent.
 */
export function aggregateRating(s: ServerSiteSettings): AggregateRatingInfo {
  const cde =
    s.google_rating_cde && s.google_review_count_cde
      ? {
          rating: Number(s.google_rating_cde),
          count: Number(s.google_review_count_cde),
          url: s.google_reviews_url_cde || '',
        }
      : null
  const sfc =
    s.google_rating_sfc && s.google_review_count_sfc
      ? {
          rating: Number(s.google_rating_sfc),
          count: Number(s.google_review_count_sfc),
          url: s.google_reviews_url_sfc || '',
        }
      : null

  const parts = [cde, sfc].filter(Boolean) as LocationRating[]
  if (parts.length === 0) {
    return {
      rating: Number(s.google_rating) || 0,
      count: Number(s.google_review_count) || 0,
      url: s.google_reviews_url || '',
      cde: null,
      sfc: null,
    }
  }
  const count = parts.reduce((sum, p) => sum + p.count, 0)
  const weighted = parts.reduce((sum, p) => sum + p.rating * p.count, 0) / (count || 1)
  // One decimal, never overstating (4.85 → 4.8)
  const rating = Math.floor(weighted * 10) / 10
  return { rating, count, url: cde?.url || sfc?.url || s.google_reviews_url || '', cde, sfc }
}

export const DEFAULT_SETTINGS: ServerSiteSettings = {
  phone_costa_del_este: '398-5295',
  phone_san_francisco: '398-5295',
  email: 'info@mimosaretreat.com',
  whatsapp_number: '50764049464',
  whatsapp_message: 'Hola, me gustaría obtener información sobre sus servicios.',
  weekday_open: '09:00',
  weekday_close: '20:00',
  weekend_open: '09:00',
  weekend_close: '18:00',
  instagram_url: 'https://instagram.com/mimosaretreat',
  facebook_url: 'https://facebook.com/mimosaretreat',
  google_rating: 4.8,
  google_review_count: 96,
  google_reviews_url: '',
  google_rating_cde: null,
  google_review_count_cde: null,
  google_reviews_url_cde: null,
  google_rating_sfc: null,
  google_review_count_sfc: null,
  google_reviews_url_sfc: null,
}

// The cached reader THROWS when the database did not answer. Next's data cache
// keeps whatever a reader returns, so the defaults returned from inside it would
// be the site's phones and hours for the next hour. A reader that throws leaves
// nothing in the cache: getServerSettings applies the defaults outside it, for
// that one call, and the next call reads again. Once an answer is in the cache,
// a later read that throws does not replace it: Next keeps handing out the last
// good one. Supabase answers { data, error } instead of throwing, hence the
// explicit checks.
const readServerSettings = unstable_cache(
  async (): Promise<ServerSiteSettings> => {
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { data, error } = await supabase
      .from('site_settings')
      .select('*')
      .limit(1)

    if (error) throw new Error(error.message)
    if (!data) throw new Error('site_settings answered without a list')
    // A table with no row is an answer, and it is kept: nothing has been saved
    // yet. No migration seeds this table (the live one comes from
    // scripts/create-site-settings-table.sql), and the admin page inserts the
    // first row on its first save, which drops this entry (SETTINGS_TAG).
    if (data.length === 0) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...data[0] }
  },
  ['site-settings'],
  { tags: [SETTINGS_TAG], revalidate: 3600 }
)

/**
 * The single site_settings row, read on the server through the data cache; the
 * defaults, for this call only, when it could not be read.
 * Revalidated via revalidateTag(SETTINGS_TAG) from the admin settings PUT.
 */
export async function getServerSettings(): Promise<ServerSiteSettings> {
  try {
    return await readServerSettings()
  } catch (e) {
    console.error('site settings not read, defaults used for this call:', e instanceof Error ? e.message : e)
    return DEFAULT_SETTINGS
  }
}
