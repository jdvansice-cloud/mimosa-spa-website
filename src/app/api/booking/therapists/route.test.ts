import { beforeEach, describe, expect, it, vi } from 'vitest'

const getQualifiedStaff = vi.fn()
vi.mock('@/lib/booking/qualifiedStaff', () => ({
  BOOKABLE_LOCATION_IDS: [1, 2],
  getQualifiedStaff: (...a: unknown[]) => getQualifiedStaff(...a),
}))
// The booking panel on, as the panel is the route's only caller; one test turns it off.
const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
import { GET } from './route'

const req = (q: string) => new Request(`http://x/api/booking/therapists?${q}`)

beforeEach(() => {
  flags.bookingPanel = true
  getQualifiedStaff.mockReset()
})

describe('GET /api/booking/therapists with the booking panel off', () => {
  it('answers 404 and asks Mindbody nothing', async () => {
    flags.bookingPanel = false
    const res = await GET(req('locationId=1&sessionTypeIds=49'))
    expect(res.status).toBe(404)
    expect(getQualifiedStaff).not.toHaveBeenCalled()
  })
})

describe('GET /api/booking/therapists', () => {
  it('400 on bad input', async () => {
    expect((await GET(req('locationId=1&sessionTypeIds=abc'))).status).toBe(400)
    expect((await GET(req('sessionTypeIds=49'))).status).toBe(400)
    expect((await GET(req('locationId=1'))).status).toBe(400)
    expect(getQualifiedStaff).not.toHaveBeenCalled()
  })

  it('400 on a spa that is not bookable, and on too many treatments', async () => {
    expect((await GET(req('locationId=3&sessionTypeIds=49'))).status).toBe(400)
    expect((await GET(req('locationId=1&sessionTypeIds=1,2,3,4,5,6,7,8,9'))).status).toBe(400)
    expect(getQualifiedStaff).not.toHaveBeenCalled()
  })

  it('deduplicates ids before counting and asking', async () => {
    getQualifiedStaff.mockResolvedValue([])
    const res = await GET(req('locationId=2&sessionTypeIds=1,1,2,3,4,5,6,7,8,8,8'))
    expect(res.status).toBe(200)
    expect(getQualifiedStaff).toHaveBeenCalledWith(2, [1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('returns the staff', async () => {
    getQualifiedStaff.mockResolvedValue([{ id: 1, name: 'Ana', imageUrl: null }])
    const res = await GET(req('locationId=1&sessionTypeIds=49,174'))
    expect(await res.json()).toEqual({ staff: [{ id: 1, name: 'Ana', imageUrl: null }] })
    expect(getQualifiedStaff).toHaveBeenCalledWith(1, [49, 174])
  })

  it('500 with a fixed message when it fails', async () => {
    getQualifiedStaff.mockImplementation(async () => {
      throw new Error('boom detail')
    })
    const res = await GET(req('locationId=1&sessionTypeIds=49'))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})
