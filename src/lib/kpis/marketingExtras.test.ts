import { describe, expect, it } from 'vitest'
import {
  couplesBookings,
  couplesFunnel,
  giftCardSales,
  giftShopFunnel,
  panamaDayBounds,
  type CardRow,
  type CouplesBookingRow,
  type ExtraEvent,
} from './marketingExtras'

const ev = (
  session_id: string,
  event: string,
  meta: Record<string, unknown> | null = null,
  location_id: number | null = null,
): ExtraEvent => ({ session_id, event, meta, location_id })

const steps = (funnel: Array<{ step: string; sessions: number }>) =>
  Object.fromEntries(funnel.map((s) => [s.step, s.sessions]))

describe('couplesFunnel', () => {
  const two = { mode: 'couples' }

  it('counts each visit once per step, from the tap on "Para dos" to the booking', () => {
    const events = [
      // a: tapped, chose, reached the bag and booked
      ev('a', 'booking_start', { entry: 'button' }),
      ev('a', 'party_switch', { party: 'two', entry: 'button', eligible: 14 }),
      ev('a', 'booking_step_location', two, 1),
      ev('a', 'booking_step_datetime', two, 1),
      ev('a', 'bag_open', { services: 2, ...two }),
      ev('a', 'checkout_start', { services: 2, ...two }, 1),
      ev('a', 'booking_completed', { payment: 'spa', services: 2, ...two }, 1),
      // b: tapped twice and left
      ev('b', 'party_switch', { party: 'two', entry: 'home', eligible: 14 }),
      ev('b', 'party_switch', { party: 'one', entry: 'home', eligible: 14 }),
      ev('b', 'party_switch', { party: 'two', entry: 'home', eligible: 14 }),
      // c: chose both treatments and a time, never opened the bag
      ev('c', 'party_switch', { party: 'two', entry: 'button', eligible: 14 }),
      ev('c', 'booking_step_addons', { count: 0, minutes: 0, ...two }, 2),
      ev('c', 'booking_step_datetime', two, 2),
      // d: reached the bag and stopped
      ev('d', 'party_switch', { party: 'two', entry: 'button', eligible: 14 }),
      ev('d', 'booking_step_datetime', two, 2),
      ev('d', 'bag_open', { services: 2, ...two }),
    ]
    expect(steps(couplesFunnel(events, 'all'))).toEqual({ entered: 4, chose: 3, bag: 2, booked: 1 })
  })

  it('counts a panel opened straight in "Para dos" (no tap) as entered', () => {
    const events = [
      ev('a', 'booking_start', { entry: 'link', ...two }),
      ev('a', 'booking_step_services', { services: [], service_count: 0, ...two }),
    ]
    expect(steps(couplesFunnel(events, 'all'))).toEqual({ entered: 1, chose: 0, bag: 0, booked: 0 })
  })

  it('leaves out a visit that only tapped back to "Para mí" and every single booking', () => {
    const events = [
      ev('a', 'party_switch', { party: 'one', entry: 'button', eligible: 14 }),
      ev('b', 'booking_step_datetime', { services: ['Mimosa Relax'], service_count: 1 }, 1),
      ev('b', 'bag_open', { services: 1 }),
      ev('b', 'booking_completed', { payment: 'spa', services: 1 }, 1),
    ]
    expect(steps(couplesFunnel(events, 'all'))).toEqual({ entered: 0, chose: 0, bag: 0, booked: 0 })
  })

  it("keeps a spa's own events and the ones that name no spa", () => {
    const events = [
      ev('a', 'party_switch', { party: 'two' }),
      ev('a', 'booking_step_datetime', two, 1),
      ev('a', 'booking_completed', two, 1),
      ev('b', 'party_switch', { party: 'two' }, 2),
      ev('b', 'booking_step_datetime', two, 2),
    ]
    expect(steps(couplesFunnel(events, 1))).toEqual({ entered: 1, chose: 1, bag: 1, booked: 1 })
    expect(steps(couplesFunnel(events, 2))).toEqual({ entered: 2, chose: 1, bag: 0, booked: 0 })
  })

  it('gives the four steps in order with nothing recorded', () => {
    expect(couplesFunnel([], 'all')).toEqual([
      { step: 'entered', sessions: 0 },
      { step: 'chose', sessions: 0 },
      { step: 'bag', sessions: 0 },
      { step: 'booked', sessions: 0 },
    ])
  })
})

