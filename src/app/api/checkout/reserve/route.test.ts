import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const session = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => session)

const db = vi.hoisted(() => ({
  settings: { data: null as unknown, error: null as unknown },
  promo: { data: null as unknown, error: null as unknown },
  /** Every table read, in order. */
  reads: [] as string[],
}))
vi.mock('@/lib/orders/pipeline', () => ({
  ordersAdminClient: () => ({
    from: (table: string) => {
      db.reads.push(table)
      const result = () => (table === 'promotions' ? db.promo : db.settings)
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => result()
      return chain
    },
  }),
}))

// The booking panel on, as the panel is the route's only caller; one block below turns it off.
const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://site.example', FEATURES: flags }))

import { POST } from './route'

const PROMO_ID = '6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b'
const PROMO = {
  id: PROMO_ID, is_active: true, title_es: 'Dos x uno', valid_from: '2020-01-01', valid_until: '2099-01-01',
  mindbody_service_ids: ['5', '6'],
}

const WEEKDAY = '2026-12-10T10:00:00'
const FRIDAY = '2026-12-11T10:00:00'
const SATURDAY = '2026-12-12T10:00:00'
const TWO = [{ sessionTypeId: 5 }, { sessionTypeId: 6 }]

function body(over: Record<string, unknown> = {}) {
  return {
    locale: 'es',
    locationId: 1,
    locationName: 'Costa del Este',
    services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }],
    staffId: 9,
    staffRequested: false,
    startDateTime: WEEKDAY,
    ...over,
  }
}
let caller = 0
/** A reserve request from `ip`; each call from another address unless one is given (the route limits attempts per address). */
function call(b: unknown, ip = `203.0.113.${++caller}`) {
  return POST(
    new NextRequest('http://localhost:3000/api/checkout/reserve', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify(b),
    }),
  )
}

const fetchMock = vi.fn()

