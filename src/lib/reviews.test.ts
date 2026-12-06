import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The curated reviews are read through Next's data cache, which keeps an answer
// for an hour. A read the database did not answer must not be what it keeps:
// with the empty list kept, the pages showed no reviews for that hour.

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, failedReads, startDb } from '@/lib/testing/unansweredDb'
import { getActiveReviews } from './reviews'

const review = (id: string, author: string, sortOrder: number, isActive = true) => ({
  id,
  kind: 'review',
  quote_es: `Excelente (${author})`,
  quote_en: `Excellent (${author})`,
  author_name: author,
  rating: 5,
  source: 'google',
  is_active: isActive,
  sort_order: sortOrder,
  location: 'cde',
})

const reviewRows = () => [review('rev-1', 'Ana', 1), review('rev-2', 'Luis', 2), review('rev-3', 'Marta', 3, false)]

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  startDb({ site_reviews: reviewRows() })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getActiveReviews', () => {
  it.each(failedReads)('answers with no reviews when %s, and reads them on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getActiveReviews()).toEqual([])

    recover()
    expect((await getActiveReviews()).map((r) => r.author_name)).toEqual(['Ana', 'Luis'])
  })

  it('says in the log why there were no reviews', async () => {
    db.down = true
    await getActiveReviews()

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps the reviews: a second call does not read the database again', async () => {
    const first = await getActiveReviews()
    const second = await getActiveReviews()

    expect(second).toEqual(first)
    expect(second.map((r) => r.id)).toEqual(['rev-1', 'rev-2'])
    expect(db.reads).toEqual(['site_reviews'])
    expect(logged).not.toHaveBeenCalled()
  })

  it('keeps a list with no active reviews: that is an answer, not a failed read', async () => {
    db.tables.site_reviews = []

    expect(await getActiveReviews()).toEqual([])
    expect(await getActiveReviews()).toEqual([])
    expect(db.reads).toEqual(['site_reviews'])
    expect(logged).not.toHaveBeenCalled()
  })
})
