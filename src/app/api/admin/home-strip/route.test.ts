import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  denied: null as unknown,
  ops: [] as string[],
  visibleIds: [] as number[],
  rows: [] as Array<Record<string, unknown>>,
  readError: null as { message: string } | null,
  revalidated: [] as Array<[string, unknown]>,
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => h.denied }))
vi.mock('next/cache', () => ({
  revalidateTag: (tag: string, opts: unknown) => { h.revalidated.push([tag, opts]) },
  unstable_cache: <T>(read: T) => read,
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      let mode = 'select'
      let payload: unknown
      let inIds: number[] | null = null
      const b: Record<string, unknown> = {
        select: () => b,
        update: (p: unknown) => { mode = 'update'; payload = p; return b },
        eq: (col: string, v: unknown) => {
          if (mode === 'update' && col === 'mindbody_service_id') h.ops.push(`update ${JSON.stringify(payload)} id=${v}`)
          return b
        },
        in: (_c: string, ids: number[]) => { inIds = ids; return b },
        not: () => { h.ops.push(`clear ${JSON.stringify(payload)}`); return b },
        then: (resolve: (v: unknown) => void) => {
          if (mode === 'update') return resolve({ error: null })
          if (inIds) return resolve({ data: inIds.filter(i => h.visibleIds.includes(i)).map(i => ({ mindbody_service_id: i })), error: null })
          return resolve({ data: h.rows, error: h.readError })
        },
      }
      return b
    },
  }),
}))

import { GET, PUT } from './route'

const HOST = 'https://abc.supabase.co'
const put = (body: unknown) =>
  PUT(new NextRequest('https://mimosa.example/api/admin/home-strip', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => {
  h.denied = null
  h.ops = []
  h.visibleIds = [10, 20, 30]
  h.rows = []
  h.readError = null
  h.revalidated = []
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', HOST)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('/api/admin/home-strip', () => {
  it('answers a non-admin with the denial and does nothing', async () => {
    h.denied = NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    expect((await GET()).status).toBe(401)
    expect((await put({ picks: [{ id: 10 }] })).status).toBe(401)
    expect(h.ops).toEqual([])
  })

  it('PUT with a hidden treatment is 400 and writes nothing', async () => {
    const res = await put({ picks: [{ id: 10, imageUrl: null }, { id: 99, imageUrl: null }] })
    expect(res.status).toBe(400)
    expect(h.ops).toEqual([])
    expect(h.revalidated).toEqual([])
  })

  it('PUT with an invalid body is 400 and writes nothing', async () => {
    expect((await put({ picks: [{ id: 10 }, { id: 10 }] })).status).toBe(400)
    expect(h.ops).toEqual([])
  })

  it('PUT clears the old ranks first, writes 1..n, and revalidates the three tags', async () => {
    const img = `${HOST}/storage/v1/object/public/images/a.jpg`
    const res = await put({ picks: [{ id: 20, imageUrl: img }, { id: 10, imageUrl: null }] })
    expect(res.status).toBe(200)
    expect(h.ops).toEqual([
      'clear {"home_rank":null,"home_image_url":null}',
      `update {"home_rank":1,"home_image_url":"${img}"} id=20`,
      'update {"home_rank":2,"home_image_url":null} id=10',
    ])
    expect(h.revalidated.map(r => r[0]).sort()).toEqual(['home-next-times', 'home-strip', 'treatments'])
    expect(h.revalidated.every(r => JSON.stringify(r[1]) === '{"expire":0}')).toBe(true)
  })

  it('PUT with no picks just clears', async () => {
    expect((await put({ picks: [] })).status).toBe(200)
    expect(h.ops).toEqual(['clear {"home_rank":null,"home_image_url":null}'])
  })

  it('GET lists treatments by category then name and picks in rank order', async () => {
    h.rows = [
      { mindbody_service_id: 2, service_name: 'Zeta', category: 'B', duration: 60, price: 84.53, home_rank: 1, home_image_url: 'u' },
      { mindbody_service_id: 1, service_name: 'Alfa', category: 'B', duration: 30, price: 50, home_rank: null, home_image_url: null },
      { mindbody_service_id: 3, service_name: 'Beta', category: 'A', duration: 45, price: 109, home_rank: 2, home_image_url: null },
    ]
    const body = await (await GET()).json()
    expect(body.treatments.map((t: { id: number }) => t.id)).toEqual([3, 1, 2])
    expect(body.treatments[2].priceCents).toBe(8453)
    expect(body.picks).toEqual([
      { id: 2, name: 'Zeta', imageUrl: 'u' },
      { id: 3, name: 'Beta', imageUrl: null },
    ])
  })

  it('GET before the migration is 503 with its message', async () => {
    h.readError = { message: 'column treatment_settings.home_rank does not exist' }
    const res = await GET()
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('Falta correr la migración 20261209_home_strip.sql')
  })
})
