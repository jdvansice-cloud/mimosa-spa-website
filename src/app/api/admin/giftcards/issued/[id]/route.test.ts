import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { FakeTables } from '@/lib/testing/fakeSupabase'

// One card: any desk may open and print it, only its own desk changes it.

const state = vi.hoisted(() => ({
  ctx: null as { userId: string; email: null; locationConfigId: string | null } | null,
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  notRead: null as string | null,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => state.ctx }))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return {
    createClient: () => fake(state.tables as FakeTables, { readFails: (table) => table === state.notRead }),
  }
})
const mindbody = vi.hoisted(() => ({
  getGiftCardBalance: vi.fn(async () => ({ BarcodeId: 'bar-1', RemainingBalance: 50 })),
  findGiftCardSale: vi.fn(async () => null),
}))
vi.mock('@/lib/booking/mindbody', () => ({ getGiftCardBalance: mindbody.getGiftCardBalance }))
vi.mock('@/lib/giftcards/saleLookup', () => ({ findGiftCardSale: mindbody.findGiftCardSale }))

import { GET, PATCH } from './route'
import { POST as SYNC } from './sync/route'

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const as = (locationConfigId: string | null) => {
  state.ctx = { userId: 'u1', email: null, locationConfigId }
}
const edit = (id: string) =>
  PATCH(
    new NextRequest(`https://mimosa.example/api/admin/giftcards/issued/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        buyer_name: 'Nuevo', recipient_name: 'Luis', amount_cents: 7000,
        print_amount: true, print_message: false, print_recipient: true, print_treatments: false,
      }),
    }),
    params(id),
  )
const buyerOf = (id: string) => state.tables.gift_cards.find(r => r.id === id)?.buyer_name

const card = (id: string, serial: string, config: string | null) => ({
  id, serial, format: 'gift', buyer_name: 'Ana', recipient_name: 'Luis', amount_cents: 5000,
  gift_card_serial_config_id: config, issued_at: '2026-12-05T10:00:00.000Z',
  sold_at: null, redeemed_at: null, voided_at: null, issued_by: null,
})

afterEach(() => vi.restoreAllMocks())

beforeEach(() => {
  state.ctx = null
  state.notRead = null
  mindbody.getGiftCardBalance.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.tables = {
    gift_cards: [
      card('own', 'PCE-000001', 'cfg-cde'),
      card('foreign', 'PSF-000001', 'cfg-sf'),
      card('web', 'WEB-000001', 'cfg-online'),
    ],
    gift_card_serial_config: [
      { id: 'cfg-cde', location_name: 'Mimosa Spa | Costa del Este', prefix: 'PCE' },
      { id: 'cfg-sf', location_name: 'Mimosa Spa | San Francisco', prefix: 'PSF' },
      { id: 'cfg-online', location_name: 'Mimosa Spa | Tienda', prefix: 'WEB' },
    ],
    gc_shop_settings: [{ id: 1, serial_config_id: 'cfg-online' }],
    profiles: [],
  }
})

describe('GET one card', () => {
  it('names the online order of a card sold on the site, and none for a card issued at a desk', async () => {
    as('cfg-cde')
    state.tables.gc_orders = [
      { id: 'o1', gift_card_id: 'web', scheduled_send_at: '2026-12-25T12:00:00.000Z', email_sent_at: null },
    ]
    const online = await (await GET(new NextRequest('https://mimosa.example/x'), params('web'))).json()
    expect(online.onlineOrder).toEqual({ id: 'o1', scheduled_send_at: '2026-12-25T12:00:00.000Z', email_sent_at: null })
    const desk = await (await GET(new NextRequest('https://mimosa.example/x'), params('own'))).json()
    expect(desk.onlineOrder).toBeNull()
  })

  it('still opens the card, with no online order, when the order cannot be read', async () => {
    as('cfg-cde')
    state.tables.gc_orders = [{ id: 'o1', gift_card_id: 'web', scheduled_send_at: null, email_sent_at: null }]
    state.notRead = 'gc_orders'
    const res = await GET(new NextRequest('https://mimosa.example/x'), params('web'))
    expect(res.status).toBe(200)
    expect((await res.json()).onlineOrder).toBeNull()
  })

  it('opens a card of the other branch for a desk, read-only', async () => {
    as('cfg-cde')
    const res = await GET(new NextRequest('https://mimosa.example/x'), params('foreign'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.serial).toBe('PSF-000001')
    expect(body.may.edit).toBe(false)
    expect(body.may.void).toBe(false)
    expect(body.may.print).toBe(true)
    expect(body.may.sync).toBe(true)
    expect(body.origin).toBe('Mimosa Spa | San Francisco')
  })

  it('names the shop as Online and lets the desk open it', async () => {
    as('cfg-cde')
    const body = await (await GET(new NextRequest('https://mimosa.example/x'), params('web'))).json()
    expect(body.origin).toBe('Online')
    expect(body.may.view).toBe(true)
  })

  it('allows everything on its own card (the print switches are for pick-up cards only)', async () => {
    as('cfg-cde')
    const body = await (await GET(new NextRequest('https://mimosa.example/x'), params('own'))).json()
    const { print_options: printOptions, ...rest } = body.may
    expect(Object.values(rest).every(v => v === true)).toBe(true)
    expect(printOptions).toBe(false)
  })

  it('still answers when the origin reads fail', async () => {
    as('cfg-cde')
    state.notRead = 'gc_shop_settings'
    const res = await GET(new NextRequest('https://mimosa.example/x'), params('foreign'))
    expect(res.status).toBe(200)
  })

  it('answers 401 to someone who is not an admin', async () => {
    expect((await GET(new NextRequest('https://mimosa.example/x'), params('own'))).status).toBe(401)
  })
})

describe('PATCH one card', () => {
  it('refuses a desk on a card of another origin and leaves the row alone', async () => {
    as('cfg-cde')
    for (const id of ['foreign', 'web']) {
      const res = await edit(id)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Esta tarjeta es de otra sede: solo consulta.' })
      expect(buyerOf(id)).toBe('Ana')
    }
  })

  it('lets the desk edit its own card', async () => {
    as('cfg-cde')
    expect((await edit('own')).status).toBe(200)
    expect(buyerOf('own')).toBe('Nuevo')
  })

  it('lets a full admin edit any card', async () => {
    as(null)
    expect((await edit('foreign')).status).toBe(200)
    expect(buyerOf('foreign')).toBe('Nuevo')
  })
})

describe('PATCH the print options of a card to be picked up at a spa', () => {
  const patch = (id: string, body: Record<string, unknown>) =>
    PATCH(
      new NextRequest(`https://mimosa.example/api/admin/giftcards/issued/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
      params(id),
    )
  const cardRow = (id: string) => state.tables.gift_cards.find(r => r.id === id)!

  beforeEach(() => {
    // The online card 'web' is to be picked up at San Francisco.
    Object.assign(cardRow('web'), { print_amount: true, print_message: true, print_recipient: true, print_treatments: false })
    state.tables.gc_orders = [
      { id: 'o1', order_number: 'GC261205-ABCD', status: 'fulfilled', gift_card_id: 'web', pickup_config_id: 'cfg-sf', pickup_delivered_at: null },
    ]
  })

  it('lets the pick-up spa switch what prints, and nothing else changes', async () => {
    as('cfg-sf')
    const res = await patch('web', { print_amount: false, print_message: false })
    expect(res.status).toBe(200)
    expect(cardRow('web')).toMatchObject({ print_amount: false, print_message: false, print_recipient: true, buyer_name: 'Ana', amount_cents: 5000 })
  })

  it('works on an online card Mindbody already counts as sold', async () => {
    as('cfg-sf')
    cardRow('web').sold_at = '2026-12-05T10:05:00.000Z'
    expect((await patch('web', { print_amount: false })).status).toBe(200)
    expect(cardRow('web').print_amount).toBe(false)
  })

  it('refuses any other field from the pick-up spa, and writes nothing', async () => {
    as('cfg-sf')
    const res = await patch('web', { print_amount: false, buyer_name: 'Otro' })
    expect(res.status).toBe(403)
    expect(cardRow('web')).toMatchObject({ print_amount: true, buyer_name: 'Ana' })
  })

  it('refuses the pick-up spa once the card was handed over', async () => {
    as('cfg-sf')
    state.tables.gc_orders[0].pickup_delivered_at = '2026-12-06T10:00:00.000Z'
    const res = await patch('web', { print_amount: false })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Esta tarjeta es de otra sede: solo consulta.' })
    expect(cardRow('web').print_amount).toBe(true)
  })

  it('refuses the other spa', async () => {
    as('cfg-cde')
    expect((await patch('web', { print_amount: false })).status).toBe(403)
    expect(cardRow('web').print_amount).toBe(true)
  })

  it('refuses a value that is not true or false', async () => {
    as('cfg-sf')
    expect((await patch('web', { print_amount: 'no' })).status).toBe(400)
    expect((await patch('web', {})).status).toBe(400)
    expect(cardRow('web').print_amount).toBe(true)
  })

  it('treats the card as a plain foreign card when its order cannot be read', async () => {
    as('cfg-sf')
    state.notRead = 'gc_orders'
    expect((await patch('web', { print_amount: false })).status).toBe(403)
  })

  it('lets a full admin switch what prints on a synced pick-up card, and nothing else changes', async () => {
    as(null)
    cardRow('web').sold_at = '2026-12-05T10:05:00.000Z'
    expect((await patch('web', { print_amount: false })).status).toBe(200)
    expect(cardRow('web')).toMatchObject({ print_amount: false, print_message: true, print_recipient: true, print_treatments: false, buyer_name: 'Ana', amount_cents: 5000 })
  })

  it('keeps a whole edit by a full admin of a synced card refused as before', async () => {
    as(null)
    cardRow('web').sold_at = '2026-12-05T10:05:00.000Z'
    expect((await edit('web')).status).toBe(409)
    expect(buyerOf('web')).toBe('Ana')
  })

  it('refuses the pick-up desk on a refunded purchase, and lets a full admin', async () => {
    state.tables.gc_orders[0].order_number = 'MO-000300-G1'
    state.tables.orders = [{ id: 'o300', order_number: 'MO-000300', status: 'refunded' }]
    state.tables.order_payments = []
    as('cfg-sf')
    const res = await patch('web', { print_amount: false })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Con reembolso: consultar a la gerencia' })
    expect(cardRow('web').print_amount).toBe(true)
    as(null)
    expect((await patch('web', { print_amount: false })).status).toBe(200)
    expect(cardRow('web').print_amount).toBe(false)
  })

  it('refuses the other spa on an online card that is not to be picked up', async () => {
    state.tables.gc_orders[0].pickup_config_id = null
    as('cfg-sf')
    const res = await patch('web', { print_amount: false })
    expect(res.status).toBe(403)
    expect(cardRow('web').print_amount).toBe(true)
  })
})

