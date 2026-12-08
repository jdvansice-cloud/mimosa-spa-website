import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// The shop page, the Privilege page and the promotions list all ask this route
// whether cards can be bought online. With the bag on, a card is paid through
// POST /api/checkout, which refuses every payment while
// checkout_settings.checkout_enabled is off. The shop must then say "closed",
// not let a visitor build a card and be refused at payment.

const flags = vi.hoisted(() => ({ giftShop: true, bag: true }))

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what a reader returned, as Next's does.
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, startDb } from '@/lib/testing/unansweredDb'
import { GET } from './route'

const card = (id: string, soldOn: 'giftcards' | 'privilege') => ({
  id,
  kind: 'monetary',
  name_es: id,
  name_en: id,
  description_es: null,
  description_en: null,
  amount_cents: 10000,
  sale_amount_cents: null,
  treatment_names: [],
  image_url: null,
  default_design_slug: 'general',
  mindbody_giftcard_id: 10121,
  mindbody_layout_id: null,
  badge_es: null,
  badge_en: null,
  sort_order: 1,
  is_active: true,
  sold_on: soldOn,
})

/** What the route tells a page: `?page=privilege` is the Privilege page's question. */
const shopSays = async (query = '') => {
  const res = await GET(new NextRequest(`https://mimosa.example/api/giftcards/catalog${query}`))
  return (await res.json()) as { shopEnabled: boolean; items: Array<{ id: string }> }
}

beforeEach(() => {
  forgetKeptAnswers()
  flags.bag = true
  startDb({
    gc_shop_settings: [{ id: 1, shop_enabled: true, default_mindbody_location_id: 1, whatsapp_delivery_enabled: false }],
    gc_catalog_items: [card('gift-100', 'giftcards'), card('privilege-500', 'privilege')],
    checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: false }],
  })
  vi.stubEnv('TILOPAY_API_KEY', 'test-key')
  vi.stubEnv('TILOPAY_API_USER', 'test-user')
  vi.stubEnv('TILOPAY_PASSWORD', 'test-password')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/giftcards/catalog, with cards paid through the bag', () => {
  it('says the shop is open when the shop, the payment gateway and the bag’s online payment are all on', async () => {
    expect((await shopSays()).shopEnabled).toBe(true)
  })

  it.each([
    ['the shop page', '', 'gift-100'],
    ['the Privilege page', '?page=privilege', 'privilege-500'],
  ])('tells %s the shop is closed while the bag’s online payment is switched off', async (_page, query, itsCard) => {
    db.tables.checkout_settings[0].checkout_enabled = false

    const answer = await shopSays(query)

    expect(answer.shopEnabled).toBe(false)
    // The cards themselves are still listed, as with the shop closed in the admin.
    expect(answer.items.map((i) => i.id)).toEqual([itsCard])
  })

  it('says the shop is closed when the bag’s payment switch could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.down = ['checkout_settings']

    expect((await shopSays()).shopEnabled).toBe(false)
  })

  it('says the shop is closed when it is closed in the admin, with the bag’s online payment on', async () => {
    db.tables.gc_shop_settings[0].shop_enabled = false

    expect((await shopSays()).shopEnabled).toBe(false)
  })

  it('says the shop is closed with no payment gateway, with the bag’s online payment on', async () => {
    vi.stubEnv('TILOPAY_API_KEY', '')

    expect((await shopSays()).shopEnabled).toBe(false)
  })
})

// With the bag off a card is paid on the shop's own payment page
// (POST /api/giftcards/checkout), which does not look at the bag's switch.
describe('GET /api/giftcards/catalog, with the bag off', () => {
  beforeEach(() => {
    flags.bag = false
    db.tables.checkout_settings[0].checkout_enabled = false
  })

  it('says the shop is open whatever the bag’s payment switch says', async () => {
    expect((await shopSays()).shopEnabled).toBe(true)
  })

  it('does not ask the database for the bag’s payment switch', async () => {
    await shopSays()

    expect(db.reads).not.toContain('checkout_settings')
  })
})

// The shop asks "De parte de" only once its columns exist.
describe('GET /api/giftcards/catalog and the sender name', () => {
  const says = async (query = '') =>
    ((await (await GET(new NextRequest(`https://mimosa.example/api/giftcards/catalog${query}`))).json()) as { senderNameEnabled: boolean }).senderNameEnabled

  it('tells the shop page it may ask for the name, and the Privilege page never', async () => {
    expect(await says()).toBe(true)
    expect(await says('?page=privilege')).toBe(false)
  })
  it('tells the shop page no while the column cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.down = ['gc_orders']
    expect(await says()).toBe(false)
  })
  it('tells the shop page no while the column does not exist (migration not run)', async () => {
    db.missingColumns = [['gc_orders', 'from_name']]
    expect(await says()).toBe(false)
    expect(await says('?page=privilege')).toBe(false)
  })
  it('does not look at the column for the Privilege page', async () => {
    await says('?page=privilege')
    expect(db.reads).not.toContain('gc_orders')
  })
})

// The shop offers "Recoger en el spa" only when some spa offers it.
describe('GET /api/giftcards/catalog and pick-up at a spa', () => {
  const withPickup = () => {
    Object.assign(db.tables.gc_shop_settings[0], { pickup_enabled: true, serial_config_id: 'cfg-online' })
    db.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true },
      { id: 'cfg-online', location_name: 'Online', is_active: true },
    ]
  }
  const pickupSays = async (query = '') =>
    ((await (await GET(new NextRequest(`https://mimosa.example/api/giftcards/catalog${query}`))).json()) as { pickupBranches: unknown }).pickupBranches

  it('lists the spas that offer pick-up to the shop page', async () => {
    withPickup()
    expect(await pickupSays()).toEqual([{ id: 'cfg-cde', name: 'Costa del Este' }])
  })

  it('lists none when pick-up is off', async () => {
    expect(await pickupSays()).toEqual([])
  })

  it('lists none to the Privilege page', async () => {
    withPickup()
    expect(await pickupSays('?page=privilege')).toEqual([])
  })
})

// The preview's "valid until" goes by the item's own months, as the server does when it issues the card.
describe('GET /api/giftcards/catalog and the items\' validity', () => {
  it('carries each item\'s validity in months, null when the catalogue gives none', async () => {
    db.tables.gc_catalog_items = [
      { ...card('gift-100', 'giftcards'), validity_months: 6 },
      { ...card('gift-50', 'giftcards'), validity_months: null },
      card('gift-25', 'giftcards'),
    ]
    const items = (await shopSays()).items as Array<{ id: string; validity_months: number | null }>
    expect(items.map((i) => [i.id, i.validity_months])).toEqual([['gift-100', 6], ['gift-50', null], ['gift-25', null]])
  })
})
