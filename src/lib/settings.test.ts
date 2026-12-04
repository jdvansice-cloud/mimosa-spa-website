import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The site's settings are read through Next's data cache, which keeps an answer
// for an hour. A read the database did not answer must not be what it keeps:
// with the defaults kept, the site and the WhatsApp receptionist gave out the
// default phones and hours for that hour.

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, failedReads, startDb } from '@/lib/testing/unansweredDb'
import { DEFAULT_SETTINGS, getServerSettings } from './settings'

const savedRow = () => ({
  id: 'settings-row',
  phone_costa_del_este: '300-1111',
  phone_san_francisco: '300-2222',
  email: 'recepcion@example.com',
  whatsapp_number: '50760000000',
  whatsapp_message: 'Hola, quiero reservar.',
  weekday_open: '08:00',
  weekday_close: '21:00',
  weekend_open: '10:00',
  weekend_close: '17:00',
  instagram_url: 'https://instagram.com/example',
  facebook_url: 'https://facebook.com/example',
  google_rating: 4.9,
  google_review_count: 152,
  google_reviews_url: 'https://maps.example.com/reviews',
  google_rating_cde: 4.8,
  google_review_count_cde: 111,
  google_reviews_url_cde: 'https://maps.example.com/cde',
  google_rating_sfc: 5,
  google_review_count_sfc: 41,
  google_reviews_url_sfc: 'https://maps.example.com/sfc',
  updated_at: '2026-12-01T15:00:00.000Z',
})

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  startDb({ site_settings: [savedRow()] })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getServerSettings', () => {
  it.each(failedReads)('answers with the default settings when %s, and reads the saved ones on the next call', async (_why, { fail, recover }) => {
    fail()
    const unread = await getServerSettings()
    expect(unread).toEqual(DEFAULT_SETTINGS)
    expect(unread.phone_costa_del_este).toBe('398-5295')

    recover()
    expect(await getServerSettings()).toMatchObject({
      phone_costa_del_este: '300-1111',
      phone_san_francisco: '300-2222',
      whatsapp_number: '50760000000',
      weekday_open: '08:00',
      weekend_close: '17:00',
      google_review_count_cde: 111,
    })
  })

  it('says in the log why the defaults went out', async () => {
    db.down = true
    await getServerSettings()

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps the saved settings: a second call does not read the database again', async () => {
    const first = await getServerSettings()
    const second = await getServerSettings()

    expect(second).toEqual(first)
    expect(second.phone_costa_del_este).toBe('300-1111')
    expect(db.reads).toEqual(['site_settings'])
    expect(logged).not.toHaveBeenCalled()
  })

  // No migration seeds this table and the admin page inserts the first row on its
  // first save: a table that answers with no row has nothing saved yet.
  it('keeps the defaults for a table with no row yet: that is an answer, not a failed read', async () => {
    db.tables.site_settings = []

    expect(await getServerSettings()).toEqual(DEFAULT_SETTINGS)
    expect(await getServerSettings()).toEqual(DEFAULT_SETTINGS)
    expect(db.reads).toEqual(['site_settings'])
    expect(logged).not.toHaveBeenCalled()
  })
})
