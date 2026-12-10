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
  /** Every table the route read, in order. */
  reads: [] as string[],
  /** Tables whose reads the database does not answer. */
  failReads: [] as string[],
  /** The next writes, per table and in order: `false` is a write the database does not take. */
  writesTaken: {} as Record<string, boolean[]>,
  /** The paid-order pipeline stops on a read the database did not answer (it throws, as the real one does). */
  pipelineStops: false,
  /** The sender-name migration has not been run: gc_orders has no from_name column. */
  noSenderColumn: false,
  /** Every column list asked of gc_orders, in order. */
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
vi.mock('@/lib/booking/mindbody', () => ({
  getGiftCardBalance: async () => null,
  // The tax-inclusive price Mindbody holds for the treatment: $100.00.
  getPricingOptionForSessionType: async () => ({ priceCents: 10000, pricingOptionId: 77 }),
}))
vi.mock('@/lib/orders/pipeline', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  const { withoutColumns } = await import('@/lib/testing/missingColumn')
  return {
    ordersAdminClient: () => {
      const client = fakeSupabase(state.tables, {
        defaults: { orders: () => ({ order_number: 'MO-0007AB' }) },
        readFails: (table) => { state.reads.push(table); return state.failReads.includes(table) },
        writeFails: (table) => state.writesTaken[table]?.shift() === false,
      })
      return state.noSenderColumn ? withoutColumns(client, 'gc_orders', ['from_name'], state.gcOrdersSelects) : client
    },
    runPaidOrderPipeline: async (orderId: string) => {
      state.paidWithoutCard.push(orderId)
      if (state.pipelineStops) throw new Error(`order ${orderId} could not be read (its items): the database did not answer`)
      return { ok: true }
    },
  }
})

// Who is signed in: the Mindbody client their account is linked to (null: nobody).
const signedIn = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => signedIn)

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
const withTreatmentShop = () => {
  state.tables = {
    checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: true }],
    gc_shop_settings: [{ id: 1, shop_enabled: true, whatsapp_delivery_enabled: false, default_mindbody_location_id: 1, treatments_mindbody_giftcard_id: 10121 }],
    site_settings: [{ online_discount_active: false }],
    treatment_settings: [
      { mindbody_service_id: 101, service_name: 'Masaje Relajante', program_id: 4, price: 75, duration: 60, is_visible: true, sort_order: 1 },
      { mindbody_service_id: 201, service_name: 'Facial Hidratante', program_id: 6, price: 65, duration: 60, is_visible: true, sort_order: 2 },
    ],
    promotions: [], gc_catalog_items: [], orders: [], order_items: [], order_payments: [],
  }
}
/** One treatment card (two massages and a facial) for Luis, bought by Ana, each time from another address. */
const payForTreatmentCard = (card: Record<string, unknown> = {}) =>
  POST(new NextRequest('https://mimosa.example/api/checkout', {
    method: 'POST',
    headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
    body: JSON.stringify({
      giftCards: [{ selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
        recipientName: 'Luis', recipientEmail: 'luis@example.com', deliveryMethod: 'email', ...card }],
      buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com',
    }),
  }))
const order = () => state.tables.orders[0]

