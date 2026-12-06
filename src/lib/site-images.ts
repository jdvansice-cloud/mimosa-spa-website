import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export { DEFAULT_IMAGES } from './default-images'
import { DEFAULT_IMAGES } from './default-images'


export const SITE_IMAGES_TAG = 'site-images'

// What PostgREST answers for a table the database does not have: PGRST205, "not
// in the schema cache" (status 404; read from the live API on 2026-12-04), and
// 42P01, Postgres's own "undefined table". Any other error is a failed read.
const NO_SUCH_TABLE = new Set(['PGRST205', '42P01'])

// The uploaded images and their variants: two cached reads under one tag, so
// any admin image change revalidates both.
//
// Both readers THROW when the database did not answer. Next's data cache keeps
// whatever a reader returns, so "no images" or "no variants" returned from
// inside one would be what the site shows for the next hour. A reader that
// throws leaves nothing in the cache: getAllSiteImages counts that read as
// empty for that one call, and the next call reads again. Once an answer is in
// the cache, a later read that throws does not replace it: Next keeps handing
// out the last good one. Supabase answers { data, error } instead of throwing,
// hence the explicit checks. They are two entries so that one failed read does
// not throw away, or keep out of the cache, the answer of the other.

const readBaseImages = unstable_cache(
  async (): Promise<Array<{ key: string; image_url: string }>> => {
    const { data, error } = await createClient(supabaseUrl, supabaseServiceKey)
      .from('site_images')
      .select('key, image_url')
      .eq('is_active', true)
    if (error) throw new Error(error.message)
    // Nothing uploaded is an empty list, which is kept; no list at all is a failed read.
    if (!data) throw new Error('site_images answered without a list')
    return data
  },
  ['site-images-base'],
  { tags: [SITE_IMAGES_TAG], revalidate: 3600 }
)

const readImageVariants = unstable_cache(
  async (): Promise<Array<{ image_key: string; image_url: string }>> => {
    const { data, error } = await createClient(supabaseUrl, supabaseServiceKey)
      .from('site_image_variants')
      .select('image_key, image_url')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    // The table comes with migration 20260905_image_variants.sql: a database
    // that does not have it yet has no variants, and that answer is kept.
    if (error && NO_SUCH_TABLE.has(error.code)) return []
    if (error) throw new Error(error.message)
    if (!data) throw new Error('site_image_variants answered without a list')
    return data
  },
  ['site-image-variants'],
  { tags: [SITE_IMAGES_TAG], revalidate: 3600 }
)

/**
 * Every slot's photos: the uploaded one, then its variants. A read that failed
 * counts as empty, for this call only: without the uploaded images a slot shows
 * its default, without the variants it does not rotate.
 */
async function getAllSiteImages(): Promise<Record<string, string[]>> {
  const [base, variants] = await Promise.all([
    readBaseImages().catch((e) => {
      console.error('site images not read, default images used for this call:', e instanceof Error ? e.message : e)
      return []
    }),
    readImageVariants().catch((e) => {
      console.error('site image variants not read, none used for this call:', e instanceof Error ? e.message : e)
      return []
    }),
  ])

  const result: Record<string, string[]> = {}
  for (const img of base) {
    result[img.key] = [img.image_url]
  }
  for (const v of variants) {
    ;(result[v.image_key] ??= []).push(v.image_url)
  }
  return result
}

// Deterministic daily rotation: each key advances through its pool on its own
// day offset, so the whole site doesn't swap at once. ISR (1h) republishes
// pages, so the change appears without extra client work.
function pickDaily(key: string, pool: string[]): string {
  if (pool.length <= 1) return pool[0] ?? ''
  const day = Math.floor(Date.now() / 86_400_000)
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return pool[(day + hash) % pool.length]
}

/**
 * Get a site image URL by key (server-side).
 * Falls back to default if not found in database.
 */
export async function getSiteImage(key: string): Promise<string> {
  const all = await getAllSiteImages()
  const pool = all[key]
  if (pool && pool.length > 0) return pickDaily(key, pool)
  return DEFAULT_IMAGES[key] || ''
}

/**
 * Get multiple site images by keys (server-side).
 * Returns a map of key -> image_url.
 */
export async function getSiteImages(keys: string[]): Promise<Record<string, string>> {
  const all = await getAllSiteImages()
  const result: Record<string, string> = {}
  for (const key of keys) {
    const pool = all[key]
    result[key] =
      pool && pool.length > 0 ? pickDaily(key, pool) : DEFAULT_IMAGES[key] || ''
  }
  return result
}