beforeEach(() => {
  flags.bookingPanel = true
  db.reads = []
  vi.stubEnv('CRON_SECRET', 'sekret')
  session.sessionClientId.mockReset().mockResolvedValue(100012345)
  db.settings = {
    data: { checkout_enabled: true, services_enabled: true, allow_pay_at_spa: true, peak_prepay_required: true, peak_days: [5, 6, 0] },
    error: null,
  }
  db.promo = { data: PROMO, error: null }
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/checkout/reserve', () => {
  it('asks a signed-out visitor to sign in and books nothing', async () => {
    session.sessionClientId.mockResolvedValue(null)
    const res = await call(body())
    expect(res.status).toBe(401)
    expect((await res.json()).signIn).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 500 when the linked client cannot be read', async () => {
    session.sessionClientId.mockRejectedValue(new Error('db down'))
    const res = await call(body())
    expect(res.status).toBe(500)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses garbage with 400 before any fetch', async () => {
    for (const bad of [
      body({ locationId: 'x' }),
      body({ services: [] }),
      body({ services: [{ name: 'x' }] }),
      body({ startDateTime: 5 }),
      body({ startDateTime: 'mañana' }),
      body({ promotion: 'p1' }),
      null,
    ]) {
      expect((await call(bad)).status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a peak day that needs prepay, naming the reason', async () => {
    const res = await call(body({ startDateTime: FRIDAY }))
    expect(res.status).toBe(409)
    expect((await res.json()).reason).toBe('peak')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses when paying at the spa is not allowed', async () => {
    db.settings = { data: { checkout_enabled: true, services_enabled: true, allow_pay_at_spa: false }, error: null }
    const res = await call(body())
    expect(res.status).toBe(409)
    expect((await res.json()).reason).toBe('spa_not_allowed')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed when the settings cannot be read', async () => {
    db.settings = { data: null, error: { message: 'boom' } }
    const res = await call(body({ startDateTime: FRIDAY }))
    expect(res.status).toBe(500)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('forwards a real promotion on a peak day, with the server\'s title and ids', async () => {
    const res = await call(body({ startDateTime: SATURDAY, services: TWO, promotion: { id: PROMO_ID } }))
    expect(res.status).toBe(200)
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.promotionName).toBe('Dos x uno')
    expect(sent.promoServiceIds).toEqual([5, 6])
  })

  it.each([
    ['unknown id', { data: null, error: null }, TWO],
    ['inactive', { data: null, error: null }, TWO],
    ['expired', { data: { ...PROMO, valid_until: '2020-02-01' }, error: null }, TWO],
    ['not yet valid', { data: { ...PROMO, valid_from: '2099-01-01' }, error: null }, TWO],
    ['not bookable online', { data: { ...PROMO, mindbody_service_ids: ['5', '5'] }, error: null }, [{ sessionTypeId: 5 }]],
    ['services missing a promo id', { data: PROMO, error: null }, [{ sessionTypeId: 5 }]],
  ])('refuses a promotion that is %s', async (_n, promo, services) => {
    db.promo = promo
    const res = await call(body({ startDateTime: FRIDAY, services, promotion: { id: PROMO_ID } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'promotion_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts extra services next to the promotion', async () => {
    const res = await call(body({ services: [...TWO, { sessionTypeId: 99 }], promotion: { id: PROMO_ID } }))
    expect(res.status).toBe(200)
  })

  it('fails closed when the promotion cannot be read', async () => {
    db.promo = { data: null, error: { message: 'boom' } }
    const res = await call(body({ startDateTime: SATURDAY, services: TWO, promotion: { id: PROMO_ID } }))
    expect(res.status).toBe(500)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 502 when the booking route cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNRESET'))
    const res = await call(body())
    expect(res.status).toBe(502)
    expect((await res.json()).error).toBeTruthy()
  })

  it('forwards the booking for the session client with the internal credential', async () => {
    const res = await call(body({ giftCode: 'ABC', services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }, { sessionTypeId: 6 }], promotion: { id: PROMO_ID } }))
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url).startsWith('https://site.example')).toBe(true)
    expect(String(url)).toBe('https://site.example/api/mindbody/book')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer sekret')
    // The whole body, so a field left out (or one that should not be there) shows.
    // No discount, name or phone: the book route uses the Mindbody client's own.
    expect(JSON.parse(init.body)).toEqual({
      clientId: 100012345,
      locationId: 1,
      locationName: 'Costa del Este',
      services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }, { sessionTypeId: 6 }],
      staffId: 9,
      staffRequested: false,
      startDateTime: WEEKDAY,
      totalDuration: 60,
      giftCode: 'ABC',
      promotionName: 'Dos x uno',
      promoServiceIds: [5, 6],
    })
  })

  it("sends the appointment's length, its services' minutes added up (90 + 15 = 105)", async () => {
    await call(body({ services: [{ sessionTypeId: 5, name: 'Masaje 90', duration: 90 }, { sessionTypeId: 300, name: 'Extra', duration: 15 }] }))
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent.totalDuration).toBe(105)
  })

  it('sends no length when no service has minutes (the book route refuses those with its own line)', async () => {
    await call(body({ services: [{ sessionTypeId: 5, name: 'Masaje' }] }))
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent).not.toHaveProperty('totalDuration')
  })

  it('sends no promotion fields without a promotion', async () => {
    await call(body())
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sent).not.toHaveProperty('promotionName')
    expect(sent).not.toHaveProperty('promoServiceIds')
  })

  it('passes a taken time through unchanged', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'x', timeUnavailable: true }), { status: 409 }))
    const res = await call(body())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'x', timeUnavailable: true })
  })

  it('returns the book route answer on success', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, appointmentIds: [7] }), { status: 200 }))
    const res = await call(body())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, appointmentIds: [7] })
  })

  // The visitor's session was checked here first: a 401 from the book route is
  // its refusal of the site's own credential, never "sign in again".
  it("answers 502, not the book route's 401, when the book route refuses the site's credential, and logs nothing personal", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'Se requiere iniciar sesión para reservar' }), { status: 401 }))
    const res = await call(body())
    expect(res.status).toBe(502)
    const answer = await res.json()
    expect(answer).toEqual({ error: 'No pudimos completar la reserva. Intenta de nuevo.' })
    expect(answer).not.toHaveProperty('signIn')
    const logged = errors.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).toContain('401')
    expect(logged).not.toContain('100012345')
    expect(logged).not.toContain('Costa del Este')
  })

  describe('what it checks before booking', () => {
    it.each([
      ['a time with a zone after it', '2026-12-10T10:00:00Z'],
      ['a time with text after it', '2026-12-10T10:00garbage'],
      ['a time with milliseconds', '2026-12-10T10:00:00.000'],
      ['a date with text before it', 'x2026-12-10T10:00'],
    ])('refuses %s with 400', async (_what, startDateTime) => {
      const res = await call(body({ startDateTime }))
      expect(res.status).toBe(400)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('takes a time with or without seconds', async () => {
      expect((await call(body({ startDateTime: '2026-12-10T10:00' }))).status).toBe(200)
      expect((await call(body({ startDateTime: '2026-12-10T10:00:00' }))).status).toBe(200)
    })

    it('refuses a promotion id that is not a uuid with 400 promotion_invalid, without asking the database', async () => {
      const res = await call(body({ startDateTime: SATURDAY, services: TWO, promotion: { id: "1' or '1'='1" } }))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'promotion_invalid' })
      expect(db.reads).not.toContain('promotions')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it.each([[3], [0], [-1], [1.5]])('refuses spa %s, which is not one the site books, with 400', async (locationId) => {
      const res = await call(body({ locationId }))
      expect(res.status).toBe(400)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('books at both spas', async () => {
      expect((await call(body({ locationId: 1 }))).status).toBe(200)
      expect((await call(body({ locationId: 2, locationName: 'San Francisco' }))).status).toBe(200)
    })
  })

  it('answers 429 past five attempts a minute from one address, and books nothing more', async () => {
    const ip = '198.51.100.250'
    for (let n = 0; n < 5; n++) expect((await call(body(), ip)).status).toBe(200)

    const sixth = await call(body(), ip)

    expect(sixth.status).toBe(429)
    expect(sixth.headers.get('Retry-After')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(5)
    // Another address is not held back.
    expect((await call(body())).status).toBe(200)
  })
})

describe('POST /api/checkout/reserve with the booking panel off', () => {
  it('answers 404 and reads, asks and books nothing', async () => {
    flags.bookingPanel = false
    const res = await call(body())
    expect(res.status).toBe(404)
    expect(session.sessionClientId).not.toHaveBeenCalled()
    expect(db.reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