beforeEach(() => {
  state.cardAsks = []
  state.paidWithoutCard = []
  state.reads = []
  state.failReads = []
  state.writesTaken = {}
  state.pipelineStops = false
  state.noSenderColumn = false
  state.gcOrdersSelects = []
  signedIn.sessionClientId.mockReset()
  signedIn.sessionClientId.mockResolvedValue(4001)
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

// An order with nothing left for the card (a gift card covers it, or it costs
// nothing) is run right here, with no bank page in between. The run reads the
// order, and stops (it throws) when the database does not answer. An error
// with nothing in it left the buyer on the checkout page with their bag, free
// to order again, while the orders cron went on to finish the first order.
// A bag with an appointment is booked for the client signed in, never for a
// client the browser names: the order's client is the one the pipeline books for.
describe('POST /api/checkout and who an appointment is for', () => {
  beforeEach(() => withStoredDiscount({ online_discount_active: false }))
  const payAsSomeoneElse = () =>
    POST(new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({
        session: { services: [{ sessionTypeId: 11 }], startDateTime: '2026-12-10T10:00:00' },
        locationId: 1,
        clientId: 9999,
        buyerName: 'Ana Pérez',
        buyerEmail: 'ana@example.com',
      }),
    }))

  it('takes the order\'s client from the session, not from the request', async () => {
    const res = await payAsSomeoneElse()

    expect(res.status).toBe(200)
    expect(order().mindbody_client_id).toBe('4001')
  })

  it('refuses with 401 when nobody is signed in: no order, nothing charged', async () => {
    signedIn.sessionClientId.mockResolvedValue(null)

    const res = await payAsSomeoneElse()

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(state.tables.orders).toEqual([])
    expect(state.cardAsks).toEqual([])
  })

  it('answers 500 when the link to the client cannot be read: no order, nothing charged', async () => {
    signedIn.sessionClientId.mockRejectedValue(new Error('the database did not answer'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await payAsSomeoneElse()

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(state.tables.orders).toEqual([])
    expect(state.cardAsks).toEqual([])
    logged.mockRestore()
  })

  it('sells gift cards without asking who is signed in, as before', async () => {
    withTreatmentShop()
    signedIn.sessionClientId.mockResolvedValue(null)

    const res = await payForTreatmentCard()

    expect(res.status).toBe(200)
    expect(signedIn.sessionClientId).not.toHaveBeenCalled()
  })
})

describe('POST /api/checkout for an order with nothing left for the card, when its run stops on a read', () => {
  let logged: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    withStoredDiscount({ online_discount_active: true, online_discount_percent: 100 })
    state.pipelineStops = true
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('sends the buyer to the thank-you page, which says "confirming" until the order is finished', async () => {
    const res = await payForOneTreatment()

    expect(res.status).toBe(200)
    const answer = await res.json()
    expect(answer).toMatchObject({ paid: true, orderNumber: 'MO-0007AB' })
    expect(answer.redirect).toContain('https://mimosa.example/es/checkout/gracias?o=MO-0007AB&k=')
  })

  it('leaves the order authorized, which the orders cron runs again, and says so in the log', async () => {
    await payForOneTreatment()

    expect(order().status).toBe('authorized')
    expect(state.paidWithoutCard).toEqual([order().id])
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('MO-0007AB')
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  // No run is coming for an order that was never taken as paid: nothing would
  // finish it, so the buyer is not told to wait for it.
  it('asks the buyer to try again when the order could not be taken as paid either', async () => {
    state.writesTaken = { orders: [true, false] } // the order is created; its claim is not taken

    const res = await payForOneTreatment()

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No pudimos completar el pedido. Intenta de nuevo.' })
    expect(order().status).toBe('totals_verified')
  })
})

describe('POST /api/checkout and a treatment gift card', () => {
  beforeEach(() => withTreatmentShop())

  it('charges a treatment card at the server price and stores what it holds', async () => {
    const res = await payForTreatmentCard({ expectedTotalCents: 23005 })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([23005])
    expect(state.tables.order_items[0]).toMatchObject({
      item_type: 'gift_card', name_es: 'Certificado de Regalo', gc_catalog_item_id: null,
      unit_price_cents: 23005, total_cents: 23005, tax_cents: 1505, tax_rate_code: '01', gc_face_value_cents: 23005,
      gc_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'] })
  })
  it('takes a treatment card by WhatsApp only while WhatsApp delivery is on', async () => {
    const wa = { deliveryMethod: 'whatsapp', recipientEmail: undefined, recipientPhone: '50766123456' }
    const off = await payForTreatmentCard(wa)
    expect(off.status).toBe(400)
    expect(await off.json()).toEqual({ error: 'La entrega por WhatsApp no está disponible todavía.' })
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders ?? []).toEqual([])

    state.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    const on = await payForTreatmentCard(wa)
    expect(on.status).toBe(200)
    expect(state.cardAsks).toEqual([23005])
    expect(state.tables.order_items[0]).toMatchObject({
      item_type: 'gift_card', name_es: 'Certificado de Regalo', total_cents: 23005,
      gc_delivery_method: 'whatsapp', gc_recipient_phone: '50766123456', gc_recipient_email: null })
  })
  it('stops, charges nothing and creates no order when a price changed since the bag', async () => {
    const res = await payForTreatmentCard({ expectedTotalCents: 21000 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Los precios cambiaron desde que armaste este regalo. Quítalo de tu bolsa y vuelve a armarlo.')
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders ?? []).toEqual([])
  })
  it('does not sell a treatment card while the setting is empty', async () => {
    state.tables.gc_shop_settings[0].treatments_mindbody_giftcard_id = null
    const res = await payForTreatmentCard({ expectedTotalCents: 23005 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Gift card no disponible')
    expect(state.cardAsks).toEqual([])
    expect(state.paidWithoutCard).toEqual([])
    expect(state.tables.orders).toEqual([])
    expect(state.tables.order_items).toEqual([])
    expect(state.tables.gift_cards ?? []).toEqual([])
  })
  it('stops, charges nothing and creates no order when the promotion ended while it sat in the bag', async () => {
    state.tables.promotions = [{ id: 'p1', title_es: 'Promo Navidad', title_en: null, services: ['Masaje Relajante'],
      price: 99, valid_from: '2020-12-01', valid_until: '2020-12-31', is_active: true, sort_order: 1 }]
    const res = await payForTreatmentCard({ selection: { treatments: [], promotionId: 'p1' }, expectedTotalCents: 10593 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Un tratamiento de tu regalo ya no está disponible. Vuelve a armarlo.')
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders).toEqual([])
  })
  it('keeps the promotion a card holds', async () => {
    state.tables.promotions = [{ id: 'p1', title_es: 'Promo Navidad', title_en: 'Christmas', services: ['Masaje Relajante'],
      price: 99, valid_from: '2020-12-01', valid_until: '2099-12-31', is_active: true, sort_order: 1 }]
    const res = await payForTreatmentCard({ selection: { treatments: [], promotionId: 'p1' }, expectedTotalCents: 10593 })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([10593])
    expect(state.tables.order_items[0]).toMatchObject({ name_es: 'Promo Navidad', name_en: 'Christmas',
      gc_promotion_id: 'p1', gc_promotion_name: 'Promo Navidad', gc_treatment_names: ['Masaje Relajante'] })
  })
  it('refuses a selection that is not shaped like one, without charging', async () => {
    for (const selection of [{}, { treatments: 'x' }, { treatments: [{ id: 101 }] }]) {
      const res = await payForTreatmentCard({ selection })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Este regalo no es válido. Vuelve a armarlo.')
    }
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders).toEqual([])
  })
  it('charges nothing and creates no order when the treatment list cannot be read', async () => {
    state.failReads = ['treatment_settings']
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await payForTreatmentCard()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Gift card no disponible')
    expect(logged).toHaveBeenCalledWith('treatment card options read failed:', expect.any(Error))
    logged.mockRestore()
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders).toEqual([])
  })
  // No code takes anything off a gift card (owner, 2026-12-05): Mindbody would issue the card for less than it says.
  it.each(['gift_cards', 'all'])('refuses a "%s" code on a bag of gift cards: nothing is charged, no order is made', async (scope) => {
    state.tables.gc_catalog_items = [{ id: 'c1', kind: 'monetary', name_es: 'Gift Card $100', name_en: 'Gift Card $100',
      amount_cents: 10000, is_active: true, default_design_slug: 'general' }]
    state.tables.promo_codes = [{ id: 'pc1', code: 'REGALO10', kind: 'percent', value: 10, scope, program_ids: [],
      min_subtotal_cents: 0, starts_at: null, ends_at: null, max_uses: null, max_uses_per_customer: null, is_active: true }]
    state.tables.promo_redemptions = []
    const res = await POST(new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({
        giftCards: [
          { catalogItemId: 'c1', recipientName: 'Eva', recipientEmail: 'eva@example.com', deliveryMethod: 'email' },
          { selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
            recipientName: 'Luis', recipientEmail: 'luis@example.com', deliveryMethod: 'email' },
        ],
        promoCode: 'REGALO10',
        buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com',
      }),
    }))
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ promoRejection: 'no_eligible_items' })
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders).toEqual([])
    expect(state.tables.order_items ?? []).toEqual([])
  })
  // The new order_items columns come from a migration not yet run on the shared database.
  it('sells a catalogue card exactly as before: no treatment reads, no new columns', async () => {
    state.tables.gc_catalog_items = [{ id: 'c1', kind: 'monetary', name_es: 'Gift Card $50', name_en: 'Gift Card $50',
      amount_cents: 5000, is_active: true, default_design_slug: 'general' }]
    const res = await payForTreatmentCard({ selection: undefined, expectedTotalCents: undefined, catalogItemId: 'c1' })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([5000])
    expect(state.reads).not.toContain('treatment_settings')
    expect(state.reads).not.toContain('promotions')
    expect(state.reads.filter(t => t === 'gc_shop_settings')).toHaveLength(1)
    const row = state.tables.order_items[0]
    expect(row).toMatchObject({ gc_catalog_item_id: 'c1', unit_price_cents: 5000 })
    for (const col of ['gc_treatment_names', 'gc_promotion_id', 'gc_promotion_name', 'gc_kind']) expect(row).not.toHaveProperty(col)
  })
})

describe('POST /api/checkout and a gift card picked up at a spa', () => {
  const catalogue = () => [{ id: 'c1', kind: 'monetary', name_es: 'Gift Card $50', name_en: 'Gift Card $50',
    amount_cents: 5000, is_active: true, default_design_slug: 'general' }]
  const withPickup = (enabled: boolean) => {
    withTreatmentShop()
    Object.assign(state.tables.gc_shop_settings[0], { pickup_enabled: enabled, serial_config_id: 'cfg-online' })
    state.tables.gc_catalog_items = catalogue()
    state.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true },
      { id: 'cfg-sfc', location_name: 'San Francisco', is_active: true },
      { id: 'cfg-online', location_name: 'Online', is_active: true },
    ]
  }
  const buy = (giftCards: Array<Record<string, unknown>>) =>
    POST(new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({ giftCards, buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com' }),
    }))
  const pickupCard = (o: Record<string, unknown> = {}) => ({ catalogItemId: 'c1', recipientName: 'Luis', message: 'Para ti',
    deliveryMethod: 'pickup', pickupConfigId: 'cfg-cde', ...o })
  const emailCard = { catalogItemId: 'c1', recipientName: 'Eva', recipientEmail: 'eva@example.com', deliveryMethod: 'email' }

  it('stores the spa on the pick-up line only, at the same price', async () => {
    withPickup(true)
    const res = await buy([pickupCard(), emailCard])
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([10000])
    const [pick, mail] = state.tables.order_items
    expect(pick).toMatchObject({ gc_delivery_method: 'pickup', gc_pickup_config_id: 'cfg-cde', gc_recipient_name: 'Luis',
      gc_message: 'Para ti', gc_recipient_email: null, gc_delivery_date: null, unit_price_cents: 5000, total_cents: 5000 })
    expect(pick).not.toHaveProperty('gc_recipient_phone')
    expect(mail).toMatchObject({ gc_delivery_method: 'email', gc_recipient_email: 'eva@example.com', unit_price_cents: 5000 })
    expect(mail).not.toHaveProperty('gc_pickup_config_id')
  })
  it('works for a treatment card too', async () => {
    withPickup(true)
    const res = await payForTreatmentCard({ deliveryMethod: 'pickup', pickupConfigId: 'cfg-sfc', recipientEmail: undefined })
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([23005])
    expect(state.tables.order_items[0]).toMatchObject({ gc_delivery_method: 'pickup', gc_pickup_config_id: 'cfg-sfc', total_cents: 23005 })
  })
  it.each([
    ['pick-up is switched off', false, 'cfg-cde', 'La recogida en el spa no está disponible en este momento.'],
    ['the spa is not one that offers it', true, 'cfg-online', 'Elige el spa donde se recoge la tarjeta'],
    ['no spa was chosen', true, undefined, 'Elige el spa donde se recoge la tarjeta'],
  ])('refuses with 400, charges nothing and makes no order when %s', async (_why, enabled, spa, answer) => {
    withPickup(enabled)
    const res = await buy([pickupCard({ pickupConfigId: spa }), emailCard])
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(answer)
    expect(state.cardAsks).toEqual([])
    expect(state.tables.orders).toEqual([])
    expect(state.tables.order_items).toEqual([])
  })
  it('refuses when the settings cannot be read (pick-up counts as off)', async () => {
    withPickup(true)
    state.failReads = ['gift_card_serial_config']
    const res = await buy([pickupCard()])
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('La recogida en el spa no está disponible en este momento.')
    expect(state.tables.orders).toEqual([])
  })
  // The pick-up columns come from a migration run by hand after this code ships.
  it('a bag with no pick-up card reads and writes exactly what it did before', async () => {
    withPickup(true)
    const res = await buy([emailCard, { ...emailCard, deliveryMethod: 'self', recipientEmail: undefined, pickupConfigId: 'cfg-cde' }])
    expect(res.status).toBe(200)
    expect(state.reads).not.toContain('gift_card_serial_config')
    expect(state.reads.filter(t => t === 'gc_shop_settings')).toHaveLength(1)
    for (const row of state.tables.order_items) expect(row).not.toHaveProperty('gc_pickup_config_id')
  })
})

