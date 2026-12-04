import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { resetWorld, world } from '@/lib/testing/orderPipelineWorld'

// The real gift card engine on an order of the standalone shop, when the
// shop's settings cannot be read. Only what leaves the process is replaced
// (database, Mindbody, mail): see lib/testing/orderPipelineWorld.ts.
// A step that depends on a setting must not go ahead on the closed-shop
// defaults: a card issued that way is in the wrong serial series and branch for
// good, and its staff notice never goes out. It waits for the cron instead.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
// Nothing is in the data cache: every call for the settings reads the database.
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

import { deliverOrder, fulfillOrder } from './fulfillment'

const PAID_AT = '2026-12-04T15:00:00.000Z'

/** A $100 card for Luis bought in the standalone shop with a Visa. It names no branch: the shop's is used. */
const shopOrder = (over: Record<string, unknown> = {}) => ({
  id: 'gc1',
  order_number: 'GC261204-A1B2C3',
  status: 'paid',
  catalog_item_id: 'cat1',
  item_kind: 'monetary',
  item_name: 'Gift Card $100',
  base_amount_cents: 10000,
  itbms_cents: 0,
  total_cents: 10000,
  face_value_cents: 10000,
  currency: 'USD',
  buyer_name: 'Ana Pérez',
  buyer_email: 'ana@example.com',
  buyer_phone: null,
  buyer_country: 'PA',
  recipient_name: 'Luis',
  recipient_email: 'luis@example.com',
  recipient_phone: null,
  gift_message: null,
  delivery_email: true,
  delivery_whatsapp: false,
  scheduled_send_at: null,
  email_sent_at: null,
  receipt_sent_at: null,
  whatsapp_sent_at: null,
  whatsapp_error: null,
  design_slug: 'general',
  locale: 'es',
  tilopay_tpt: '6590904',
  tilopay_method: '||Visa|4242',
  paid_at: PAID_AT,
  gift_card_id: null,
  bonus_card_id: null,
  fulfilled_at: null,
  fulfillment_error: null,
  mindbody_location_id: null,
  mindbody_status: 'pending',
  mindbody_error: null,
  mindbody_attempts: 0,
  mindbody_registered_at: null,
  ...over,
})

/** The same order with its card issued, sold in Mindbody, and every email sent. */
const finishedOrder = (over: Record<string, unknown> = {}) =>
  shopOrder({
    status: 'fulfilled',
    gift_card_id: 'card1',
    fulfilled_at: PAID_AT,
    mindbody_status: 'registered',
    mindbody_registered_at: PAID_AT,
    email_sent_at: PAID_AT,
    receipt_sent_at: PAID_AT,
    ...over,
  })

const issuedCard = () => ({
  id: 'card1',
  serial: 'MO000042',
  amount_cents: 10000,
  view_token: 'tok-card1',
  mindbody_barcode_id: null,
  mindbody_location_id: 2,
  gift_card_serial_config_id: 'cfg-online',
})

/** The shop as the owner set it up: its own serial series, branch 2, and an address for staff notices. */
function seed(order: Record<string, unknown>, cards: Array<Record<string, unknown>> = []): void {
  world.tables = {
    gc_orders: [order],
    gift_cards: cards,
    gc_catalog_items: [{ id: 'cat1', kind: 'monetary', mindbody_giftcard_id: 555, mindbody_layout_id: null }],
    gc_shop_settings: [{
      id: 1,
      shop_enabled: true,
      serial_config_id: 'cfg-online',
      hero_banner_es: null,
      hero_banner_en: null,
      occasion_slug: null,
      default_mindbody_location_id: 2,
      whatsapp_delivery_enabled: false,
      notify_email: 'ventas@mimosa.example',
      updated_at: '2026-12-01T15:00:00.000Z',
    }],
    bonus_rules: [],
  }
}

// The world fails one read per entry: more entries than any run reads.
const settingsCannotBeRead = () => {
  world.failedReads = Array.from({ length: 50 }, () => 'gc_shop_settings')
}
const settingsCanBeRead = () => {
  world.failedReads = []
}

const order = () => world.tables.gc_orders[0]
const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)

beforeEach(() => {
  resetWorld()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('a paid order whose card is not issued yet, when the shop settings cannot be read', () => {
  it('is not issued: no serial is taken, nothing is sold or sent, and the order stays paid for the cron', async () => {
    seed(shopOrder())
    settingsCannotBeRead()

    await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.serials).toBe(0)
    expect(world.tables.gift_cards).toEqual([])
    expect(world.giftCardSaleBranches).toEqual([])
    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null, mindbody_status: 'pending', receipt_sent_at: null })
  })

  it('is issued in the shop’s own series and branch, with its staff notice, when the cron runs it again', async () => {
    seed(shopOrder())
    settingsCannotBeRead()
    await fulfillOrder('gc1').catch(() => {})
    settingsCanBeRead()

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.tables.gift_cards[0]).toMatchObject({
      serial: 'MW-000001',
      gift_card_serial_config_id: 'cfg-online',
      mindbody_location_id: 2,
    })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'registered' })
  })
})

describe('a card already issued that is waiting for its Mindbody sale, when the shop settings cannot be read', () => {
  it('is not sold at branch 1: the sale is marked failed, which the cron retries', async () => {
    seed(finishedOrder({ mindbody_status: 'pending', mindbody_registered_at: null }), [issuedCard()])
    settingsCannotBeRead()

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1 })
    expect(order().mindbody_error).toContain('the database did not answer')
  })

  it('is sold at the shop’s branch when the cron retries it', async () => {
    seed(finishedOrder({ mindbody_status: 'pending', mindbody_registered_at: null }), [issuedCard()])
    settingsCannotBeRead()
    await fulfillOrder('gc1')
    settingsCanBeRead()
    // What the cron does before it runs a failed sale again.
    order().mindbody_status = 'pending'

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 1 })
  })

  it('is sold at once at the branch its order names: that takes no setting', async () => {
    seed(finishedOrder({ mindbody_status: 'pending', mindbody_registered_at: null, mindbody_location_id: 3 }), [issuedCard()])
    settingsCannotBeRead()

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 3 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 0 })
  })
})

describe('sending an issued card’s emails when the shop settings cannot be read', () => {
  // The staff notice goes out with the buyer's receipt, once, to an address kept in the settings.
  it('sends nothing and marks nothing as sent while the buyer’s receipt is still owed', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
    settingsCannotBeRead()

    await expect(deliverOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ email_sent_at: null, receipt_sent_at: null })
  })

  it('sends the gift, the receipt and the staff notice on the next pass', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
    settingsCannotBeRead()
    await deliverOrder('gc1').catch(() => {})
    settingsCanBeRead()

    await deliverOrder('gc1')

    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it('still sends a gift that is due when the receipt already went, and leaves its WhatsApp copy for the cron', async () => {
    seed(
      finishedOrder({
        email_sent_at: null,
        scheduled_send_at: '2026-12-04T16:00:00.000Z',
        delivery_whatsapp: true,
        recipient_phone: '50760000001',
      }),
      [issuedCard()]
    )
    settingsCannotBeRead()

    await deliverOrder('gc1')

    expect(emails()).toEqual(['gift to luis@example.com'])
    expect(order().email_sent_at).not.toBeNull()
    // Untouched, so the cron's WhatsApp pass still finds it.
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: null })
  })
})