describe('couplesBookings', () => {
  const pair = (over: Partial<CouplesBookingRow> = {}): CouplesBookingRow => ({
    confirmation_number: 'MIM-MXKMJ79R',
    is_couples: true,
    status: 'confirmed',
    services: [
      { name: 'Mimosa Relax', seat: 'booker' },
      { name: 'Mimosa Relax', seat: 'companion' },
    ],
    subtotal_before_tax: 168,
    ...over,
  })

  it('counts the pairs the site booked and adds up their value before tax', () => {
    const rows = [
      pair(),
      pair({
        confirmation_number: 'MIM-AAAA1111',
        subtotal_before_tax: '228.00',
        services: [
          { name: 'Piedras Calientes', seat: 'booker' },
          { name: 'Extra Craneo Facial', seat: 'booker' },
          { name: 'Mimosa Relax', seat: 'companion' },
          { name: 'Extra Craneo Facial', seat: 'companion' },
        ],
      }),
    ]
    expect(couplesBookings(rows)).toEqual({ made: 2, cancelled: 0, value: 396 })
  })

  it('counts a cancelled pair as made and cancelled, and leaves its value out', () => {
    const rows = [pair(), pair({ confirmation_number: 'MIM-BBBB2222', status: 'cancelled', subtotal_before_tax: 228 })]
    expect(couplesBookings(rows)).toEqual({ made: 2, cancelled: 1, value: 168 })
  })

  it('leaves out what the site did not book as a pair', () => {
    const rows = [
      // the desk's couples, as the appointment sync files them
      pair({ confirmation_number: 'MB-20261212-100200300' }),
      // an attempt that did not get both therapists
      pair({ confirmation_number: 'FAIL-MIZ1ABC', status: 'failed' }),
      // a single booking of the old "Parejas" programme: no seats
      pair({ confirmation_number: 'MIM-CCCC3333', services: [{ name: 'Masaje en Pareja' }] }),
      // one seat only
      pair({ confirmation_number: 'MIM-DDDD4444', services: [{ name: 'Mimosa Relax', seat: 'booker' }] }),
      pair({ confirmation_number: 'MIM-EEEE5555', is_couples: false }),
      pair({ confirmation_number: 'MIM-FFFF6666', services: null }),
    ]
    expect(couplesBookings(rows)).toEqual({ made: 0, cancelled: 0, value: 0 })
  })

  it('counts a pair with no value recorded as worth nothing', () => {
    expect(couplesBookings([pair({ subtotal_before_tax: null })])).toEqual({ made: 1, cancelled: 0, value: 0 })
  })
})

describe('giftShopFunnel', () => {
  it('counts each visit once per step, from the shop to the payment', () => {
    const events = [
      // a: bought a card
      ev('a', 'giftshop_view'),
      ev('a', 'giftshop_view'),
      ev('a', 'giftshop_add_to_bag', { item: 'Gift Card $100', delivery: 'whatsapp' }),
      ev('a', 'checkout_start', { services: 0, giftCards: 1, valueCents: 10000 }),
      ev('a', 'checkout_paid', { orderNumber: 'MO-0003F2', valueCents: 10000 }),
      // b: looked and left
      ev('b', 'giftshop_view'),
      // c: added a card and stopped at checkout
      ev('c', 'giftshop_view'),
      ev('c', 'giftshop_add_to_bag', { item: 'Certificado de Regalo', delivery: 'email' }),
      ev('c', 'checkout_start', { services: 0, giftCards: 1, valueCents: 8453 }),
    ]
    expect(steps(giftShopFunnel(events))).toEqual({ viewed: 3, added: 2, checkout: 2, paid: 1 })
  })

  it('leaves out a paid booking that had no gift card in it', () => {
    const events = [
      ev('a', 'giftshop_view'),
      ev('a', 'checkout_start', { services: 1, giftCards: 0, valueCents: 5500 }, 1),
      ev('a', 'checkout_paid', { orderNumber: 'MO-0003F3', valueCents: 5500 }),
    ]
    expect(steps(giftShopFunnel(events))).toEqual({ viewed: 1, added: 0, checkout: 0, paid: 0 })
  })

  it("counts the first shop's own checkout and payment events", () => {
    const events = [
      ev('a', 'giftshop_view'),
      ev('a', 'giftshop_checkout', { item: 'abc' }),
      ev('a', 'giftshop_paid'),
    ]
    expect(steps(giftShopFunnel(events))).toEqual({ viewed: 1, added: 0, checkout: 1, paid: 1 })
  })
})

