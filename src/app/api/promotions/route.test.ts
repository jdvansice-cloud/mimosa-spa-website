import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// A promotion lasts until the end of its last day in Panama (UTC-5), not in UTC.

const tables = vi.hoisted(() => ({}) as Record<string, Array<Record<string, unknown>>>)

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => fakeSupabase(tables) }
})
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => null }))
const revalidateTag = vi.hoisted(() => vi.fn())
vi.mock('next/cache', () => ({ revalidateTag, unstable_cache: (fn: unknown) => fn }))

import { GET, PUT } from './route'

const listed = async () => {
  const res = await GET(new NextRequest('https://mimosa.example/api/promotions?active=true'))
  return ((await res.json()).data as Array<{ id: string }>).map((p) => p.id)
}

beforeEach(() => {
  // The route keeps its client, so the rows are replaced in place.
  tables.promotions = [{ id: 'p1', title_es: 'Promo Navidad', is_active: true, valid_from: '2026-12-01', valid_until: '2026-12-24', sort_order: 0 }]
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('GET /api/promotions?active=true on the last evening of a promotion', () => {
  it('still lists it at 23:30 in Panama on its last day (04:30 UTC the next day)', async () => {
    vi.setSystemTime(new Date('2026-12-25T04:30:00Z'))
    expect(await listed()).toEqual(['p1'])
  })
  it('no longer lists it an hour later, once the day is over in Panama', async () => {
    vi.setSystemTime(new Date('2026-12-25T05:30:00Z'))
    expect(await listed()).toEqual([])
  })
})

describe('PUT /api/promotions and the homepage strip', () => {
  const put = (id: string) =>
    PUT(new NextRequest('https://mimosa.example/api/promotions', { method: 'PUT', body: JSON.stringify({ id, title_es: 'Nueva' }) }))

  it('a successful change drops both homepage caches at once', async () => {
    revalidateTag.mockClear()
    const res = await put('p1')
    expect(res.status).toBe(200)
    expect(revalidateTag).toHaveBeenCalledWith('home-strip', { expire: 0 })
    expect(revalidateTag).toHaveBeenCalledWith('home-next-times', { expire: 0 })
  })

  it('a failed change revalidates nothing', async () => {
    revalidateTag.mockClear()
    const res = await put('missing')
    expect(res.status).toBe(500)
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
