import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeTable } from './fakeSupabase.testutil'

let db: ReturnType<typeof fakeSupabase>
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }))

import { getMarketing } from './marketing'

// 12 Dec 2026, 15:00 in Panama: "Mes" is 1–12 Dec.
const NOW = new Date('2026-12-12T20:00:00Z')

const two = { mode: 'couples' }
let nextId = 1
const event = (
  session_id: string,
  name: string,
  meta: Record<string, unknown> | null = null,
  location_id: number | null = null,
  event_date = '2026-12-12',
) => ({
  id: nextId++,
  event_date,
  event: name,
  session_id,
  path: name === 'page_view' ? '/es' : null,
  device: 'mobile',
  utm_source: null,
  utm_medium: null,
  referrer: null,
  location_id,
  meta,
})

const pairServices = [
  { name: 'Mimosa Relax', seat: 'booker' },
  { name: 'Mimosa Relax', seat: 'companion' },
]
const booking = (over: Record<string, unknown>) => ({
  confirmation_number: 'MIM-MXKMJ79R',
  is_couples: true,
  status: 'confirmed',
  location_id: 1,
  services: pairServices,
  subtotal_before_tax: 168,
  created_at: '2026-12-12T16:23:00.000Z',
  // Never read: the page shows counts and amounts only.
  client_name: 'Clienta de Prueba',
  client_phone: '50760000000',
  client_email: 'clienta@example.com',
  ...over,
})

const card = (over: Record<string, unknown>) => ({
  order_number: 'MO-0003F2-G1',
  status: 'fulfilled',
  paid_at: '2026-12-06T23:11:00.000Z',
  item_kind: 'monetary',
  base_amount_cents: 10000,
  total_cents: 10000,
  face_value_cents: 12000,
  delivery_email: false,
  delivery_whatsapp: true,
  pickup_config_id: null,
  refunded_at: null,
  refund_amount_cents: null,
  buyer_name: 'Compradora de Prueba',
  buyer_email: 'compradora@example.com',
  ...over,
})

const world = (): Record<string, FakeTable> => ({
  web_events: [
    event('s1', 'page_view'),
    // s2 books for two at Costa del Este
    event('s2', 'page_view'),
    event('s2', 'booking_start', { entry: 'button' }),
    event('s2', 'party_switch', { party: 'two', entry: 'button', eligible: 14 }),
    event('s2', 'booking_step_location', two, 1),
    event('s2', 'booking_step_datetime', two, 1),
    event('s2', 'bag_open', { services: 2, ...two }),
    event('s2', 'booking_completed', { payment: 'spa', services: 2, ...two }, 1),
    // s3 taps "Para dos" and leaves
    event('s3', 'party_switch', { party: 'two', entry: 'home', eligible: 14 }),
    // s4 buys a gift card, s5 only looks at the shop
    event('s4', 'giftshop_view'),
    event('s4', 'giftshop_add_to_bag', { item: 'Gift Card $100', delivery: 'whatsapp' }),
    event('s4', 'checkout_start', { services: 0, giftCards: 1, valueCents: 10000 }),
    event('s4', 'checkout_paid', { orderNumber: 'MO-0003F2', valueCents: 10000 }),
    event('s5', 'giftshop_view'),
    // the month before
    event('s9', 'party_switch', { party: 'two', entry: 'button', eligible: 14 }, null, '2026-11-30'),
    event('s9', 'giftshop_view', null, null, '2026-11-30'),
  ],
  mb_appointments: [],
  bookings: [
    booking({}),
    // San Francisco, cancelled since
    booking({ confirmation_number: 'MIM-MXI4APRA', location_id: 2, status: 'cancelled', subtotal_before_tax: 228, created_at: '2026-12-10T22:00:00.000Z' }),
    // the desk's couples, filed by the appointment sync
    booking({ confirmation_number: 'MB-20261205-100200300', created_at: '2026-12-05T15:00:00.000Z' }),
    // 30 Nov at 22:00 in Panama: the month before
    booking({ confirmation_number: 'MIM-NOV30AAA', created_at: '2026-12-01T03:00:00.000Z' }),
    // a single booking
    booking({ confirmation_number: 'MIM-SINGLE01', is_couples: false, services: [{ name: 'Mimosa Relax' }] }),
  ],
  gc_orders: [
    card({}),
    // 6 Dec at 22:16 in Panama, stored as the 7th in UTC
    card({ order_number: 'MO-0003F5-G1', paid_at: '2026-12-07T03:16:00.000Z', item_kind: 'treatments', base_amount_cents: 7900, total_cents: 8453, face_value_cents: null, delivery_email: true, delivery_whatsapp: false }),
    // refunded from the orders list
    card({ order_number: 'MO-0003F9-G1', paid_at: '2026-12-08T15:00:00.000Z', base_amount_cents: 20000, total_cents: 20000, face_value_cents: 24000 }),
    // the month before
    card({ order_number: 'GC261130-AB12', paid_at: '2026-11-30T20:00:00.000Z' }),
    // never paid
    card({ order_number: 'GC261205-CD34', status: 'pending', paid_at: null }),
  ],
  orders: [
    { order_number: 'MO-0003F2', status: 'fulfilled' },
    { order_number: 'MO-0003F5', status: 'fulfilled' },
    { order_number: 'MO-0003F9', status: 'refunded' },
  ],
})

