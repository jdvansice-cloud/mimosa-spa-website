import { beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
const m = vi.hoisted(() => ({ ids: vi.fn() }))
vi.mock('@/lib/treatments', () => ({ topPickIdsOrThrow: () => m.ids() }))

import { GET } from './route'

describe('GET /api/booking/recommended', () => {
  beforeEach(() => {
    flags.bookingPanel = true
    m.ids.mockReset()
  })

  it('sends the ids of the treatments starred as recommended', async () => {
    m.ids.mockResolvedValue([101, 201])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ids: [101, 201] })
  })

  it('sends an empty list when none is starred', async () => {
    m.ids.mockResolvedValue([])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ids: [] })
  })

  it('answers 503 when they cannot be read, so the panel shows no recommendations', async () => {
    m.ids.mockRejectedValue(new Error('connection reset'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(503)
    expect(logged.mock.calls[0].join(' ')).toContain('connection reset')
  })

  it('is not there while the booking panel is off', async () => {
    flags.bookingPanel = false
    const res = await GET()
    expect(res.status).toBe(404)
    expect(m.ids).not.toHaveBeenCalled()
  })
})
