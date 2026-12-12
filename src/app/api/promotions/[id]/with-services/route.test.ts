import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({ row: null as Record<string, unknown> | null }))
const getServices = vi.hoisted(() => vi.fn())

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    const q = {
      select: () => q,
      eq: () => q,
      single: async () => ({ data: db.row, error: db.row ? null : { message: 'not found' } }),
    }
    return { from: () => q }
  },
}))
vi.mock('@/lib/booking/mindbody', () => ({ getOnlineBookableServicesForPromotions: getServices }))

import { GET } from './route'

const promo = (mindbody_service_ids: Array<number | string>) => ({
  id: 'p1',
  title_es: 'Escape para Dos',
  price: 140,
  original_price: 158,
  valid_until: '2999-12-31',
  is_active: true,
  mindbody_service_ids,
})

const call = () => GET({} as NextRequest, { params: Promise.resolve({ id: 'p1' }) })

describe('GET /api/promotions/[id]/with-services', () => {
  beforeEach(() => {
    getServices.mockReset()
    getServices.mockResolvedValue([{ Id: 49, Name: 'Mimosa Relax 60', Duration: 60, Price: 79, OnlineBooking: true }])
  })

  it('refuses a promotion that includes more than one of the same treatment', async () => {
    db.row = promo([49, 49])
    const res = await call()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Promotion is not bookable online', code: 'not_bookable_online' })
    expect(getServices).not.toHaveBeenCalled()
  })

  it('refuses it when the ids come back as strings', async () => {
    db.row = promo(['49', '49'])
    expect((await call()).status).toBe(409)
  })

  it('still serves a promotion with one of each treatment', async () => {
    db.row = promo([49])
    const res = await call()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.services.map((s: { Id: number }) => s.Id)).toEqual([49])
  })
})

// A link-only promotion (hidden) is loaded by its id from an email's link, with
// the days it is offered on, so the booking panel's date step can hold them.
describe('GET /api/promotions/[id]/with-services for a link-only promotion', () => {
  beforeEach(() => {
    getServices.mockReset()
    getServices.mockResolvedValue([{ Id: 49, Name: 'Mimosa Relax 60', Duration: 60, Price: 79, OnlineBooking: true }])
  })

  it('still serves a hidden promotion, with its days in order', async () => {
    db.row = { ...promo([49]), hidden: true, weekdays: [4, 1, 2, 3] }
    const res = await call()
    expect(res.status).toBe(200)
    expect((await res.json()).data.weekdays).toEqual([1, 2, 3, 4])
  })

  it('any day (null) when it has none, or the row is from before the column existed', async () => {
    db.row = { ...promo([49]), weekdays: null }
    expect((await (await call()).json()).data.weekdays).toBeNull()
    db.row = promo([49])
    expect((await (await call()).json()).data.weekdays).toBeNull()
  })

  it('keeps the days when Mindbody fails too', async () => {
    db.row = { ...promo([49]), weekdays: [1, 2, 3, 4] }
    getServices.mockRejectedValue(new Error('Mindbody down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await (await call()).json()).data.weekdays).toEqual([1, 2, 3, 4])
  })
})

// A promotion lasts until the end of its last day in Panama (UTC-5), not in UTC.
describe('GET /api/promotions/[id]/with-services on the last evening of a promotion', () => {
  beforeEach(() => {
    getServices.mockReset()
    getServices.mockResolvedValue([{ Id: 49, Name: 'Mimosa Relax 60', Duration: 60, Price: 79, OnlineBooking: true }])
    db.row = { ...promo([49]), valid_until: '2026-12-24' }
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('still serves it at 23:30 in Panama on its last day (04:30 UTC the next day)', async () => {
    vi.setSystemTime(new Date('2026-12-25T04:30:00Z'))
    expect((await call()).status).toBe(200)
  })

  it('answers 410 once the day after its last day has begun in Panama', async () => {
    vi.setSystemTime(new Date('2026-12-25T05:30:00Z'))
    const res = await call()
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ error: 'Promotion has expired' })
  })
})
