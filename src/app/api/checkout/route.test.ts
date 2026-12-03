import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// The site-wide prepay ("online") discount, through the real route against an
// in-memory database: what the order is priced at and what the card is asked
// for. The percent lives in site_settings, a table that was once writable with
// the public key, so the route takes it for a discount only when it is a
// percent from 0 to 100.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  /** What Tilopay was asked to charge, in cents. */
  cardAsks: [] as number[],
  /** Orders handed to the paid-order pipeline with nothing to charge. */
  paidWithoutCard: [] as string[],
}))

vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
vi.mock('@/lib/payments/tilopay', () => ({
  isTilopayConfigured: () => true,
  createTilopayPayment: async (payment: { amountCents: number }) => {
    state.cardAsks.push(payment.amountCents)
    return 'https://tilopay.example/pay'
  },
}))
vi.mock('@/lib/booking/mindbody', () => ({
  getGiftCardBalance: async () => null,
  // The tax-inclusive price Mindbody holds for the treatment: $100.00.
  getPricingOptionForSessionType: async () => ({ priceCents: 10000, pricingOptionId: 77 }),
}))
vi.mock('@/lib/orders/pipeline', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  return {
    ordersAdminClient: () =>
      fakeSupabase(state.tables, { defaults: { orders: () => ({ order_number: 'MO-0007AB' }) } }),
    runPaidOrderPipeline: async (orderId: string) => {
      state.paidWithoutCard.push(orderId)
      return { ok: true }
    },
  }
})

import { POST } from './route'

/** The route's own request for the treatment list. */
const servicesRoute = async (url: string | URL | Request) => {
  if (!String(url).includes('/api/mindbody/services')) throw new Error(`unexpected request: ${String(url)}`)
  return Response.json({ services: [{ Id: 11, Name: 'Masaje Relajante', Price: 93.46, ProgramId: 3, Duration: 60 }] })
}

let caller = 0
/** One treatment paid online by a signed-in client, each time from another address (the route limits attempts per address). */
const payForOneTreatment = () =>
  POST(
    new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({
        session: { services: [{ sessionTypeId: 11 }], startDateTime: '2026-12-10T10:00:00' },
        locationId: 1,
        clientId: 4001,
        buyerName: 'Ana Pérez',
        buyerEmail: 'ana@example.com',
      }),
    })
  )

const withStoredDiscount = (site: Record<string, unknown>) => {
  state.tables = {
    checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: true }],
    gc_shop_settings: [{ id: 1, shop_enabled: true, whatsapp_delivery_enabled: false, default_mindbody_location_id: 1 }],
    site_settings: [site],
    orders: [],
    order_items: [],
    order_payments: [],
  }
}
const order = () => state.tables.orders[0]

beforeEach(() => {
  state.cardAsks = []
  state.paidWithoutCard = []
  vi.stubGlobal('fetch', servicesRoute)
})
afterEach(() => vi.unstubAllGlobals())

describe('POST /api/checkout and the site-wide online discount', () => {
  it('takes the stored percent off a treatment paid online', async () => {
    withStoredDiscount({ online_discount_active: true, online_discount_percent: 15 })

    const res = await payForOneTreatment()

    expect(res.status).toBe(200)
    expect(order()).toMatchObject({ subtotal_cents: 10000, discount_cents: 1500, total_cents: 8500 })
    expect(state.cardAsks).toEqual([8500])
  })

  it.each([150, 1000, -10, 'gratis'])(
    'charges the full price when the stored percent is %s, not a percent from 0 to 100',
    async (stored) => {
      withStoredDiscount({ online_discount_active: true, online_discount_percent: stored })

      const res = await payForOneTreatment()

      expect(order()).toMatchObject({ subtotal_cents: 10000, discount_cents: 0, total_cents: 10000 })
      expect(state.cardAsks).toEqual([10000])
      expect(state.paidWithoutCard).toEqual([])
      expect(await res.json()).toMatchObject({ url: 'https://tilopay.example/pay' })
    }
  )

  it('charges the full price when the discount is switched off', async () => {
    withStoredDiscount({ online_discount_active: false, online_discount_percent: 15 })

    await payForOneTreatment()

    expect(order()).toMatchObject({ discount_cents: 0, total_cents: 10000 })
    expect(state.cardAsks).toEqual([10000])
  })

  // The top of the range is allowed: the admin page lets the owner type 100.
  it('gives the treatment for nothing at exactly 100, and asks the card for nothing', async () => {
    withStoredDiscount({ online_discount_active: true, online_discount_percent: 100 })

    const res = await payForOneTreatment()

    expect(order()).toMatchObject({ discount_cents: 10000, total_cents: 0 })
    expect(state.cardAsks).toEqual([])
    expect(state.paidWithoutCard).toEqual([order().id])
    expect(await res.json()).toMatchObject({ paid: true })
  })
})
