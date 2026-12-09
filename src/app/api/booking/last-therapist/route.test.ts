import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessionClientId = vi.fn()
const lastTherapistFor = vi.fn()
vi.mock('@/lib/portal/ownClient', () => ({ sessionClientId: () => sessionClientId() }))
vi.mock('@/lib/booking/lastTherapist', () => ({
  lastTherapistFor: (...a: unknown[]) => lastTherapistFor(...a),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ marker: 'db' }) }))
// The booking panel on, as the panel is the route's only caller; one test turns it off.
const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
import { GET } from './route'

const req = (q = 'locationId=1') => new Request(`http://x/api/booking/last-therapist?${q}`)

beforeEach(() => {
  flags.bookingPanel = true
  sessionClientId.mockReset()
  lastTherapistFor.mockReset()
})

describe('GET /api/booking/last-therapist with the booking panel off', () => {
  it('answers 404 and reads neither the session nor the bookings', async () => {
    flags.bookingPanel = false
    sessionClientId.mockResolvedValue(111)
    const res = await GET(req())
    expect(res.status).toBe(404)
    expect(sessionClientId).not.toHaveBeenCalled()
    expect(lastTherapistFor).not.toHaveBeenCalled()
  })
})

describe('GET /api/booking/last-therapist', () => {
  it('no session: null, query not run', async () => {
    sessionClientId.mockResolvedValue(null)
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ staff: null })
    expect(lastTherapistFor).not.toHaveBeenCalled()
  })

  it('passes the client and the location', async () => {
    sessionClientId.mockResolvedValue(111)
    lastTherapistFor.mockResolvedValue({ staffId: 7, staffName: 'Ana' })
    const res = await GET(req())
    expect(await res.json()).toEqual({ staff: { staffId: 7, staffName: 'Ana' } })
    expect(lastTherapistFor.mock.calls[0][1]).toBe(111)
    expect(lastTherapistFor.mock.calls[0][2]).toBe(1)
  })

  it('null (200) when the link cannot be read or the query fails', async () => {
    sessionClientId.mockImplementation(async () => {
      throw new Error('x')
    })
    expect(await (await GET(req())).json()).toEqual({ staff: null })
    sessionClientId.mockResolvedValue(111)
    lastTherapistFor.mockImplementation(async () => {
      throw new Error('y')
    })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ staff: null })
  })

  it('bad location: null', async () => {
    sessionClientId.mockResolvedValue(111)
    expect(await (await GET(req('locationId=abc'))).json()).toEqual({ staff: null })
    expect(lastTherapistFor).not.toHaveBeenCalled()
  })
})