describe('giftCardSales', () => {
  const card = (over: Partial<CardRow> = {}): CardRow => ({
    order_number: 'MO-0003F2-G1',
    status: 'fulfilled',
    item_kind: 'monetary',
    base_amount_cents: 10000,
    total_cents: 10000,
    face_value_cents: 12000,
    delivery_email: false,
    delivery_whatsapp: true,
    pickup_config_id: null,
    refunded_at: null,
    refund_amount_cents: null,
    ...over,
  })

  it('adds up the cards sold, by purchase, by kind and by how they are delivered', () => {
    const rows = [
      card(),
      // the same purchase: a second card, sent by email
      card({ order_number: 'MO-0003F2-G2', base_amount_cents: 5000, total_cents: 5000, face_value_cents: null, delivery_email: true, delivery_whatsapp: false }),
      // a certificate of treatments, picked up at a spa; its price carries 7% tax
      card({ order_number: 'MO-0003F5-G1', status: 'paid', item_kind: 'treatments', base_amount_cents: 7900, total_cents: 8453, face_value_cents: null, delivery_whatsapp: false, pickup_config_id: 'cfg-1' }),
      // a catalogue card for set treatments, from the first shop; the buyer hands it over
      card({ order_number: 'GC261201-AB12', item_kind: 'experience', base_amount_cents: 9000, total_cents: 9630, face_value_cents: null, delivery_whatsapp: false }),
    ]
    expect(giftCardSales(rows, new Set())).toEqual({
      orders: 3,
      cards: 4,
      sold: 319,
      refunded: { cards: 0, amount: 0 },
      byKind: [
        // a balance card is worth its face value (the bonus included), else what was paid
        { kind: 'giftcard', cards: 2, sold: 150, cardValue: 170 },
        // a card for treatments has no balance
        { kind: 'certificate', cards: 2, sold: 169, cardValue: null },
      ],
      byDelivery: [
        { method: 'email', cards: 1 },
        { method: 'whatsapp', cards: 1 },
        { method: 'pickup', cards: 1 },
        { method: 'self', cards: 1 },
      ],
    })
  })

  it('takes a refunded card out of the sales and reports it apart', () => {
    const rows = [
      card(),
      // refunded on its own row
      card({ order_number: 'GC261202-CD34', status: 'refunded', base_amount_cents: 5000, total_cents: 5000 }),
      card({ order_number: 'GC261203-EF56', refund_amount_cents: 2500, base_amount_cents: 2500, total_cents: 2500 }),
      // refunded from the orders list: the purchase says so
      card({ order_number: 'MO-0003F9-G1', base_amount_cents: 20000, total_cents: 20000 }),
    ]
    const sales = giftCardSales(rows, new Set(['MO-0003F9']))
    expect(sales.cards).toBe(1)
    expect(sales.orders).toBe(1)
    expect(sales.sold).toBe(100)
    expect(sales.refunded).toEqual({ cards: 3, amount: 275 })
    expect(sales.byKind[0]).toEqual({ kind: 'giftcard', cards: 1, sold: 100, cardValue: 120 })
  })

  it('leaves out a card that was never paid', () => {
    const rows = [
      card({ order_number: 'GC261204-AA11', status: 'pending' }),
      card({ order_number: 'GC261204-BB22', status: 'payment_failed' }),
      card({ order_number: 'GC261204-CC33', status: 'abandoned' }),
    ]
    expect(giftCardSales(rows, new Set())).toEqual({
      orders: 0,
      cards: 0,
      sold: 0,
      refunded: { cards: 0, amount: 0 },
      byKind: [
        { kind: 'giftcard', cards: 0, sold: 0, cardValue: 0 },
        { kind: 'certificate', cards: 0, sold: 0, cardValue: null },
      ],
      byDelivery: [
        { method: 'email', cards: 0 },
        { method: 'whatsapp', cards: 0 },
        { method: 'pickup', cards: 0 },
        { method: 'self', cards: 0 },
      ],
    })
  })

  it('keeps cents exact when many cards are added up', () => {
    const rows = Array.from({ length: 3 }, (_, i) =>
      card({ order_number: `MO-0004A${i}-G1`, base_amount_cents: 3333, total_cents: 3333, face_value_cents: 3333 }))
    expect(giftCardSales(rows, new Set()).sold).toBe(99.99)
  })
})

describe('panamaDayBounds', () => {
  it('turns a range of days on the spa clock into the moments that start and end it', () => {
    expect(panamaDayBounds({ start: '2026-12-01', end: '2026-12-12' })).toEqual({
      from: '2026-12-01T05:00:00.000Z',
      before: '2026-12-13T05:00:00.000Z',
    })
  })

  it('crosses a year end', () => {
    expect(panamaDayBounds({ start: '2026-12-31', end: '2026-12-31' })).toEqual({
      from: '2026-12-31T05:00:00.000Z',
      before: '2027-01-01T05:00:00.000Z',
    })
  })
})
