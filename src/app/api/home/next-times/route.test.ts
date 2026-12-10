import { beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ homeRedesign: true, bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))

const m = vi.hoisted(() => ({
  getStaff: vi.fn(),
  getScheduleItems: vi.fn(),
  getServices: vi.fn(),
  getQualifiedStaff: vi.fn(),
  getStripTreatments: vi.fn(),
  getStripPromotions: vi.fn(),
  revalidate: [] as number[],
}))
vi.mock('@/lib/booking/mindbody', () => ({
  getStaff: (...a: unknown[]) => m.getStaff(...a),
  getScheduleItems: (...a: unknown[]) => m.getScheduleItems(...a),
  getServices: (...a: unknown[]) => m.getServices(...a),
}))
vi.mock('@/lib/booking/qualifiedStaff', () => ({
  BOOKABLE_LOCATION_IDS: [1, 2],
  getQualifiedStaff: (...a: unknown[]) => m.getQualifiedStaff(...a),
}))
vi.mock('@/lib/home/strip', () => ({
  HOME_STRIP_TAG: 'home-strip',
  getStripTreatments: () => m.getStripTreatments(),
  getStripPromotions: () => m.getStripPromotions(),
}))
// Calls through every time, like a cold cache: a thrown error must come out as a throw.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
}))
vi.mock('@/lib/booking/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  getClientIdentifier: () => 'c',
  RATE_LIMIT_STANDARD: {},
}))
import { GET } from './route'

const req = (q = 'locationId=1') => new Request(`http://x/api/home/next-times?${q}`)
const monday = '2026-12-14'

beforeEach(() => {
  vi.clearAllMocks()
  flags.homeRedesign = true
  flags.bookingPanel = true
  delete process.env.ROOMS_AWARE_AVAILABILITY
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.getStaff.mockResolvedValue([{ Id: 7, AppointmentTrn: true }])
  m.getScheduleItems.mockResolvedValue([])
  m.getServices.mockResolvedValue([
    { Id: 10, Duration: 60, ProgramId: 2 },
    { Id: 11, Duration: 30, ProgramId: 8 },
  ])
  m.getQualifiedStaff.mockResolvedValue([{ id: 7 }])
  m.getStripTreatments.mockResolvedValue([{ id: 10, durationMinutes: 60 }])
  m.getStripPromotions.mockResolvedValue([
    { id: 'p1', serviceIds: [10], durationMinutes: 60, validUntil: monday, bookableOnline: true },
    { id: 'p2', serviceIds: [10, 10], durationMinutes: 120, validUntil: monday, bookableOnline: false },
  ])
})

describe('GET /api/home/next-times', () => {
  it.each(['homeRedesign', 'bookingPanel'] as const)('404 with %s off, no Mindbody read', async (flag) => {
    flags[flag] = false
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(m.getStaff).not.toHaveBeenCalled()
    expect(m.getStripTreatments).not.toHaveBeenCalled()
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
    expect(body.offered).toEqual([10])
    expect(Object.keys(body.treatments)).toEqual(['10'])
    expect(Object.keys(body.promotions)).toEqual(['p1'])
    expect(m.getQualifiedStaff).toHaveBeenCalledWith(1, [10])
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

  it('503 without Mindbody reads when rooms-aware availability is on', async () => {
    process.env.ROOMS_AWARE_AVAILABILITY = 'true'
    const res = await GET(req())
    expect(res.status).toBe(503)
    expect(m.getStaff).not.toHaveBeenCalled()
    expect(m.getStripTreatments).not.toHaveBeenCalled()
  })

  it('more than 8 unique ids: all staff, getQualifiedStaff not called', async () => {
    m.getStripPromotions.mockResolvedValue([
      { id: 'big', serviceIds: [1, 2, 3, 4, 5, 6, 7, 8, 9], durationMinutes: 60, validUntil: monday, bookableOnline: true },
    ])
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(m.getQualifiedStaff).not.toHaveBeenCalledWith(1, expect.arrayContaining([9]))
  })
})
