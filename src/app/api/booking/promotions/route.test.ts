import { beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: flags }))
const m = vi.hoisted(() => ({ promotions: vi.fn() }))
vi.mock('@/lib/home/strip', () => ({ stripPromotionsOrThrow: () => m.promotions() }))

import { GET } from './route'

const promo = {
  id: 'p1',
  titleEs: 'Day Spa para Mamá',
  titleEn: null,
  priceCents: 12900,
  durationMinutes: 120,
  photo: '/x.jpg',
  serviceIds: [5, 6],
  validUntil: '2026-12-31',
  bookableOnline: true,
  descriptionEs: 'Texto',
  descriptionEn: '',
  includes: ['Relax'],
}

describe('GET /api/booking/promotions', () => {
  beforeEach(() => {
    flags.bookingPanel = true
    m.promotions.mockReset()
  })

  it('sends the active promotions with what the panel’s list and details show', async () => {
    m.promotions.mockResolvedValue([promo])
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      promotions: [
        {
          id: 'p1',
          titleEs: 'Day Spa para Mamá',
          titleEn: null,
          priceCents: 12900,
          durationMinutes: 120,
          bookableOnline: true,
          descriptionEs: 'Texto',
          descriptionEn: '',
          includes: ['Relax'],
          includedCount: 2,
        },
      ],
    })
  })

  it('sends the days a promotion is offered on', async () => {
    m.promotions.mockResolvedValue([{ ...promo, weekdays: [1, 2, 3, 4] }])
    const res = await GET()
    expect((await res.json()).promotions[0].weekdays).toEqual([1, 2, 3, 4])
  })

  it('answers 503 when they cannot be read, so the panel lists treatments only', async () => {
    m.promotions.mockRejectedValue(new Error('connection reset'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET()
    expect(res.status).toBe(503)
  })

  it('is not there while the booking panel is off', async () => {
    flags.bookingPanel = false
    const res = await GET()
    expect(res.status).toBe(404)
    expect(m.promotions).not.toHaveBeenCalled()
  })
})
