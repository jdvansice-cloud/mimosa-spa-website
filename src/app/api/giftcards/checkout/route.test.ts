import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// The standalone shop's checkout (one card, its own gc_orders row) and a card
// picked up at a spa, through the real route against an in-memory database.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  /** What Tilopay was asked to charge, in cents. */
  cardAsks: [] as number[],
  /** Every table the route read, in order. */
  reads: [] as string[],
  /** Tables whose reads the database does not answer. */
  failReads: [] as string[],
  /** The sender-name migration has not been run: gc_orders has no from_name column. */
  noSenderColumn: false,
  gcOrdersSelects: [] as string[],
}))

vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
vi.mock('@/lib/payments/tilopay', () => ({
  isTilopayConfigured: () => true,
  createTilopayPayment: async (payment: { amountCents: number }) => {
    state.cardAsks.push(payment.amountCents)
    return 'https://tilopay.example/pay'
  },
}))
vi.mock('@/lib/giftshop/data', async (original) => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  const { withoutColumns } = await import('@/lib/testing/missingColumn')
  return {
    ...(await original<typeof import('@/lib/giftshop/data')>()),
    getShopSettings: async () => ({ shop_enabled: true, whatsapp_delivery_enabled: false }),
    getActiveCatalog: async () => [{ id: 'c1', kind: 'monetary', name_es: 'Gift Card $50', name_en: 'Gift Card $50', amount_cents: 5000, is_active: true }],
    giftshopAdminClient: () => {
      const client = fakeSupabase(state.tables, { readFails: (table) => { state.reads.push(table); return state.failReads.includes(table) } })
      return state.noSenderColumn ? withoutColumns(client, 'gc_orders', ['from_name'], state.gcOrdersSelects) : client
    },
  }
})

import { POST } from './route'

let caller = 0
const buy = (card: Record<string, unknown>) =>
  POST(new NextRequest('https://mimosa.example/api/giftcards/checkout', {
    method: 'POST',
    headers: { 'x-forwarded-for': `198.51.100.${++caller}` },
    body: JSON.stringify({ itemId: 'c1', buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com', recipientName: 'Luis',
      message: 'Para ti', scheduledDate: '2099-12-20', ...card }),
  }))
const withPickup = (enabled: boolean) => {
  state.tables = {
    gc_shop_settings: [{ id: 1, shop_enabled: true, pickup_enabled: enabled, serial_config_id: 'cfg-online' }],
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true },
      { id: 'cfg-online', location_name: 'Online', is_active: true },
    ],
    gc_orders: [],
  }
}

beforeEach(() => {
  state.cardAsks = []
  state.reads = []
  state.failReads = []
  state.noSenderColumn = false
  state.gcOrdersSelects = []
})

describe('POST /api/giftcards/checkout and a card picked up at a spa', () => {
  it('stores the spa, the name and message, with no contact, no send day and the same price', async () => {
    withPickup(true)
    const res = await buy({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde', recipientEmail: 'stale@x.co' })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([5000])
    expect(state.tables.gc_orders[0]).toMatchObject({ pickup_config_id: 'cfg-cde', recipient_name: 'Luis', gift_message: 'Para ti',
      recipient_email: null, recipient_phone: null, delivery_email: false, delivery_whatsapp: false, scheduled_send_at: null, total_cents: 5000 })
  })
  it.each([
    ['pick-up is switched off', false, 'cfg-cde', 'La recogida en el spa no está disponible en este momento.'],
    ['the spa does not offer it', true, 'cfg-online', 'Elige el spa donde se recoge la tarjeta'],
    ['no spa was chosen', true, undefined, 'Elige el spa donde se recoge la tarjeta'],
  ])('refuses with 400, charges nothing and makes no order when %s', async (_why, enabled, spa, answer) => {
    withPickup(enabled)
    const res = await buy({ deliveryMethod: 'pickup', pickupConfigId: spa })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(answer)
    expect(state.cardAsks).toEqual([])
    expect(state.tables.gc_orders).toEqual([])
  })
  it('refuses as not available right now when the spa list cannot be read', async () => {
    withPickup(true)
    state.failReads = ['gift_card_serial_config']
    const res = await buy({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('La recogida en el spa no está disponible en este momento.')
    expect(state.cardAsks).toEqual([])
    expect(state.tables.gc_orders).toEqual([])
  })
  // The column comes from a migration run by hand after this code ships.
  it('an order with no pick-up reads and writes exactly what it did before', async () => {
    withPickup(true)
    const res = await buy({ deliveryMethod: 'email', recipientEmail: 'luis@example.com', pickupConfigId: 'cfg-cde' })
    expect(res.status).toBe(200)
    expect(state.reads).not.toContain('gift_card_serial_config')
    expect(state.reads).not.toContain('gc_shop_settings')
    expect(state.tables.gc_orders[0]).toMatchObject({ recipient_email: 'luis@example.com', delivery_email: true })
    expect(state.tables.gc_orders[0]).not.toHaveProperty('pickup_config_id')
  })
})

describe('POST /api/giftcards/checkout and the sender name ("De parte de")', () => {
  const email = { deliveryMethod: 'email', recipientEmail: 'luis@example.com' }
  beforeEach(() => withPickup(false))

  it('stores the cleaned name once the column exists', async () => {
    const res = await buy({ ...email, fromName: '  Ana \n y   Luis ' })
    expect(res.status).toBe(200)
    expect(state.tables.gc_orders[0]).toMatchObject({ from_name: 'Ana y Luis', total_cents: 5000 })
  })
  it('cuts a 300-character message on whole characters (an emoji is never split)', async () => {
    await buy({ ...email, message: 'a'.repeat(299) + '😀😀' })
    expect(state.tables.gc_orders[0].gift_message).toBe('a'.repeat(299) + '😀')
  })
  it('cuts a name of 200 characters to 80', async () => {
    await buy({ ...email, fromName: 'x'.repeat(200) })
    expect(state.tables.gc_orders[0].from_name).toBe('x'.repeat(80))
  })
  // The column comes from a migration the owner runs by hand after this code ships.
  it('drops a name sent by the browser, and inserts exactly what it did before, while the column does not exist', async () => {
    const before = await buy({ ...email })
    expect(before.status).toBe(200)
    const unnamed = { ...state.tables.gc_orders[0] }
    withPickup(false)
    state.noSenderColumn = true
    const res = await buy({ ...email, fromName: 'Ana' })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([5000, 5000])
    // The same row, but for the numbers each order is given.
    const withoutNumbers = (row: Record<string, unknown>) => ({ ...row, id: undefined, order_number: undefined })
    expect(withoutNumbers(state.tables.gc_orders[0])).toEqual(withoutNumbers(unnamed))
    expect(state.tables.gc_orders[0]).not.toHaveProperty('from_name')
  })
  it('an order that sends no name, or a blank one, asks nothing about the column', async () => {
    state.noSenderColumn = true
    await buy({ ...email })
    await buy({ ...email, fromName: '   ' })
    expect(state.gcOrdersSelects).not.toContain('from_name')
    expect(state.tables.gc_orders[0]).not.toHaveProperty('from_name')
  })
})
