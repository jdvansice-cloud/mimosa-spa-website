import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const session = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => session)

const db = vi.hoisted(() => ({
  settings: { data: null as unknown, error: null as unknown },
  promo: { data: null as unknown, error: null as unknown },
}))
vi.mock('@/lib/orders/pipeline', () => ({
  ordersAdminClient: () => ({
    from: (table: string) => {
      const result = () => (table === 'promotions' ? db.promo : db.settings)
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => result()
      return chain
    },
  }),
}))

vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://site.example' }))

import { POST } from './route'

const PROMO = {
  id: 'p1', is_active: true, title_es: 'Dos x uno', valid_from: '2020-01-01', valid_until: '2099-01-01',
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
function call(b: unknown) {
  return POST(new NextRequest('http://localhost:3000/api/checkout/reserve', { method: 'POST', body: JSON.stringify(b) }))
}

const fetchMock = vi.fn()

beforeEach(() => {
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
    const res = await call(body({ startDateTime: SATURDAY, services: TWO, promotion: { id: 'p1' } }))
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
    const res = await call(body({ startDateTime: FRIDAY, services, promotion: { id: 'p1' } }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'promotion_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('accepts extra services next to the promotion', async () => {
    const res = await call(body({ services: [...TWO, { sessionTypeId: 99 }], promotion: { id: 'p1' } }))
    expect(res.status).toBe(200)
  })

  it('fails closed when the promotion cannot be read', async () => {
    db.promo = { data: null, error: { message: 'boom' } }
    const res = await call(body({ startDateTime: SATURDAY, services: TWO, promotion: { id: 'p1' } }))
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
    const res = await call(body({ giftCode: 'ABC', services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }, { sessionTypeId: 6 }], promotion: { id: 'p1' } }))
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url).startsWith('https://site.example')).toBe(true)
    expect(String(url)).toBe('https://site.example/api/mindbody/book')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer sekret')
    const sent = JSON.parse(init.body)
    expect(sent).toMatchObject({
      clientId: 100012345,
      locationId: 1,
      locationName: 'Costa del Este',
      services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }, { sessionTypeId: 6 }],
      staffId: 9,
      staffRequested: false,
      startDateTime: WEEKDAY,
      giftCode: 'ABC',
      promotionName: 'Dos x uno',
      promoServiceIds: [5, 6],
    })
    expect(sent).not.toHaveProperty('globalDiscountPercent')
    expect(sent).not.toHaveProperty('clientName')
    expect(sent).not.toHaveProperty('clientPhone')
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
})
