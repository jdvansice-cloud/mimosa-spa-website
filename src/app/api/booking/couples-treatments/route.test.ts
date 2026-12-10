import { beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
const m = vi.hoisted(() => ({ ids: vi.fn() }))
vi.mock('@/lib/booking/couplesSettings', () => ({ couplesTreatmentIds: () => m.ids() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }))

import { GET } from './route'

describe('GET /api/booking/couples-treatments', () => {
  beforeEach(() => {
    flags.bookingPanel = true
    m.ids.mockReset()
  })

  it('sends the ticked treatments', async () => {
    m.ids.mockResolvedValue([12, 34])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ids: [12, 34] })
  })

  it('sends an empty list while the column is missing', async () => {
    m.ids.mockResolvedValue([])
    const res = await GET()
    expect(await res.json()).toEqual({ ids: [] })
  })

  it('answers 503 when the read throws', async () => {
    m.ids.mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(503)
  })

  it('is not there while the booking panel is off', async () => {
    flags.bookingPanel = false
    const res = await GET()
    expect(res.status).toBe(404)
    expect(m.ids).not.toHaveBeenCalled()
  })
})
