process.env.TZ = 'UTC'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ homeRedesign: true, bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))

const m = vi.hoisted(() => ({
  getStaff: vi.fn(),
  getScheduleItems: vi.fn(),
  getOnlineServices: vi.fn(),
  getQualifiedStaff: vi.fn(),
  treatments: vi.fn(),
  promotions: vi.fn(),
  cache: new Map<string, unknown>(),
  cacheOptions: null as null | { revalidate?: number; tags?: string[] },
}))
vi.mock('@/lib/booking/mindbody', () => ({
  getStaff: (...a: unknown[]) => m.getStaff(...a),
  getScheduleItems: (...a: unknown[]) => m.getScheduleItems(...a),
  getOnlineBookableServicesForPromotions: (...a: unknown[]) => m.getOnlineServices(...a),
}))
vi.mock('@/lib/booking/qualifiedStaff', () => ({
  BOOKABLE_LOCATION_IDS: [1, 2],
  getQualifiedStaff: (...a: unknown[]) => m.getQualifiedStaff(...a),
}))
vi.mock('@/lib/home/strip', () => ({
  HOME_STRIP_TAG: 'home-strip',
  stripTreatmentsOrThrow: () => m.treatments(),
  stripPromotionsOrThrow: () => m.promotions(),
}))
vi.mock('@/lib/treatments', () => ({ TREATMENTS_TAG: 'treatments' }))
// Keyed on the arguments like Next's data cache; a throw is never kept.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...a: unknown[]) => Promise<unknown>, _keys: string[], options: typeof m.cacheOptions) => {
    m.cacheOptions = options
    return async (...args: unknown[]) => {
      const key = JSON.stringify(args)
      if (m.cache.has(key)) return m.cache.get(key)
      const value = await fn(...args)
      m.cache.set(key, value)
      return value
    }
  },
}))
vi.mock('@/lib/booking/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  getClientIdentifier: () => 'c',
  RATE_LIMIT_STANDARD: {},
}))
import { GET } from './route'

const req = (q = 'locationId=1') => new Request(`http://x/api/home/next-times?${q}`)
const monday = '2026-12-14'
const NOW = new Date('2026-12-10T19:00:00Z') // 14:00 Panama, in the bucket that starts 18:55 UTC