// The print page shows the four print switches exactly when the PATCH of the
// print options would accept them.
describe('GET may.print_options', () => {
  const mayPrintOptions = async (id: string) =>
    (await (await GET(new NextRequest('https://mimosa.example/x'), params(id))).json()).may.print_options

  beforeEach(() => {
    state.tables.gc_orders = [
      { id: 'o1', order_number: 'GC261205-ABCD', status: 'fulfilled', gift_card_id: 'web', pickup_config_id: 'cfg-sf', pickup_delivered_at: null, scheduled_send_at: null, email_sent_at: null },
    ]
  })

  it('is open to the pick-up spa and a full admin, not to the other spa', async () => {
    as('cfg-sf')
    expect(await mayPrintOptions('web')).toBe(true)
    as(null)
    expect(await mayPrintOptions('web')).toBe(true)
    as('cfg-cde')
    expect(await mayPrintOptions('web')).toBe(false)
  })

  it('closes once the card was handed over, or when it is voided', async () => {
    state.tables.gc_orders[0].pickup_delivered_at = '2026-12-06T10:00:00.000Z'
    as('cfg-sf')
    expect(await mayPrintOptions('web')).toBe(false)
    as(null)
    expect(await mayPrintOptions('web')).toBe(false)
    state.tables.gc_orders[0].pickup_delivered_at = null
    state.tables.gift_cards.find(r => r.id === 'web')!.voided_at = '2026-12-06T10:00:00.000Z'
    expect(await mayPrintOptions('web')).toBe(false)
  })

  it('is closed to the pick-up desk on a refunded purchase, and open to a full admin', async () => {
    state.tables.gc_orders[0].order_number = 'MO-000300-G1'
    state.tables.orders = [{ id: 'o300', order_number: 'MO-000300', status: 'refunded' }]
    state.tables.order_payments = []
    as('cfg-sf')
    expect(await mayPrintOptions('web')).toBe(false)
    as(null)
    expect(await mayPrintOptions('web')).toBe(true)
  })

  it('is closed on a card that is not to be picked up, for everyone', async () => {
    state.tables.gc_orders[0].pickup_config_id = null
    as(null)
    expect(await mayPrintOptions('web')).toBe(false)
    as('cfg-cde')
    expect(await mayPrintOptions('own')).toBe(false)
  })

  it('is closed when the order cannot be read', async () => {
    as('cfg-sf')
    state.notRead = 'gc_orders'
    expect(await mayPrintOptions('web')).toBe(false)
  })
})

describe('POST sync', () => {
  it('stays open to a desk on a card of another branch', async () => {
    as('cfg-cde')
    const res = await SYNC(new NextRequest('https://mimosa.example/x', { method: 'POST' }), params('foreign'))
    expect(res.status).toBe(200)
    expect(mindbody.getGiftCardBalance).toHaveBeenCalledWith('PSF-000001')
  })
})
