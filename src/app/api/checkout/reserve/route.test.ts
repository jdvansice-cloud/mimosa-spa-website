import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow } from '@/lib/testing/fakeSupabase'

const session = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => session)

const db = vi.hoisted(() => ({
  settings: { data: null as unknown, error: null as unknown },
  promo: { data: null as unknown, error: null as unknown },
  /** The treatments ticked "Disponible en pareja" (treatment_settings, read as a list). */
  couples: { data: null as unknown, error: null as unknown },
  /** Every table read, in order. */
  reads: [] as string[],
  /** The email offer tables (email_offers, email_offer_uses), where filters and writes really apply. */
  offers: null as unknown as SupabaseClient,
}))
vi.mock('@/lib/orders/pipeline', () => ({
  ordersAdminClient: () => ({
    from: (table: string) => {
      db.reads.push(table)
      if (table.startsWith('email_offer')) return db.offers.from(table)
      const result = () => (table === 'promotions' ? db.promo : table === 'treatment_settings' ? db.couples : db.settings)
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => result()
      // The ticked list is awaited as a list, without maybeSingle.
      if (table === 'treatment_settings') {
        chain.then = (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, fail)
      }
      return chain
    },
  }),
}))

// The server's own online catalogue (main treatments), as getServices answers it.
const mb = vi.hoisted(() => ({ getServices: vi.fn(), getAddons: vi.fn(), getClientVisits: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({
  getServices: (...a: unknown[]) => mb.getServices(...a),
  getAddons: (...a: unknown[]) => mb.getAddons(...a),
  getClientVisits: (...a: unknown[]) => mb.getClientVisits(...a),
  getStaffForSessionType: async () => [],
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

/** getServices rows: 5 and 7 last 60 min, 8 lasts 90, 9 and 10 last 75; 11 is ticked but not sold at this spa. */
const CATALOGUE = [
  { Id: 5, Name: 'Mimosa Relax - 60 min', Duration: 60, Price: 80, ProgramId: 3 },
  { Id: 7, Name: 'Piedras Calientes - 60 min', Duration: 60, Price: 90, ProgramId: 3 },
  { Id: 8, Name: 'Mimosa Relax - 90 min', Duration: 90, Price: 110, ProgramId: 3 },
  { Id: 9, Name: 'Ritual - 75 min', Duration: 75, Price: 100, ProgramId: 3 },
  { Id: 10, Name: 'Ritual Facial - 75 min', Duration: 75, Price: 100, ProgramId: 6 },
]
/** getAddons rows: 20 and 21 last 15 min, 22 lasts 10. */
const ADDONS = [
  { Id: 20, Name: 'Piedras - 15 min', Duration: 15, Price: 15, ProgramId: 8 },
  { Id: 21, Name: 'Aroma - 15 min', Duration: 15, Price: 15, ProgramId: 8 },
  { Id: 22, Name: 'Cuello - 10 min', Duration: 10, Price: 10, ProgramId: 8 },
]
const TICKED = [5, 7, 8, 9, 10, 11]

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
  db.couples = { data: TICKED.map((id) => ({ mindbody_service_id: id })), error: null }
  mb.getServices.mockReset().mockResolvedValue(CATALOGUE)
  mb.getAddons.mockReset().mockResolvedValue(ADDONS)
  mb.getClientVisits.mockReset().mockResolvedValue({ visits: [], pagination: { TotalResults: 0 } })
  db.offers = fakeSupabase({ email_offers: [], email_offer_uses: [] })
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

  // A promotion offered on some days only (a link-only offer, Monday to Thursday)
  // is never taken on the caller's word for another day.
  describe('a promotion\'s allowed days', () => {
    const THURSDAY = '2026-12-17T10:00:00'
    const LATER_FRIDAY = '2026-12-18T10:00:00'

    it('refuses a Monday-to-Thursday promotion on a Friday like an invalid one, and books nothing', async () => {
      db.promo = { data: { ...PROMO, weekdays: [1, 2, 3, 4] }, error: null }
      const res = await call(body({ startDateTime: LATER_FRIDAY, services: TWO, promotion: { id: PROMO_ID } }))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'promotion_invalid' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('books it on a Thursday', async () => {
      db.promo = { data: { ...PROMO, weekdays: [1, 2, 3, 4] }, error: null }
      const res = await call(body({ startDateTime: THURSDAY, services: TWO, promotion: { id: PROMO_ID } }))
      expect(res.status).toBe(200)
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).promotionName).toBe('Dos x uno')
    })

    it('books a promotion read before the column existed on any day', async () => {
      db.promo = { data: PROMO, error: null }
      const res = await call(body({ startDateTime: LATER_FRIDAY, services: TWO, promotion: { id: PROMO_ID } }))
      expect(res.status).toBe(200)
      expect(fetchMock).toHaveBeenCalled()
    })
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

// Two people side by side, always paid at the spa (spec 2026-12-09 couples
// §8.3). Everything is checked on the server's own data before the booking
// route is asked anything: the caller's names, lengths and therapist are not
// taken.
describe('POST /api/checkout/reserve for two', () => {
  /** A couples body as checkout sends it, with a therapist left in it on purpose (it must be dropped). */
  function couplesBody(over: Record<string, unknown> = {}, couples: Record<string, unknown> = {}) {
    return body({
      services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }],
      couples: { companionName: 'María', companionService: { sessionTypeId: 7, name: 'Piedras' }, ...couples },
      ...over,
    })
  }

  // Every log sink the route (and what it calls) writes to.
  const SINKS = ['log', 'info', 'warn', 'error', 'debug'] as const
  let logged: string[]
  beforeEach(() => {
    logged = []
    for (const sink of SINKS) {
      vi.spyOn(console, sink).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
      })
    }
  })
  afterEach(() => {
    // The companion's name is never logged, whatever the test did.
    expect(logged.join('\n')).not.toContain('María')
    vi.restoreAllMocks()
  })

  it('books it: the booking route gets the body for two, names from the catalogue (the lengths sent are only compared), no therapist, the name cleaned', async () => {
    const res = await call(
      couplesBody(
        {
          giftCode: 'ABC',
          services: [{ sessionTypeId: 5, name: 'Otro nombre', duration: 60 }],
          staffId: 9,
          staffRequested: true,
        },
        { companionName: '  María   José ', companionService: { sessionTypeId: 7, name: 'Otro', duration: 60 } },
      ),
    )

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('https://site.example/api/mindbody/book')
    expect(init.headers.Authorization).toBe('Bearer sekret')
    expect(JSON.parse(init.body)).toEqual({
      clientId: 100012345,
      locationId: 1,
      locationName: 'Costa del Este',
      startDateTime: WEEKDAY,
      giftCode: 'ABC',
      services: [{ sessionTypeId: 5, name: 'Mimosa Relax - 60 min', duration: 60 }],
      staffRequested: false,
      totalDuration: 60,
      couples: {
        companionName: 'María José',
        companionService: { sessionTypeId: 7, name: 'Piedras Calientes - 60 min', duration: 60 },
      },
    })
    expect(mb.getServices).toHaveBeenCalledWith(1)
  })

  describe('with add-ons', () => {
    const mineAddon = (id: number, duration?: number) => ({ sessionTypeId: id, name: 'x', ...(duration ? { duration } : {}) })
    function withAddons(mine: Record<string, unknown>, theirs: Record<string, unknown>, over: Record<string, unknown> = {}) {
      return couplesBody(
        { services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }, mine], ...over },
        { companionAddon: theirs },
      )
    }

    it('books them: lengths and names from the catalogue, total 75', async () => {
      const res = await call(withAddons(mineAddon(20, 15), mineAddon(21, 15)))
      expect(res.status).toBe(200)
      expect(mb.getAddons).toHaveBeenCalledWith(1)
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
        clientId: 100012345,
        locationId: 1,
        locationName: 'Costa del Este',
        startDateTime: WEEKDAY,
        services: [
          { sessionTypeId: 5, name: 'Mimosa Relax - 60 min', duration: 60 },
          { sessionTypeId: 20, name: 'Piedras - 15 min', duration: 15 },
        ],
        staffRequested: false,
        totalDuration: 75,
        couples: {
          companionName: 'María',
          companionService: { sessionTypeId: 7, name: 'Piedras Calientes - 60 min', duration: 60 },
          companionAddon: { sessionTypeId: 21, name: 'Aroma - 15 min', duration: 15 },
        },
      })
    })

    it('does not compare a length that was not sent', async () => {
      expect((await call(withAddons(mineAddon(20), mineAddon(21)))).status).toBe(200)
    })

    it('asks no add-on catalogue when there are no add-ons', async () => {
      expect((await call(couplesBody())).status).toBe(200)
      expect(mb.getAddons).not.toHaveBeenCalled()
    })

    it.each([
      ['three services', couplesBody({ services: [{ sessionTypeId: 5 }, mineAddon(20, 15), mineAddon(21, 15)] }, { companionAddon: mineAddon(21, 15) })],
      ['a booker add-on without the companion’s', couplesBody({ services: [{ sessionTypeId: 5 }, mineAddon(20, 15)] })],
      ['a companion add-on without the booker’s', couplesBody({}, { companionAddon: mineAddon(21, 15) })],
      ['a companion add-on that is not an object', couplesBody({ services: [{ sessionTypeId: 5 }, mineAddon(20, 15)] }, { companionAddon: 21 })],
      ['a booker add-on not in the catalogue', withAddons(mineAddon(99, 15), mineAddon(21, 15))],
      ['a companion add-on not in the catalogue', withAddons(mineAddon(20, 15), mineAddon(99, 15))],
      ['add-ons of 15 and 10 minutes', withAddons(mineAddon(20, 15), mineAddon(22, 10))],
      ['a shown add-on length of 15 against 20', withAddons(mineAddon(22, 15), mineAddon(22, 10))],
      ['a shown companion add-on length that moved', withAddons(mineAddon(20, 15), mineAddon(21, 20))],
      ['an add-on that is a treatment id', withAddons(mineAddon(7, 60), mineAddon(21, 15))],
      ['a companion add-on that is a treatment id', withAddons(mineAddon(20, 15), mineAddon(7, 60))],
    ])('refuses %s with 400 couples_invalid, booking nothing', async (_what, b) => {
      const res = await call(b)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'couples_invalid' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('still refuses a treatment of 75 minutes, while a total of 75 passes', async () => {
      const res = await call(couplesBody({ services: [{ sessionTypeId: 9 }] }, { companionService: { sessionTypeId: 10, name: 'x' } }))
      expect(res.status).toBe(400)
      expect((await call(withAddons(mineAddon(20, 15), mineAddon(21, 15)))).status).toBe(200)
    })

    it('answers 500 and books nothing when the add-on catalogue cannot be read', async () => {
      mb.getAddons.mockRejectedValue(new Error('Mindbody API error: 503'))
      const res = await call(withAddons(mineAddon(20, 15), mineAddon(21, 15)))
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'No pudimos verificar los tratamientos. Intenta de nuevo.' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('answers 500 when the add-on catalogue is not a list', async () => {
      mb.getAddons.mockResolvedValue(null)
      expect((await call(withAddons(mineAddon(20, 15), mineAddon(21, 15)))).status).toBe(500)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  it('asks the catalogue of the spa booked', async () => {
    expect((await call(couplesBody({ locationId: 2, locationName: 'San Francisco' }))).status).toBe(200)
    expect(mb.getServices).toHaveBeenCalledWith(2)
  })

  it('books the same treatment for both, and two of 90 minutes', async () => {
    expect((await call(couplesBody({}, { companionService: { sessionTypeId: 5, name: 'x' } }))).status).toBe(200)
    const same = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(same.couples.companionService).toEqual({ sessionTypeId: 5, name: 'Mimosa Relax - 60 min', duration: 60 })

    const res = await call(couplesBody({ services: [{ sessionTypeId: 8 }] }, { companionService: { sessionTypeId: 8, name: 'x' } }))
    expect(res.status).toBe(200)
    const ninety = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(ninety.totalDuration).toBe(90)
    expect(ninety.services).toEqual([{ sessionTypeId: 8, name: 'Mimosa Relax - 90 min', duration: 90 }])
  })

  it('books a Friday with peak prepay required and online payment on (couples pay at the spa)', async () => {
    const res = await call(couplesBody({ startDateTime: FRIDAY }))
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['no companion treatment', couplesBody({}, { companionService: undefined })],
    ['a companion treatment id that is not a number', couplesBody({}, { companionService: { sessionTypeId: '7', name: 'x' } })],
    ['a companion treatment that is not an object', couplesBody({}, { companionService: 7 })],
    ['a couples part that is not an object', body({ couples: 'yes' })],
    ['a couples part that is null', body({ couples: null })],
    ['two services', couplesBody({ services: TWO })],
    ['a promotion', couplesBody({ services: TWO.slice(0, 1), promotion: { id: PROMO_ID } })],
  ])('refuses %s with 400 couples_invalid, booking nothing', async (_what, b) => {
    const res = await call(b)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(db.reads).not.toContain('promotions')
  })

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['with a digit', 'Ana3'],
    ['61 letters', 'a'.repeat(61)],
    ['missing', undefined],
    ['not text', 42],
  ])('refuses a companion name that is %s with 400 companion_name, before reading anything for two', async (_what, companionName) => {
    const res = await call(couplesBody({}, { companionName }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'companion_name' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(db.reads).not.toContain('treatment_settings')
    expect(mb.getServices).not.toHaveBeenCalled()
  })

  it('checks the shape before the name', async () => {
    const res = await call(couplesBody({ services: TWO }, { companionName: '' }))
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
  })

  it.each([
    ['42703', 'column treatment_settings.couples_enabled does not exist'],
    ['PGRST204', "Could not find the 'couples_enabled' column of 'treatment_settings' in the schema cache"],
  ])('refuses every booking for two while the column is missing (%s), without asking the catalogue', async (code, message) => {
    db.couples = { data: null, error: { code, message } }
    const res = await call(couplesBody())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
    expect(mb.getServices).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['the companion\'s treatment was unticked since', [5, 8]],
    ['the booker\'s treatment was unticked since', [7, 8]],
    ['nothing is ticked', []],
  ])('refuses with 400 couples_invalid when %s, without asking the catalogue', async (_what, ticked) => {
    db.couples = { data: ticked.map((id) => ({ mindbody_service_id: id })), error: null }
    const res = await call(couplesBody())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
    expect(mb.getServices).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['60 and 90 minutes', 5, 8],
    ['75 minutes both', 9, 10],
    ['a ticked treatment not sold at this spa', 5, 11],
    ['a booker\'s treatment not in the catalogue', 11, 7],
  ])('refuses %s with 400 couples_invalid, by the catalogue\'s own lengths', async (_what, mine, companion) => {
    const res = await call(
      couplesBody(
        { services: [{ sessionTypeId: mine, name: 'x', duration: 60 }] },
        { companionService: { sessionTypeId: companion, name: 'y', duration: 60 } },
      ),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['the booker\'s length moved from 60 to 90', [{ sessionTypeId: 8, name: 'x', duration: 60 }], { sessionTypeId: 8, name: 'y', duration: 90 }],
    ['the companion\'s length moved from 60 to 90', [{ sessionTypeId: 8, name: 'x', duration: 90 }], { sessionTypeId: 8, name: 'y', duration: 60 }],
    ['the booker\'s length moved from 90 to 60', [{ sessionTypeId: 5, name: 'x', duration: 90 }], { sessionTypeId: 5, name: 'y', duration: 60 }],
  ])('refuses with 400 couples_invalid when %s since the bag showed it, asking nothing of Mindbody', async (_what, services, companionService) => {
    const res = await call(couplesBody({ services }, { companionService }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'couples_invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 500 and books nothing when the ticked treatments cannot be read', async () => {
    db.couples = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
    const res = await call(couplesBody())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No pudimos verificar los tratamientos. Intenta de nuevo.' })
    expect(mb.getServices).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers 500 and books nothing when the catalogue cannot be read', async () => {
    mb.getServices.mockRejectedValue(new Error('Mindbody API error: 503'))
    const res = await call(couplesBody())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No pudimos verificar los tratamientos. Intenta de nuevo.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks a signed-out visitor to sign in before checking anything for two', async () => {
    session.sessionClientId.mockResolvedValue(null)
    const res = await call(couplesBody())
    expect(res.status).toBe(401)
    expect((await res.json()).signIn).toBe(true)
    expect(db.reads).toEqual([])
    expect(mb.getServices).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('passes the booking route\'s answer through unchanged', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true }), { status: 409 }))
    const res = await call(couplesBody())
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true })
  })

  it('never writes the companion\'s name in the log, on any path that logs', async () => {
    db.couples = { data: null, error: { code: '57014', message: 'timeout' } }
    expect((await call(couplesBody())).status).toBe(500)
    db.couples = { data: TICKED.map((id) => ({ mindbody_service_id: id })), error: null }

    mb.getServices.mockRejectedValueOnce(new Error('Mindbody API error: 503'))
    expect((await call(couplesBody())).status).toBe(500)

    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'))
    expect((await call(couplesBody())).status).toBe(502)

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'x' }), { status: 401 }))
    expect((await call(couplesBody())).status).toBe(502)

    expect((await call(couplesBody({}, { companionName: 'María3' }))).status).toBe(400)
    expect((await call(couplesBody())).status).toBe(200)

    const text = logged.join('\n')
    // The sinks did capture the route's lines, so their silence about the name means something.
    expect(text).toContain('timeout')
    expect(text).toContain('503')
    expect(text).toContain('ECONNRESET')
    expect(text).toContain('401')
    expect(text).not.toContain('María')
    expect(text).not.toContain('100012345')
  })
})

describe('POST /api/checkout/reserve for one person, beside the couples rules', () => {
  it('reads no couples setting and asks no catalogue', async () => {
    const res = await call(body())
    expect(res.status).toBe(200)
    expect(db.reads).not.toContain('treatment_settings')
    expect(mb.getServices).not.toHaveBeenCalled()
  })
})

// An offer code from an email (/reservar?oferta=CODE). Online payment is off,
// so the desk honours the offer from the appointment note: the reserve route
// checks the code for the signed-in client and the appointment's day, books
// with the note when it holds and without it when it does not, and never
// fails a booking over it (Review Focus 5: a Mon–Thu offer on a Friday).
describe('POST /api/checkout/reserve with an email offer code', () => {
  const OFFER: FakeRow = {
    code: 'M7K2QX',
    kind: 'campaign',
    flow: null,
    offer_name: '90 al precio de 60',
    weekdays: [1, 2, 3, 4],
    valid_until: '2099-12-31',
    first_visit_only: false,
    promotion_id: null,
    client_id: null,
    active: true,
  }
  const BOOKED = { success: true, confirmationNumber: 'MIM-ABC', appointments: [{ Id: 7001, StaffId: 55 }] }
  /** The uses kept (the fake writes into these rows). */
  const uses = () => offerRows.email_offer_uses
  let offerRows: Record<string, FakeRow[]>
  let logged: () => string
  const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body)

  beforeEach(() => {
    // Online payment off: every appointment, a Friday too, is paid at the spa.
    db.settings = { data: { checkout_enabled: false, services_enabled: true, allow_pay_at_spa: true, peak_prepay_required: true, peak_days: [5, 6, 0] }, error: null }
    offerRows = { email_offers: [{ ...OFFER }], email_offer_uses: [] }
    db.offers = fakeSupabase(offerRows)
    fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(BOOKED), { status: 200 }))
    const lines: string[] = []
    for (const sink of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, sink).mockImplementation((...args: unknown[]) => {
        lines.push(args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' '))
      })
    }
    logged = () => lines.join('\n')
  })
  afterEach(() => vi.restoreAllMocks())

  it('a Mon–Thu code on a Friday: booked without the offer, no use kept, the refusal in the answer', async () => {
    const res = await call(body({ startDateTime: FRIDAY, offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect(uses()).toEqual([])
    expect(await res.json()).toEqual({ ...BOOKED, emailOffer: { applied: false, reason: 'weekday' } })
  })

  it('the same code on a Thursday: booked with the offer, one use kept with the appointment id', async () => {
    const res = await call(body({ startDateTime: WEEKDAY, offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(sent().emailOffer).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
    expect(uses()).toEqual([expect.objectContaining({ code: 'M7K2QX', client_id: '100012345', appointment_id: 7001 })])
    expect(uses()).toHaveLength(1)
    expect(await res.json()).toEqual({ ...BOOKED, emailOffer: { applied: true } })
  })

  it('an offer name of 85 characters: noted cut to 80 with …, the use kept, applied', async () => {
    offerRows.email_offers[0].offer_name = 'x'.repeat(85)

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(sent().emailOffer).toEqual({ name: `${'x'.repeat(79)}…`, code: 'M7K2QX' })
    expect(uses()).toEqual([expect.objectContaining({ code: 'M7K2QX', client_id: '100012345', appointment_id: 7001 })])
    expect((await res.json()).emailOffer).toEqual({ applied: true })
  })

  it("an offer name with | goes with / (the note's separator)", async () => {
    offerRows.email_offers[0].offer_name = 'Masaje | Facial'
    await call(body({ offerCode: 'M7K2QX' }))
    expect(sent().emailOffer).toEqual({ name: 'Masaje / Facial', code: 'M7K2QX' })
  })

  it('an offer with no name to note: booked without it, unavailable, no use kept', async () => {
    offerRows.email_offers[0].offer_name = '   '

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect(uses()).toEqual([])
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'unavailable' })
    expect(logged()).toContain('100012345')
    expect(logged()).toContain('M7K2QX')
  })

  it('reads the code in any case, as the link does', async () => {
    await call(body({ offerCode: ' m7k2qx ' }))
    expect(sent().emailOffer).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
  })

  it.each([
    ['too short', 'abc'],
    ['with other characters', '<x>y'],
    ['not text', 42],
    ['an object', { code: 'M7K2QX' }],
  ])('ignores a code that is %s: booked as without one, no offer read, no answer field', async (_what, offerCode) => {
    const res = await call(body({ offerCode }))

    expect(res.status).toBe(200)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect(db.reads.filter((t) => t.startsWith('email_offer'))).toEqual([])
    expect(await res.json()).toEqual(BOOKED)
  })

  it('a code not known: booked without it, not_found', async () => {
    const res = await call(body({ offerCode: 'ZZZZZZ' }))
    expect(res.status).toBe(200)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'not_found' })
  })

  it('a code this client already used: booked without it, used, and no second use', async () => {
    offerRows.email_offer_uses.push({ code: 'M7K2QX', client_id: '100012345', appointment_id: 6000 })
    const res = await call(body({ offerCode: 'M7K2QX' }))
    expect(res.status).toBe(200)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'used' })
    expect(uses()).toEqual([{ code: 'M7K2QX', client_id: '100012345', appointment_id: 6000 }])
  })

  it('a first-visit offer asks Mindbody for the visits before the appointment day', async () => {
    offerRows.email_offers[0].first_visit_only = true
    mb.getClientVisits.mockResolvedValue({ visits: [{ AppointmentStatus: 'Completed', SignedIn: true }], pagination: { TotalResults: 1 } })

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(mb.getClientVisits.mock.calls[0][0]).toMatchObject({ clientId: '100012345', endDate: '2026-12-09' })
    expect(sent()).not.toHaveProperty('emailOffer')
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'not_first_visit' })
  })

  it('when the offer cannot be checked: booked without it, unavailable, logged by client id and code', async () => {
    db.offers = fakeSupabase(offerRows, { readFails: () => true })

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'unavailable' })
    expect(logged()).toContain('100012345')
    expect(logged()).toContain('M7K2QX')
  })

  it('when Mindbody cannot say whether it is a first visit: booked without it, unavailable', async () => {
    offerRows.email_offers[0].first_visit_only = true
    mb.getClientVisits.mockRejectedValue(new Error('Mindbody API error: 503'))

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(sent()).not.toHaveProperty('emailOffer')
    expect((await res.json()).emailOffer).toEqual({ applied: false, reason: 'unavailable' })
  })

  it('when the use cannot be kept: still 200 with the booking, the offer applied, the failure logged', async () => {
    db.offers = fakeSupabase(offerRows, { writeFails: () => true })

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(200)
    expect(sent().emailOffer).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
    expect(await res.json()).toEqual({ ...BOOKED, emailOffer: { applied: true } })
    expect(uses()).toEqual([])
    expect(logged()).toContain('100012345')
    expect(logged()).toContain('M7K2QX')
  })

  it('a booking that failed keeps no use', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: 'x', timeUnavailable: true }), { status: 409 }))

    const res = await call(body({ offerCode: 'M7K2QX' }))

    expect(res.status).toBe(409)
    expect(uses()).toEqual([])
    expect(await res.json()).toMatchObject({ error: 'x', timeUnavailable: true })
  })

  it('a booking answer without an appointment id still keeps the use, without the id', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true }), { status: 200 }))
    await call(body({ offerCode: 'M7K2QX' }))
    expect(uses()).toEqual([expect.objectContaining({ code: 'M7K2QX', client_id: '100012345', appointment_id: null })])
  })

  it('for two: the booking route gets the offer once (it goes on the booker’s note), the use keeps the booker’s appointment', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({
      ...BOOKED,
      appointments: [{ Id: 7001, StaffId: 55 }, { Id: 7002, StaffId: 66 }],
    }), { status: 200 }))

    const res = await call(body({
      services: [{ sessionTypeId: 5, name: 'Masaje', duration: 60 }],
      couples: { companionName: 'María', companionService: { sessionTypeId: 7, name: 'Piedras' } },
      offerCode: 'M7K2QX',
    }))

    expect(res.status).toBe(200)
    const forTwo = sent()
    expect(forTwo.emailOffer).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
    expect(forTwo.couples).not.toHaveProperty('emailOffer')
    expect(uses()).toEqual([expect.objectContaining({ appointment_id: 7001 })])
    expect(logged()).not.toContain('María')
  })

  it('never logs the client’s email or phone (the route is never sent them)', async () => {
    db.offers = fakeSupabase(offerRows, { readFails: () => true })
    await call(body({ offerCode: 'M7K2QX' }))
    expect(logged()).not.toMatch(/@|\+507/)
  })
})

