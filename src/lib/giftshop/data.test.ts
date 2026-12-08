import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The shop's settings and catalogue are read through Next's data cache, which
// keeps an answer for ten minutes. A read the database did not answer must not
// be what it keeps: with the fallback kept, every purchase of those ten minutes
// went out with no serial series, no staff notice, location 1 and no WhatsApp.

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  /** The database answers every read with an error. */
  down: false,
  /** The client cannot be built at all: the read throws instead of answering. */
  unreachable: false,
  /** Every read answers with neither rows nor an error. */
  blank: false,
  /** The table of each read that reached the database, in order. */
  reads: [] as string[],
}))

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  // PostgREST does not answer these two reads this way; the readers must still not keep it.
  const blankClient = () => {
    const answer = { data: null, error: null }
    const q = {
      from: () => q,
      select: () => q,
      eq: () => q,
      order: () => q,
      single: async () => answer,
      then: (resolve: (a: typeof answer) => unknown) => Promise.resolve(answer).then(resolve),
    }
    return q
  }
  return {
    createClient: () => {
      if (db.unreachable) throw new TypeError('fetch failed')
      if (db.blank) return blankClient()
      return fakeSupabase(db.tables, {
        readFails: (table) => {
          db.reads.push(table)
          return db.down
        },
      })
    },
  }
})
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { getActiveCatalog, getShopSettings, requireShopSettings } from './data'

const settingsRow = () => ({
  id: 1,
  shop_enabled: true,
  serial_config_id: 'cfg-online',
  hero_banner_es: 'Regala bienestar',
  hero_banner_en: 'Give wellness',
  occasion_slug: 'navidad',
  default_mindbody_location_id: 2,
  whatsapp_delivery_enabled: true,
  notify_email: 'recepcion@example.com',
  treatments_mindbody_giftcard_id: 10121,
  updated_at: '2026-12-01T15:00:00.000Z',
})

const catalogRows = () => [
  {
    id: 'item-100',
    kind: 'monetary',
    name_es: 'Gift Card $100',
    name_en: 'Gift Card $100',
    description_es: null,
    description_en: null,
    amount_cents: 10000,
    sale_amount_cents: 9000,
    treatment_names: [],
    image_url: null,
    default_design_slug: 'general',
    mindbody_giftcard_id: 10121,
    mindbody_layout_id: null,
    badge_es: null,
    badge_en: null,
    sort_order: 1,
    is_active: true,
  },
  // A row from before the sale-price column existed.
  {
    id: 'item-ritual',
    kind: 'experience',
    name_es: 'Ritual Mimosa',
    name_en: 'Mimosa Ritual',
    description_es: 'Relax 60 + ritual de pies.',
    description_en: 'Relax 60 + foot ritual.',
    amount_cents: 9900,
    treatment_names: ['Ritual Mimosa'],
    image_url: null,
    default_design_slug: 'general',
    mindbody_giftcard_id: 10122,
    mindbody_layout_id: null,
    badge_es: null,
    badge_en: null,
    sort_order: 2,
    is_active: true,
  },
  { id: 'item-retired', kind: 'monetary', name_es: 'Gift Card $25', name_en: 'Gift Card $25', amount_cents: 2500, sort_order: 0, is_active: false },
]

// The ways a read comes back with nothing usable, and what ends each.
const failedReads: Array<[string, { fail: () => void; recover: () => void }]> = [
  ['the database answers with an error', { fail: () => (db.down = true), recover: () => (db.down = false) }],
  ['the read throws', { fail: () => (db.unreachable = true), recover: () => (db.unreachable = false) }],
  ['the answer has neither rows nor an error', { fail: () => (db.blank = true), recover: () => (db.blank = false) }],
]

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  db.tables = { gc_shop_settings: [settingsRow()], gc_catalog_items: catalogRows() }
  db.down = false
  db.unreachable = false
  db.blank = false
  db.reads = []
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getShopSettings pick-up', () => {
  it('has no pick-up spas while the pick-up column is missing from the row', async () => {
    expect((await getShopSettings()).pickupBranches).toEqual([])
  })

  it('lists the active spas other than the shop series once pick-up is on', async () => {
    db.tables.gc_shop_settings = [{ ...settingsRow(), pickup_enabled: true }]
    db.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true },
      { id: 'cfg-online', location_name: 'Tienda', is_active: true },
    ]
    expect((await getShopSettings()).pickupBranches).toEqual([{ id: 'cfg-cde', name: 'Costa del Este' }])
  })
})

