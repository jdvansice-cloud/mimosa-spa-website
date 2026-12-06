import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, signIn, world } from '@/lib/testing/portalWorld'

// The real route and the real ownership check, against a stand-in session,
// `profiles` table and Mindbody (see lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

import { GET } from './route'

const read = (query: string) => GET(new NextRequest(`https://mimosa.example/api/portal/history${query}`))

beforeEach(() => resetWorld())

describe('GET /api/portal/history', () => {
  it('answers 401 to a caller who is not signed in, and asks Mindbody nothing', async () => {
    const res = await read('?clientId=501&type=all')

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'No autorizado' })
    expect(world.mindbody).toEqual([])
  })

  it("answers 403 to a signed-in client who asks for another client's history, and asks Mindbody nothing", async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=502&type=all')

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'No autorizado' })
    expect(world.mindbody).toEqual([])
  })

  it('gives a signed-in client their own visits, purchases and upcoming appointments', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=501&type=all')

    expect(res.status).toBe(200)
    expect(Object.keys(await res.json())).toEqual(['visits', 'purchases', 'upcoming'])
    expect(world.mindbody).toEqual(['visits 501', 'purchases 501', 'upcoming 501'])
  })

  it('asks Mindbody only for the part that was asked for', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=501&type=purchases')

    expect(Object.keys(await res.json())).toEqual(['purchases'])
    expect(world.mindbody).toEqual(['purchases 501'])
  })

  it('answers 400 to a signed-in client who names no client', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?type=all')

    expect(res.status).toBe(400)
    expect(world.mindbody).toEqual([])
  })
})