const withDb = (tables: Record<string, FakeTable>) => {
  db = fakeSupabase(tables)
  return db
}

const steps = (funnel: Array<{ step: string; sessions: number }>) =>
  Object.fromEntries(funnel.map((s) => [s.step, s.sessions]))

beforeEach(() => {
  nextId = 1
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('getMarketing: couples bookings', () => {
  it("gives the month's visits in Para dos and the pairs the site booked", async () => {
    withDb(world())
    const { couples } = await getMarketing('mtd', 'all')
    expect(steps(couples.funnel)).toEqual({ entered: 2, chose: 1, bag: 1, booked: 1 })
    expect(couples.bookings).toEqual({ made: 2, cancelled: 1, value: 168 })
  })

  it("keeps to one spa's pairs when a spa is chosen", async () => {
    withDb(world())
    expect((await getMarketing('mtd', 1)).couples.bookings).toEqual({ made: 1, cancelled: 0, value: 168 })
    expect((await getMarketing('mtd', 2)).couples.bookings).toEqual({ made: 1, cancelled: 1, value: 0 })
  })

  it('reads no name, phone or email of a client', async () => {
    const fake = withDb(world())
    await getMarketing('mtd', 'all')
    const columns = fake.selects.filter((s) => s.table === 'bookings').map((s) => s.columns).join(',')
    expect(columns).not.toMatch(/client|phone|email|\*/)
  })

  it('still gives the rest of the page when the bookings cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const tables = world()
    delete tables.bookings
    withDb(tables)
    const payload = await getMarketing('mtd', 'all')
    expect(payload.couples.bookings).toBeNull()
    expect(steps(payload.couples.funnel)).toEqual({ entered: 2, chose: 1, bag: 1, booked: 1 })
    expect(payload.traffic.pageViews).toBe(2)
    expect(payload.giftCards.sales?.cards).toBe(2)
  })
})

describe('getMarketing: online gift cards', () => {
  const expectedSales = {
    orders: 2,
    cards: 2,
    sold: 179,
    refunded: { cards: 1, amount: 200 },
    byKind: [
      { kind: 'giftcard', cards: 1, sold: 100, cardValue: 120 },
      { kind: 'certificate', cards: 1, sold: 79, cardValue: null },
    ],
    byDelivery: [
      { method: 'email', cards: 1 },
      { method: 'whatsapp', cards: 1 },
      { method: 'pickup', cards: 0 },
      { method: 'self', cards: 0 },
    ],
  }

  it("gives the month's shop visits and the cards paid in it", async () => {
    withDb(world())
    const { giftCards } = await getMarketing('mtd', 'all')
    expect(steps(giftCards.funnel)).toEqual({ viewed: 2, added: 1, checkout: 1, paid: 1 })
    expect(giftCards.sales).toEqual(expectedSales)
  })

  it('is the same whichever spa is chosen: online sales belong to none', async () => {
    withDb(world())
    const { giftCards } = await getMarketing('mtd', 2)
    expect(steps(giftCards.funnel)).toEqual({ viewed: 2, added: 1, checkout: 1, paid: 1 })
    expect(giftCards.sales).toEqual(expectedSales)
  })

  it('gives last month its own cards', async () => {
    withDb(world())
    const { giftCards } = await getMarketing('lastmonth', 'all')
    expect(steps(giftCards.funnel)).toEqual({ viewed: 1, added: 0, checkout: 0, paid: 0 })
    expect(giftCards.sales?.cards).toBe(1)
    expect(giftCards.sales?.sold).toBe(100)
  })

  it('sends no buyer name or email to the page', async () => {
    withDb(world())
    const payload = await getMarketing('mtd', 'all')
    expect(JSON.stringify(payload)).not.toMatch(/Prueba|example\.com|50760000000/)
  })

  it('still gives the rest of the page when the cards cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const tables = world()
    tables.gc_orders = { error: { message: 'boom' } }
    withDb(tables)
    const payload = await getMarketing('mtd', 'all')
    expect(payload.giftCards.sales).toBeNull()
    expect(steps(payload.giftCards.funnel)).toEqual({ viewed: 2, added: 1, checkout: 1, paid: 1 })
    expect(payload.couples.bookings?.made).toBe(2)
  })

  it('shows the sales as unread, never as "no refunds", when the purchases cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const tables = world()
    tables.orders = { error: { message: 'boom' } }
    withDb(tables)
    expect((await getMarketing('mtd', 'all')).giftCards.sales).toBeNull()
  })
})

describe('getMarketing: what it gave before', () => {
  it('counts sessions, page views and the booking funnel as it did', async () => {
    withDb(world())
    const payload = await getMarketing('mtd', 'all')
    expect(payload.traffic.sessions).toBe(5)
    expect(payload.traffic.pageViews).toBe(2)
    expect(payload.funnel.completed).toBe(1)
    expect(payload.funnel.steps.map((s) => s.step)).toEqual([
      'booking_start',
      'booking_step_services',
      'booking_step_datetime',
      'booking_step_auth',
      'booking_step_confirm',
      'booking_completed',
    ])
  })
})
