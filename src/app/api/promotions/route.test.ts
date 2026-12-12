import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// A promotion lasts until the end of its last day in Panama (UTC-5), not in UTC.

const tables = vi.hoisted(() => ({}) as Record<string, Array<Record<string, unknown>>>)

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => fakeSupabase(tables) }
})
// An admin unless a test says otherwise.
const admin = vi.hoisted(() => ({ requireAdmin: vi.fn(async (): Promise<Response | null> => null) }))
vi.mock('@/lib/auth/require-admin', () => admin)
const revalidateTag = vi.hoisted(() => vi.fn())
vi.mock('next/cache', () => ({ revalidateTag, unstable_cache: (fn: unknown) => fn }))

import { GET, POST, PUT } from './route'

const listed = async () => {
  const res = await GET(new NextRequest('https://mimosa.example/api/promotions?active=true'))
  return ((await res.json()).data as Array<{ id: string }>).map((p) => p.id)
}

beforeEach(() => {
  admin.requireAdmin.mockReset().mockImplementation(async () => null)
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

// A link-only promotion (hidden) is reached only by its id, from an email's link:
// the site's lists never show it. Rows read before 20261212_mailer.sql (no
// hidden field) are all listed, as today.
describe('GET /api/promotions and link-only promotions', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-12T15:00:00Z'))
    tables.promotions = [
      { id: 'visible', title_es: 'Promo', is_active: true, valid_from: '2026-12-01', valid_until: '2026-12-24', sort_order: 0, hidden: false },
      { id: 'oferta', title_es: 'Oferta', is_active: true, valid_from: '2026-12-01', valid_until: '2026-12-24', sort_order: 1, hidden: true },
    ]
  })

  it('the active list returns only the visible one', async () => {
    expect(await listed()).toEqual(['visible'])
  })

  it('GET ?id=<hidden> still returns it', async () => {
    const res = await GET(new NextRequest('https://mimosa.example/api/promotions?id=oferta'))
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: 'oferta', hidden: true })
  })

  it('the admin\'s full list (?active=false) keeps it, so it can be edited', async () => {
    const res = await GET(new NextRequest('https://mimosa.example/api/promotions?active=false'))
    expect(((await res.json()).data as Array<{ id: string }>).map((p) => p.id)).toEqual(['visible', 'oferta'])
  })

  it('the full list is the admin\'s only: anyone else gets the refusal and no rows', async () => {
    admin.requireAdmin.mockResolvedValueOnce(NextResponse.json({ error: 'No autorizado' }, { status: 401 }))
    const res = await GET(new NextRequest('https://mimosa.example/api/promotions?active=false'))
    expect(res.status).toBe(401)
    expect((await res.json()).data).toBeUndefined()
  })

  it('the public active list asks for no sign-in', async () => {
    admin.requireAdmin.mockClear()
    expect(await listed()).toEqual(['visible'])
    expect(admin.requireAdmin).not.toHaveBeenCalled()
  })

  it('rows read before the column existed are all listed', async () => {
    for (const r of tables.promotions) delete r.hidden
    expect(await listed()).toEqual(['visible', 'oferta'])
  })

  it('still switches off an expired promotion, hidden or not', async () => {
    tables.promotions.push({ id: 'vieja', title_es: 'Vieja', is_active: true, valid_from: '2026-11-01', valid_until: '2026-11-30', sort_order: 2, hidden: true })
    await listed()
    expect(tables.promotions.find((r) => r.id === 'vieja')?.is_active).toBe(false)
  })
})

describe('POST / PUT /api/promotions: link-only and allowed days', () => {
  const send = (method: 'POST' | 'PUT', body: Record<string, unknown>) =>
    (method === 'POST' ? POST : PUT)(
      new NextRequest('https://mimosa.example/api/promotions', { method, body: JSON.stringify(body) }),
    )

  it('creates one with hidden and its days, deduped and sorted', async () => {
    const res = await send('POST', { title_es: 'Oferta', hidden: true, weekdays: [4, 1, 2, 3, 3] })
    expect(res.status).toBe(201)
    expect((await res.json()).data).toMatchObject({ hidden: true, weekdays: [1, 2, 3, 4] })
  })

  it('an edit back to any day writes null', async () => {
    tables.promotions[0].weekdays = [1, 2, 3, 4]
    const res = await send('PUT', { id: 'p1', weekdays: [] })
    expect(res.status).toBe(200)
    expect(tables.promotions[0].weekdays).toBeNull()
  })

  it('an ordinary save without the fields writes neither (works before the migration)', async () => {
    const res = await send('POST', { title_es: 'Normal' })
    expect(res.status).toBe(201)
    const data = (await res.json()).data
    expect('hidden' in data).toBe(false)
    expect('weekdays' in data).toBe(false)
  })

  it('refuses hidden that is not a boolean, and days outside 0–6', async () => {
    expect((await send('POST', { title_es: 'X', hidden: 'yes' })).status).toBe(400)
    expect((await send('POST', { title_es: 'X', weekdays: [7] })).status).toBe(400)
    expect((await send('PUT', { id: 'p1', weekdays: ['1'] })).status).toBe(400)
    expect((await send('PUT', { id: 'p1', hidden: 1 })).status).toBe(400)
  })
})
