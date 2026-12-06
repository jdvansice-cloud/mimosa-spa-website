import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, signIn, world } from '@/lib/testing/portalWorld'

// The real routes and the real ownership check, against a stand-in session,
// `profiles` table and Mindbody (see lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

import { GET, PUT } from './route'

const read = (query: string) => GET(new NextRequest(`https://mimosa.example/api/portal/profile${query}`))
const update = (body: unknown) =>
  PUT(
    new NextRequest('https://mimosa.example/api/portal/profile', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  )

beforeEach(() => resetWorld())
afterEach(() => vi.restoreAllMocks())

describe('GET /api/portal/profile', () => {
  it('answers 401 to a caller who is not signed in, and asks Mindbody nothing', async () => {
    const res = await read('?clientId=501')

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'No autorizado' })
    expect(world.mindbody).toEqual([])
  })

  // The portal never asks for a password. A session opened with one comes
  // from a password set at Supabase directly, and anyone can sign up there
  // with another person's email before that person ever signs in.
  it('answers 401 to a session that was opened with a password, even for the client it is linked to', async () => {
    signIn({ linkedClientId: 501 })
    world.sessionOpenedWith = [{ method: 'password', timestamp: 1764774000 }]

    const res = await read('?clientId=501')

    expect(res.status).toBe(401)
    expect(world.mindbody).toEqual([])
  })

  it("answers 403 to a signed-in client who asks for another client's profile, and asks Mindbody nothing", async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=502')

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'No autorizado' })
    expect(world.mindbody).toEqual([])
  })

  it('gives a signed-in client their own profile', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=501')

    expect(res.status).toBe(200)
    expect((await res.json()).client).toMatchObject({ Id: 501, FirstName: 'Ana', Email: 'ana@example.com' })
    expect(world.mindbody).toEqual(['client 501'])
  })

  it('adds the custom field definitions when asked for them', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('?clientId=501&includeCustomFields=true')

    expect((await res.json()).customFieldDefinitions).toEqual([{ Id: 1, DataType: 'Text', Name: 'RUC' }])
    expect(world.mindbody).toEqual(['client 501', 'custom-fields'])
  })

  it('answers 403 to a signed-in user with no client linked', async () => {
    signIn()

    const res = await read('?clientId=501')

    expect(res.status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  // The link in `profiles` is what /api/portal/client-id hands every page, so
  // it is the one that counts when the user metadata is out of date.
  it('goes by the client linked in profiles when the user metadata names another one', async () => {
    signIn({ linkedClientId: 501, metadataClientId: 777 })

    expect((await read('?clientId=777')).status).toBe(403)
    expect((await read('?clientId=501')).status).toBe(200)
    expect(world.mindbody).toEqual(['client 501'])
  })

  // A signed-in user can write their own metadata from the browser
  // (`supabase.auth.updateUser`), so it never says whose client this is.
  it('does not go by the user metadata, even when profiles links no client', async () => {
    signIn({ linkedClientId: null, metadataClientId: 501 })

    expect((await read('?clientId=501')).status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  it('does not go by the user metadata of a user with no profiles row', async () => {
    signIn({ metadataClientId: 501 })

    expect((await read('?clientId=501')).status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  // An id is digits and nothing else: what JavaScript would also read as the
  // same number is not the caller's id.
  it.each([
    ['501abc', 501],
    ['0x1F5', 501],
    ['501.0', 501],
    ['5e2', 500],
    ['-501', 501],
  ])('does not take "%s" for client %i', async (written, linkedClientId) => {
    signIn({ linkedClientId })

    const res = await read(`?clientId=${encodeURIComponent(written)}`)

    expect(res.status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  it('answers 500, and asks Mindbody nothing, when the link cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signIn({ linkedClientId: 501, metadataClientId: 777 })
    world.profilesUnreadable = true

    const res = await read('?clientId=777')

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Error al obtener perfil' })
    expect((await read('?clientId=501')).status).toBe(500)
    expect(world.mindbody).toEqual([])
  })

  it('answers 400 to a signed-in client who names no client', async () => {
    signIn({ linkedClientId: 501 })

    const res = await read('')

    expect(res.status).toBe(400)
    expect(world.mindbody).toEqual([])
  })
})

describe('PUT /api/portal/profile', () => {
  const changes = { clientId: 501, updates: { FirstName: 'Ana María' } }

  it('answers 401 to a caller who is not signed in, and changes nothing in Mindbody', async () => {
    const res = await update(changes)

    expect(res.status).toBe(401)
    expect(world.mindbody).toEqual([])
  })

  it("answers 403 to a signed-in client who tries to change another client's profile", async () => {
    signIn({ linkedClientId: 502 })

    const res = await update(changes)

    expect(res.status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  it("changes a signed-in client's own profile", async () => {
    signIn({ linkedClientId: 501 })

    const res = await update(changes)

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, client: { Id: '501', FirstName: 'Ana María' } })
    expect(world.mindbody).toEqual(['update 501'])
  })

  it('goes by the client linked in profiles when the user metadata names another one', async () => {
    signIn({ linkedClientId: 501, metadataClientId: 777 })

    expect((await update({ ...changes, clientId: 777 })).status).toBe(403)
    expect((await update(changes)).status).toBe(200)
    expect(world.mindbody).toEqual(['update 501'])
  })

  it("changes the caller's own client when the changes themselves name another one", async () => {
    signIn({ linkedClientId: 501 })

    const res = await update({ clientId: 501, updates: { Id: 502, FirstName: 'Ana María' } })

    expect(res.status).toBe(200)
    expect(world.mindbody).toEqual(['update 501'])
  })

  it('answers 401 to a caller who is not signed in and sends a body that cannot be read', async () => {
    const res = await PUT(
      new NextRequest('https://mimosa.example/api/portal/profile', { method: 'PUT', body: '{not json' })
    )

    expect(res.status).toBe(401)
  })

  it('does not go by the user metadata, even when profiles links no client', async () => {
    signIn({ linkedClientId: null, metadataClientId: 501 })

    expect((await update(changes)).status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  it('answers 400 to a signed-in client who names no client', async () => {
    signIn({ linkedClientId: 501 })

    const res = await update({ updates: { FirstName: 'Ana María' } })

    expect(res.status).toBe(400)
    expect(world.mindbody).toEqual([])
  })

  it('answers 400 when there is nothing to change', async () => {
    signIn({ linkedClientId: 501 })

    const res = await update({ clientId: 501, updates: {} })

    expect(res.status).toBe(400)
    expect(world.mindbody).toEqual([])
  })
})
