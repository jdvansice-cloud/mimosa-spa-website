import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { resetWorld, signIn, world } from '@/lib/testing/portalWorld'

// The real route against a stand-in session and `profiles` table (see
// lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)

import { GET } from './route'

beforeEach(() => resetWorld())
afterEach(() => vi.restoreAllMocks())

describe('GET /api/portal/client-id', () => {
  it('answers 401 to a caller who is not signed in', async () => {
    expect((await GET()).status).toBe(401)
  })

  it('tells a signed-in user the client they are linked to', async () => {
    signIn({ linkedClientId: 501 })

    const res = await GET()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ clientId: 501, userId: 'user-1' })
  })

  // See lib/portal/session.ts: the portal takes no session opened with a password.
  it('answers 401 to a session that was opened with a password', async () => {
    signIn({ linkedClientId: 501 })
    world.sessionOpenedWith = [{ method: 'password', timestamp: 1764774000 }]

    const res = await GET()

    expect(res.status).toBe(401)
    expect(await res.json()).not.toHaveProperty('clientId')
  })
})
