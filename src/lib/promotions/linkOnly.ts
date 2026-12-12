import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'

// A link-only promotion (`promotions.hidden`, 20261212_mailer.sql) is booked
// only through the reserve route, with its own email's code. A path that names
// a promotion by its title alone (a browser's call to the book route, Camila)
// can carry no checked code, so such a title is never booked there.

/** Accents, case, punctuation and spacing ignored: a title retyped by hand still matches. */
function sameTitle(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Whether `title` is a link-only promotion's Spanish or English title. false
 * before the migration (no `hidden` column) and for an empty title; any other
 * failed read throws (the caller decides whether to refuse or go on).
 */
export async function isLinkOnlyPromotionTitle(db: SupabaseClient, title: unknown): Promise<boolean> {
  const wanted = typeof title === 'string' ? sameTitle(title) : ''
  if (!wanted) return false
  const { data, error } = await db.from('promotions').select('id, title_es, title_en, hidden').eq('hidden', true)
  if (error) {
    if (isMissingColumn(error)) return false
    throw new Error(`link-only promotions: ${error.message}`)
  }
  return ((data ?? []) as Array<{ title_es?: unknown; title_en?: unknown }>).some((p) =>
    [p.title_es, p.title_en].some((t) => typeof t === 'string' && sameTitle(t) === wanted)
  )
}