// One staff free 09:00-10:00 and 11:00-12:30 Panama on 11 Dec: the first slot
// tells the length looked up (up to 60 min 09:00, 61-90 min 11:00, more none).
const twoWindows = {
  Id: 7,
  FirstName: 'S',
  LastName: '7',
  Availabilities: [
    { Id: 1, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T10:00:00' },
    { Id: 2, StartDateTime: '2026-12-11T11:00:00', EndDateTime: '2026-12-11T12:30:00' },
  ],
  Appointments: [],
  Unavailabilities: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  m.cache.clear()
  flags.homeRedesign = true
  flags.bookingPanel = true
  delete process.env.ROOMS_AWARE_AVAILABILITY
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.getStaff.mockResolvedValue([{ Id: 7, AppointmentTrn: true }])
  m.getScheduleItems.mockResolvedValue([])
  m.getOnlineServices.mockResolvedValue([
    { Id: 10, ProductId: 1010, Duration: 60, ProgramId: 2, HasSessionTypeMatch: true },
    // An add-on, and a service with no session type: not in the spa's treatment list.
    { Id: 11, ProductId: 1111, Duration: 30, ProgramId: 8, HasSessionTypeMatch: true },
    { Id: 2020, ProductId: 2020, Duration: 45, ProgramId: 2, HasSessionTypeMatch: false },
  ])
  m.getQualifiedStaff.mockResolvedValue([{ id: 7 }])
  m.treatments.mockResolvedValue([{ id: 10, durationMinutes: 60 }])
  m.promotions.mockResolvedValue([
    { id: 'p1', serviceIds: [10], durationMinutes: 60, validUntil: monday, bookableOnline: true },
    { id: 'p2', serviceIds: [10, 10], durationMinutes: 120, validUntil: monday, bookableOnline: false },
  ])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('GET /api/home/next-times', () => {
  it.each(['homeRedesign', 'bookingPanel'] as const)('404 with %s off, no Mindbody read', async (flag) => {
    flags[flag] = false
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(m.getStaff).not.toHaveBeenCalled()
    expect(m.treatments).not.toHaveBeenCalled()
  })

  it.each(['locationId=3', '', 'locationId=1.5', 'locationId=abc'])('400 for %s', async (q) => {
    const res = await GET(req(q))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Datos no válidos' })
    expect(m.getStaff).not.toHaveBeenCalled()
  })

  it('200 with the answer shape for spa 1; WhatsApp-only promotion not looked up', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.locationId).toBe(1)
    // The spa's treatment list exactly as getServices filters it: no add-on, a session type.
    expect(body.offered).toEqual([10])
    expect(Object.keys(body.treatments)).toEqual(['10'])
    expect(Object.keys(body.promotions)).toEqual(['p1'])
    expect(m.getOnlineServices).toHaveBeenCalledTimes(1)
    expect(m.getOnlineServices).toHaveBeenCalledWith(1)
    expect(m.getQualifiedStaff).toHaveBeenCalledTimes(1)
    expect(m.getQualifiedStaff).toHaveBeenCalledWith(1, [10])
  })

  it('a promotion’s length counts an add-on named by its product id, as the panel’s promotion read does', async () => {
    m.getScheduleItems.mockResolvedValue([twoWindows])
    m.treatments.mockResolvedValue([])
    m.promotions.mockResolvedValue([
      { id: 'p1', serviceIds: [10, 1111], durationMinutes: 120, validUntil: monday, bookableOnline: true },
    ])
    const body = await (await GET(req())).json()
    // 60 + 30 = 90 min: 11:00 (the admin's 120 would find nothing).
    expect(body.promotions.p1).toEqual({ date: '2026-12-11', time: '11:00' })
  })

  it('keeps one answer per spa and 5-minute bucket; the next bucket asks Mindbody again', async () => {
    await GET(req())
    await GET(req())
    expect(m.getStaff).toHaveBeenCalledTimes(1)
    expect([...m.cache.keys()]).toEqual([JSON.stringify([1, Math.floor(NOW.getTime() / 300_000)])])

    vi.setSystemTime(new Date('2026-12-10T19:00:00Z').getTime() + 5 * 60 * 1000)
    await GET(req())
    expect(m.getStaff).toHaveBeenCalledTimes(2)
  })

  it('the entry lasts 5 minutes and is dropped by a times, strip or treatments change', () => {
    expect(m.cacheOptions?.revalidate).toBe(300)
    expect(m.cacheOptions?.tags).toEqual(expect.arrayContaining(['home-next-times', 'home-strip', 'treatments']))
  })

  it('503 when the schedule read fails, and the next request reads Mindbody again', async () => {
    m.getScheduleItems.mockRejectedValueOnce(new Error('boom'))
    const first = await GET(req())
    expect(first.status).toBe(503)
    expect(await first.json()).toEqual({ error: 'No disponible' })
    expect(console.error).toHaveBeenCalledWith('home next-times failed:', 1, 'boom')
    const second = await GET(req())
    expect(second.status).toBe(200)
    expect(m.getScheduleItems).toHaveBeenCalledTimes(2)
  })

  it.each(['treatments', 'promotions'] as const)('503 when the %s read fails: nothing kept, the next request reads again', async (list) => {
    m[list].mockRejectedValueOnce(new Error('db down'))
    const first = await GET(req())
    expect(first.status).toBe(503)
    expect(console.error).toHaveBeenCalledWith('home next-times failed:', 1, 'db down')
    const second = await GET(req())
    expect(second.status).toBe(200)
    expect(m[list]).toHaveBeenCalledTimes(2)
  })

  it('503 without Mindbody reads when rooms-aware availability is on', async () => {
    process.env.ROOMS_AWARE_AVAILABILITY = 'true'
    const res = await GET(req())
    expect(res.status).toBe(503)
    expect(m.getStaff).not.toHaveBeenCalled()
    expect(m.treatments).not.toHaveBeenCalled()
  })

  it('more than 8 unique ids: all staff, getQualifiedStaff not called for them', async () => {
    m.promotions.mockResolvedValue([
      { id: 'big', serviceIds: [1, 2, 3, 4, 5, 6, 7, 8, 9], durationMinutes: 60, validUntil: monday, bookableOnline: true },
    ])
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(m.getQualifiedStaff).not.toHaveBeenCalledWith(1, expect.arrayContaining([9]))
  })
})
