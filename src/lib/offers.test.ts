import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The marketing offers are read through Next's data cache, which keeps an answer
// for an hour. A read the database did not answer must not be what it keeps:
// with the empty list kept, the couples, club and first-visit pages had no
// offers for that hour.

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, failedReads, startDb } from '@/lib/testing/unansweredDb'
import { getOfferByKey, getOffersForPage } from './offers'

const offer = (key: string, page: string, sortOrder: number, isActive = true) => ({
  id: `offer-${key}`,
  key,
  page,
  name_es: `Oferta ${key}`,
  name_en: `Offer ${key}`,
  description_es: null,
  description_en: null,
  price: 150,
  price_note_es: null,
  price_note_en: null,
  includes_es: [],
  includes_en: [],
  whatsapp_text_es: null,
  whatsapp_text_en: null,
  image_key: null,
  mindbody_service_id: null,
  badge_es: null,
  badge_en: null,
  is_active: isActive,
  sort_order: sortOrder,
})

const offerRows = () => [
  offer('couples_ritual', 'parejas', 1),
  offer('couples_express', 'parejas', 2),
  offer('couples_retired', 'parejas', 3, false),
  offer('first_visit', 'primera-visita', 4),
]

const keys = (offers: Array<{ key: string }>) => offers.map((o) => o.key)

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  startDb({ marketing_offers: offerRows() })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getOffersForPage', () => {
  it.each(failedReads)('answers with no offers when %s, and reads them on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getOffersForPage('parejas')).toEqual([])

    recover()
    expect(keys(await getOffersForPage('parejas'))).toEqual(['couples_ritual', 'couples_express'])
  })

  it('says in the log why the page had no offers', async () => {
    db.down = true
    await getOffersForPage('parejas')

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps a list with no active offers: that is an answer, not a failed read', async () => {
    db.tables.marketing_offers = [offer('couples_retired', 'parejas', 3, false)]

    expect(await getOffersForPage('parejas')).toEqual([])
    expect(await getOffersForPage('parejas')).toEqual([])
    expect(db.reads).toEqual(['marketing_offers'])
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('getOfferByKey', () => {
  it.each(failedReads)('answers with no offer when %s, and finds it on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getOfferByKey('first_visit')).toBeNull()

    recover()
    expect(await getOfferByKey('first_visit')).toMatchObject({ key: 'first_visit', page: 'primera-visita', price: 150 })
  })
})

describe('the offers kept between calls', () => {
  it('are read once, whichever page or key is asked for', async () => {
    expect(keys(await getOffersForPage('parejas'))).toEqual(['couples_ritual', 'couples_express'])
    expect(keys(await getOffersForPage('primera-visita'))).toEqual(['first_visit'])
    expect((await getOfferByKey('couples_express'))?.key).toBe('couples_express')

    expect(db.reads).toEqual(['marketing_offers'])
    expect(logged).not.toHaveBeenCalled()
  })
})
