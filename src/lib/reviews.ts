import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const REVIEWS_TAG = 'reviews'

export interface SiteReview {
  id: string
  kind: 'review' | 'press' | 'ugc'
  quote_es: string
  quote_en: string
  author_name: string
  rating: number
  source: string
  is_active: boolean
  sort_order: number
  location: 'cde' | 'sfc' | null
}

// The cached reader THROWS when the database did not answer. Next's data cache
// keeps whatever a reader returns, so an empty list returned from inside it
// would leave the site without reviews for the next hour. A reader that throws
// leaves nothing in the cache: getActiveReviews answers with no reviews for
// that one call, and the next call reads again. Once a list is in the cache, a
// later read that throws does not replace it: Next keeps handing out the last
// good one. Supabase answers { data, error } instead of throwing, hence the
// explicit checks.
const readActiveReviews = unstable_cache(
  async (): Promise<SiteReview[]> => {
    const supabase = createClient(supabaseUrl, supabaseServiceKey)
    const { data, error } = await supabase
      .from('site_reviews')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    if (error) throw new Error(error.message)
    // No active reviews is an empty list, which is kept; no list at all is a failed read.
    if (!data) throw new Error('site_reviews answered without a list')
    return data as SiteReview[]
  },
  ['site-reviews-active'],
  { tags: [REVIEWS_TAG], revalidate: 3600 }
)

/**
 * Active curated reviews, cached and revalidated from the admin CRUD; none,
 * for this call only, when they could not be read.
 */
export async function getActiveReviews(): Promise<SiteReview[]> {
  try {
    return await readActiveReviews()
  } catch (e) {
    console.error('reviews not read, none shown for this call:', e instanceof Error ? e.message : e)
    return []
  }
}
