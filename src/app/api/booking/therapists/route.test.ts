import { beforeEach, describe, expect, it, vi } from 'vitest'

const getQualifiedStaff = vi.fn()
vi.mock('@/lib/booking/qualifiedStaff', () => ({
  getQualifiedStaff: (...a: unknown[]) => getQualifiedStaff(...a),
}))
import { GET } from './route'

const req = (q: string) => new Request(`http://x/api/booking/therapists?${q}`)

beforeEach(() => {
  getQualifiedStaff.mockReset()
})

describe('GET /api/booking/therapists', () => {
  it('400 on bad input', async () => {
    expect((await GET(req('locationId=1&sessionTypeIds=abc'))).status).toBe(400)
    expect((await GET(req('sessionTypeIds=49'))).status).toBe(400)
    expect((await GET(req('locationId=1'))).status).toBe(400)
    expect(getQualifiedStaff).not.toHaveBeenCalled()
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
