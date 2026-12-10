import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessionClientId = vi.fn()
const lastVisitFor = vi.fn()
const getVisibleTreatmentById = vi.fn()
const getQualifiedStaff = vi.fn()
const createClient = vi.fn(() => ({ marker: 'db' }))
vi.mock('@/lib/portal/ownClient', () => ({ sessionClientId: () => sessionClientId() }))
vi.mock('@/lib/booking/lastTherapist', () => ({ lastVisitFor: (...a: unknown[]) => lastVisitFor(...a) }))
vi.mock('@/lib/treatments', () => ({ getVisibleTreatmentById: (...a: unknown[]) => getVisibleTreatmentById(...a) }))
vi.mock('@/lib/booking/qualifiedStaff', () => ({
  BOOKABLE_LOCATION_IDS: [1, 2],
  getQualifiedStaff: (...a: unknown[]) => getQualifiedStaff(...a),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => createClient() }))
const flags = vi.hoisted(() => ({ bookingPanel: true, homeRedesign: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
import { GET } from './route'

const req = (q = 'locationId=1') => new Request(`http://x/api/home/again?${q}`)
const treatment = {
  mindbody_service_id: 55,
  service_name: 'Facial Hidratante',
  price: 85.5,
  duration: 60,
}

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  flags.bookingPanel = true
  flags.homeRedesign = true
  for (const m of [sessionClientId, lastVisitFor, getVisibleTreatmentById, getQualifiedStaff, createClient]) m.mockReset()
  createClient.mockReturnValue({ marker: 'db' })
  sessionClientId.mockResolvedValue(111)
  lastVisitFor.mockResolvedValue({ sessionTypeId: 55, staffId: 7, staffName: 'Ana (visit)' })
  getVisibleTreatmentById.mockResolvedValue(treatment)
  getQualifiedStaff.mockResolvedValue([{ id: 7, name: 'Ana P.', imageUrl: null }])
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('GET /api/home/again flags', () => {
  it.each(['bookingPanel', 'homeRedesign'] as const)('answers 404 with %s off, reading nothing', async (flag) => {
    flags[flag] = false
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Not found' })
    expect(sessionClientId).not.toHaveBeenCalled()
    expect(lastVisitFor).not.toHaveBeenCalled()
  })
})

describe('GET /api/home/again', () => {
  it.each(['locationId=abc', 'locationId=3', 'locationId=1.5', ''])('400 for %s', async (q) => {
    const res = await GET(req(q))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Datos no válidos' })
    expect(sessionClientId).not.toHaveBeenCalled()
  })

  it('not signed in: null, no database read, never cached', async () => {
    sessionClientId.mockResolvedValue(null)
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ again: null })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(createClient).not.toHaveBeenCalled()
    expect(lastVisitFor).not.toHaveBeenCalled()
  })

  it('treatment and the qualified therapist, named as the panel names them', async () => {
    const res = await GET(req('locationId=2'))
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await res.json()).toEqual({
      again: {
        treatment: { id: 55, name: 'Facial Hidratante', durationMinutes: 60, priceCents: 8550 },
        staff: { id: 7, name: 'Ana P.' },
      },
    })
    expect(lastVisitFor.mock.calls[0][1]).toBe(111)
    expect(lastVisitFor.mock.calls[0][2]).toBe(2)
    expect(getQualifiedStaff).toHaveBeenCalledWith(2, [55])
  })

  it('therapist not qualified any more: staff null, treatment still answered', async () => {
    getQualifiedStaff.mockResolvedValue([{ id: 9, name: 'Eva', imageUrl: null }])
    const body = await (await GET(req())).json()
    expect(body.again.staff).toBeNull()
    expect(body.again.treatment.id).toBe(55)
  })

  it('therapist read throws, or the visit had no therapist: staff null', async () => {
    getQualifiedStaff.mockRejectedValue(new Error('mindbody down'))
    expect((await (await GET(req())).json()).again.staff).toBeNull()
    getQualifiedStaff.mockClear()
    lastVisitFor.mockResolvedValue({ sessionTypeId: 55, staffId: null, staffName: null })
    expect((await (await GET(req())).json()).again.staff).toBeNull()
    expect(getQualifiedStaff).not.toHaveBeenCalled()
  })

  it('a treatment with no price or duration is not offered (no invented zeros): null', async () => {
    getVisibleTreatmentById.mockResolvedValue({ ...treatment, price: null })
    expect(await (await GET(req())).json()).toEqual({ again: null })
    getVisibleTreatmentById.mockResolvedValue({ ...treatment, duration: null })
    expect(await (await GET(req())).json()).toEqual({ again: null })
  })

  it('no past visit: null', async () => {
    lastVisitFor.mockResolvedValue(null)
    expect(await (await GET(req())).json()).toEqual({ again: null })
    expect(getVisibleTreatmentById).not.toHaveBeenCalled()
  })

  it('treatment not on the menu: null', async () => {
    getVisibleTreatmentById.mockResolvedValue(null)
    const res = await GET(req())
    expect(await res.json()).toEqual({ again: null })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(getQualifiedStaff).not.toHaveBeenCalled()
  })

  it('a failure after validation answers null (200) and logs the client id and message only', async () => {
    lastVisitFor.mockRejectedValue(new Error('boom'))
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ again: null })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(logged).toHaveBeenCalledWith('home again failed:', 111, 'boom')
  })

  it("logs 'none' when the session read itself fails", async () => {
    sessionClientId.mockRejectedValue(new Error('cookie'))
    expect(await (await GET(req())).json()).toEqual({ again: null })
    expect(logged).toHaveBeenCalledWith('home again failed:', 'none', 'cookie')
  })
})