// A link-only promotion (hidden, the Arrocha link) is booked at its price only
// with its own email's code, checked for this client and day: anything else
// books nothing and answers why (C1, final review).
describe('POST /api/checkout/reserve with a link-only promotion', () => {
  const THURSDAY = '2026-12-17T10:00:00'
  const OTHER_PROMO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  const LINK_ONLY = { ...PROMO, hidden: true, weekdays: [1, 2, 3, 4] }
  const CAMPAIGN: FakeRow = {
    code: 'ARROCHA',
    kind: 'campaign',
    flow: null,
    offer_name: 'Primera visita Arrocha',
    weekdays: [1, 2, 3, 4],
    valid_until: '2099-12-31',
    first_visit_only: true,
    promotion_id: PROMO_ID,
    client_id: null,
    active: true,
  }
  const BOOKED = { success: true, confirmationNumber: 'MIM-ARR', appointments: [{ Id: 8001, StaffId: 55 }] }
  let offerRows: Record<string, FakeRow[]>
  const linkOnly = (over: Record<string, unknown> = {}) =>
    call(body({ startDateTime: THURSDAY, services: TWO, promotion: { id: PROMO_ID }, ...over }))

  beforeEach(() => {
    // Online payment off: every appointment is paid at the spa.
    db.settings = { data: { checkout_enabled: false, services_enabled: true, allow_pay_at_spa: true, peak_prepay_required: true, peak_days: [5, 6, 0] }, error: null }
    db.promo = { data: LINK_ONLY, error: null }
    offerRows = { email_offers: [{ ...CAMPAIGN }], email_offer_uses: [] }
    db.offers = fakeSupabase(offerRows)
    fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(BOOKED), { status: 200 }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  const expectRefused = async (res: Response, offerRefusal: string, error: string) => {
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ offerRefusal, error })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(offerRows.email_offer_uses).toEqual([])
  }

  it('without a code: 409 needs_link, nothing booked', async () => {
    await expectRefused(
      await linkOnly(),
      'needs_link',
      'Esta promoción solo se reserva desde el enlace de su correo, con su código.',
    )
    expect(db.reads.filter((t) => t.startsWith('email_offer'))).toEqual([])
  })

  it('with a malformed code (read as none): 409 needs_link, nothing booked', async () => {
    await expectRefused(await linkOnly({ offerCode: '<x>' }), 'needs_link', 'Esta promoción solo se reserva desde el enlace de su correo, con su código.')
  })

  it('a client with an earlier visit: 409 not_first_visit with its text, nothing booked', async () => {
    mb.getClientVisits.mockResolvedValue({ visits: [{ AppointmentStatus: 'Completed', SignedIn: true }], pagination: { TotalResults: 1 } })
    await expectRefused(await linkOnly({ offerCode: 'ARROCHA' }), 'not_first_visit', 'Esta oferta es para tu primera visita a Mimosa.')
  })

  it('a code this client already used: 409 used, nothing booked, no second use', async () => {
    offerRows.email_offer_uses.push({ code: 'ARROCHA', client_id: '100012345', appointment_id: 7000 })
    const res = await linkOnly({ offerCode: 'ARROCHA' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ offerRefusal: 'used', error: 'Ya usaste esta oferta.' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(offerRows.email_offer_uses).toEqual([{ code: 'ARROCHA', client_id: '100012345', appointment_id: 7000 }])
  })

  it('a code not known: 409 not_found, nothing booked', async () => {
    await expectRefused(await linkOnly({ offerCode: 'ZZZZZZ' }), 'not_found', 'Este código de oferta no es válido.')
  })

  it('a good code tied to another promotion: 409 needs_link, nothing booked', async () => {
    offerRows.email_offers[0].promotion_id = OTHER_PROMO_ID
    await expectRefused(await linkOnly({ offerCode: 'ARROCHA' }), 'needs_link', 'Esta promoción solo se reserva desde el enlace de su correo, con su código.')
  })

  it('a good code tied to no promotion (a personal gift code): 409 needs_link, nothing booked', async () => {
    offerRows.email_offers[0].promotion_id = null
    await expectRefused(await linkOnly({ offerCode: 'ARROCHA' }), 'needs_link', 'Esta promoción solo se reserva desde el enlace de su correo, con su código.')
  })

  it('a code that cannot be checked: 409 unavailable, nothing booked', async () => {
    db.offers = fakeSupabase(offerRows, { readFails: () => true })
    await expectRefused(await linkOnly({ offerCode: 'ARROCHA' }), 'unavailable', 'No pudimos verificar tu oferta. Intenta de nuevo.')
  })

  it('a code that names no offer to note: 409 unavailable, nothing booked', async () => {
    offerRows.email_offers[0].offer_name = '  '
    await expectRefused(await linkOnly({ offerCode: 'ARROCHA' }), 'unavailable', 'No pudimos verificar tu oferta. Intenta de nuevo.')
  })

  it('its own code, checked ok for this client: booked at the promotion with the offer noted, the use kept', async () => {
    const res = await linkOnly({ offerCode: 'arrocha' })

    expect(res.status).toBe(200)
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sentBody.promotionName).toBe('Dos x uno')
    expect(sentBody.emailOffer).toEqual({ name: 'Primera visita Arrocha', code: 'ARROCHA' })
    expect(offerRows.email_offer_uses).toEqual([expect.objectContaining({ code: 'ARROCHA', client_id: '100012345', appointment_id: 8001 })])
    expect(await res.json()).toEqual({ ...BOOKED, emailOffer: { applied: true } })
  })

  it('a promotion that is not link-only still books without a code, as before', async () => {
    db.promo = { data: { ...PROMO, hidden: false }, error: null }
    const res = await linkOnly()
    expect(res.status).toBe(200)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).promotionName).toBe('Dos x uno')
  })

  it('a promotion read before the column existed books without a code, as before', async () => {
    db.promo = { data: PROMO, error: null }
    const res = await linkOnly()
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
