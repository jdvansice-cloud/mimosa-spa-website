import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessionClientId = vi.fn()
const lastTherapistFor = vi.fn()
vi.mock('@/lib/portal/ownClient', () => ({ sessionClientId: () => sessionClientId() }))
vi.mock('@/lib/booking/lastTherapist', () => ({
  lastTherapistFor: (...a: unknown[]) => lastTherapistFor(...a),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ marker: 'db' }) }))
import { GET } from './route'

const req = (q = 'locationId=1') => new Request(`http://x/api/booking/last-therapist?${q}`)

beforeEach(() => {
  sessionClientId.mockReset()
  lastTherapistFor.mockReset()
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