describe('POST /api/checkout and the sender name ("De parte de")', () => {
  const catalogue = () => [{ id: 'c1', kind: 'monetary', name_es: 'Gift Card $50', name_en: 'Gift Card $50',
    amount_cents: 5000, is_active: true, default_design_slug: 'general' }]
  const buy = (giftCards: Array<Record<string, unknown>>) =>
    POST(new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({ giftCards, buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com' }),
    }))
  const emailCard = { catalogItemId: 'c1', recipientName: 'Eva', recipientEmail: 'eva@example.com', deliveryMethod: 'email' }
  beforeEach(() => {
    withTreatmentShop()
    state.tables.gc_catalog_items = catalogue()
    state.tables.gc_orders = []
  })

  it('stores the cleaned name on the line that sent it, when the columns exist', async () => {
    const res = await buy([{ ...emailCard, fromName: '  Ana   y Luis ' }, emailCard])
    expect(res.status).toBe(200)
    const [named, plain] = state.tables.order_items
    expect(named).toMatchObject({ gc_from_name: 'Ana y Luis', unit_price_cents: 5000 })
    expect(plain).not.toHaveProperty('gc_from_name')
  })
  it('works for a treatment card too, and cuts a name of 200 characters to 80', async () => {
    const res = await payForTreatmentCard({ fromName: 'x'.repeat(200) })
    expect(res.status).toBe(200)
    expect(state.tables.order_items[0].gc_from_name).toBe('x'.repeat(80))
  })
  it('asks about the columns once for the whole bag, not once per card', async () => {
    state.noSenderColumn = true
    await buy([{ ...emailCard, fromName: 'Ana' }, { ...emailCard, fromName: 'Luis' }, { ...emailCard, fromName: 'Eva' }])
    expect(state.gcOrdersSelects).toEqual(['from_name'])
  })
  // The columns come from a migration the owner runs by hand after this code ships.
  it('drops a name sent by the browser, and inserts exactly what it did before, while the columns do not exist', async () => {
    state.noSenderColumn = true
    const res = await buy([{ ...emailCard, fromName: 'Ana' }, emailCard])
    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([10000])
    for (const row of state.tables.order_items) expect(row).not.toHaveProperty('gc_from_name')
    const unnamed = { ...state.tables.order_items[1] }
    expect(state.tables.order_items[0]).toEqual({ ...unnamed, id: state.tables.order_items[0].id, sort_order: 0 })
  })
  it('does the same for a treatment card', async () => {
    state.noSenderColumn = true
    const res = await payForTreatmentCard({ fromName: 'Ana' })
    expect(res.status).toBe(200)
    expect(state.tables.order_items[0]).not.toHaveProperty('gc_from_name')
  })
  it('a bag that sends no name (or a blank one) asks nothing about the columns', async () => {
    state.noSenderColumn = true
    const res = await buy([emailCard, { ...emailCard, fromName: '   ' }, { ...emailCard, fromName: 7 }])
    expect(res.status).toBe(200)
    expect(state.gcOrdersSelects).toEqual([])
    for (const row of state.tables.order_items) expect(row).not.toHaveProperty('gc_from_name')
  })
})