describe('getShopSettings sender name', () => {
  it('offers the sender name when the column can be read', async () => {
    expect((await getShopSettings()).senderNameEnabled).toBe(true)
  })
})

describe('getShopSettings', () => {
  it.each([
    ...failedReads,
    [
      'the settings row is not there',
      { fail: () => (db.tables.gc_shop_settings = []), recover: () => (db.tables.gc_shop_settings = [settingsRow()]) },
    ],
  ])('answers with the closed-shop defaults when %s, and reads the saved settings on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getShopSettings()).toEqual({
      shop_enabled: false,
      serial_config_id: null,
      hero_banner_es: null,
      hero_banner_en: null,
      occasion_slug: null,
      default_mindbody_location_id: 1,
      whatsapp_delivery_enabled: false,
      notify_email: null,
      // No card to sell them as: treatment gift cards are off.
      treatments_mindbody_giftcard_id: null,
      // And no spa offers pick-up.
      pickupBranches: [],
      // And no sender name is asked for.
      senderNameEnabled: false,
    })

    recover()
    expect(await getShopSettings()).toMatchObject({
      shop_enabled: true,
      serial_config_id: 'cfg-online',
      default_mindbody_location_id: 2,
      whatsapp_delivery_enabled: true,
      notify_email: 'recepcion@example.com',
      treatments_mindbody_giftcard_id: 10121,
    })
  })

  it('says in the log why the defaults went out', async () => {
    db.down = true
    await getShopSettings()

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps the saved settings: a second call does not read the database again', async () => {
    const first = await getShopSettings()
    const second = await getShopSettings()

    expect(second).toEqual(first)
    expect(second.notify_email).toBe('recepcion@example.com')
    // The settings row, and the check that the sender-name column exists.
    expect(db.reads).toEqual(['gc_shop_settings', 'gc_orders'])
    expect(logged).not.toHaveBeenCalled()
  })
})

// For work that must not go ahead on the defaults (issuing a card): no fallback.
describe('requireShopSettings', () => {
  it.each(failedReads)('rejects when %s, and reads the saved settings on the next call', async (_why, { fail, recover }) => {
    fail()
    await expect(requireShopSettings()).rejects.toThrow()

    recover()
    expect(await requireShopSettings()).toMatchObject({
      shop_enabled: true,
      serial_config_id: 'cfg-online',
      default_mindbody_location_id: 2,
      notify_email: 'recepcion@example.com',
    })
  })

  it('says what the database answered', async () => {
    db.down = true

    await expect(requireShopSettings()).rejects.toThrow('the database did not answer')
  })

  it('shares the kept answer with getShopSettings: one read serves both', async () => {
    const lenient = await getShopSettings()
    const strict = await requireShopSettings()

    expect(strict).toEqual(lenient)
    // The settings row, and the check that the sender-name column exists.
    expect(db.reads).toEqual(['gc_shop_settings', 'gc_orders'])
  })
})

describe('getActiveCatalog', () => {
  it.each(failedReads)('answers with no items when %s, and reads the catalogue on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getActiveCatalog()).toEqual([])

    recover()
    const items = await getActiveCatalog()
    expect(items.map((i) => [i.id, i.sale_amount_cents])).toEqual([
      ['item-100', 9000],
      ['item-ritual', null],
    ])
  })

  it('says in the log why the catalogue came back empty', async () => {
    db.down = true
    await getActiveCatalog()

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps a catalogue with no active items: that is an answer, not a failed read', async () => {
    db.tables.gc_catalog_items = []

    expect(await getActiveCatalog()).toEqual([])
    expect(await getActiveCatalog()).toEqual([])
    expect(db.reads).toEqual(['gc_catalog_items'])
    expect(logged).not.toHaveBeenCalled()
  })
})