// A couples appointment is always paid at the spa (spec 2026-12-09 couples
// §8.5): checkout never offers it online, and this route refuses one sent by hand.
describe('POST /api/checkout and an appointment for two', () => {
  const pay = (order: Record<string, unknown>) =>
    POST(new NextRequest('https://mimosa.example/api/checkout', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({ locationId: 1, buyerName: 'Ana Pérez', buyerEmail: 'ana@example.com', website: '', ...order }),
    }))

  it('refuses it with 400 reason couples: no order written, nothing charged', async () => {
    withStoredDiscount({ online_discount_active: false })

    const res = await pay({
      session: { services: [{ sessionTypeId: 11, isAddon: false }], staffRequested: false, startDateTime: '2026-12-10T10:00:00', couples: true },
    })

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'La cita en pareja se paga en el spa.', reason: 'couples' })
    expect(state.tables.orders).toEqual([])
    expect(state.tables.order_items).toEqual([])
    expect(state.cardAsks).toEqual([])
    expect(state.paidWithoutCard).toEqual([])
  })

  it('still sells gift cards alone right after a booking at the spa (session null)', async () => {
    withTreatmentShop()

    const res = await pay({
      session: null,
      giftCards: [{ selection: { treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] }, expectedTotalCents: 23005,
        recipientName: 'Luis', recipientEmail: 'luis@example.com', deliveryMethod: 'email' }],
    })

    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([23005])
  })

  it('still sells one person\'s appointment paid online (couples false or absent)', async () => {
    withStoredDiscount({ online_discount_active: false })

    const res = await pay({
      session: { services: [{ sessionTypeId: 11 }], startDateTime: '2026-12-10T10:00:00', couples: false },
    })

    expect(res.status).toBe(200)
    expect(state.cardAsks).toEqual([10000])
  })
})
