import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { account, profileOf, resetWorld, signInAs, world } from '@/lib/testing/portalWorld'

// The real routes and the real link check, against a stand-in session,
// database and Mindbody (see lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

import { POST } from './route'
import { POST as saveProfile } from '../save-profile/route'

const request = (body: unknown) =>
  new NextRequest('https://mimosa.example/api/portal/auth/link-account', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const link = (body: unknown) => POST(request(body))

const links = () => world.tables.linked_accounts ?? []
const REFUSED = { error: 'No pudimos confirmar que esta cuenta te pertenece. Prueba con el otro método de verificación o escríbenos por WhatsApp.' }

beforeEach(() => {
  resetWorld()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-03T15:00:00.000Z'))
  // Client 501 is Ana (ana@example.com, 50766124546). Client 502 is Mallory.
  world.clients['502'] = { FirstName: 'Mallory', LastName: 'Ruiz', Email: 'mallory@example.com', MobilePhone: '50762223333' }
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('POST /api/portal/auth/link-account', () => {
  it('answers 401 to a caller who is not signed in, and asks Mindbody nothing', async () => {
    const res = await link({ clientId: 501 })

    expect(res.status).toBe(401)
    expect(world.mindbody).toEqual([])
  })

  it('links a signed-in user to the client whose email in Mindbody is the one they signed in with', async () => {
    const ana = account('ana@example.com')
    signInAs(ana)

    const res = await link({ clientId: 501 })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, clientId: 501, clientName: 'Ana Pérez' })
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 501, full_name: 'Ana Pérez', role: 'user' })
    expect(links()).toEqual([
      expect.objectContaining({
        credential: 'ana@example.com',
        credential_type: 'email',
        mindbody_client_id: 501,
        client_name: 'Ana Pérez',
        verified_at: '2026-12-03T15:00:00.000Z',
      }),
    ])
    expect(ana.user_metadata).toEqual({ full_name: 'Ana Pérez', mindbody_client_id: 501 })
    expect(world.mindbody).toEqual(['client 501'])
  })

  // The takeover: any signed-in user could name any client as theirs.
  it("refuses a signed-in user who names another person's client", async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)

    const res = await link({ clientId: 501, clientName: 'Ana Pérez' })

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(REFUSED)
    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: null })
    expect(links()).toEqual([])
    expect(mallory.user_metadata).toEqual({})
  })

  it("does not go by the email the caller writes in the request", async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)

    const res = await link({ clientId: 501, credential: 'ana@example.com', credentialType: 'email', clientName: 'Ana Pérez' })

    expect(res.status).toBe(403)
    expect(links()).toEqual([])
  })

  it("records the session's email and Mindbody's name, whatever the request says", async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)

    const res = await link({ clientId: 502, credential: 'ana@example.com', credentialType: 'phone', clientName: 'Ana Pérez' })

    expect(res.status).toBe(200)
    expect(links()).toEqual([
      expect.objectContaining({ credential: 'mallory@example.com', credential_type: 'email', mindbody_client_id: 502, client_name: 'Mallory Ruiz' }),
    ])
    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: 502, full_name: 'Mallory Ruiz' })
  })

  it('compares emails without regard to capitals or spaces around them', async () => {
    world.clients['501'].Email = '  Ana@Example.com '
    const ana = account('ana@EXAMPLE.com')
    signInAs(ana)

    expect((await link({ clientId: 501 })).status).toBe(200)
    expect(links()[0]).toMatchObject({ credential: 'ana@example.com' })
  })

  // After a registration the browser holds the id as Mindbody wrote it: text.
  it('takes a client id that arrives as text', async () => {
    const ana = account('ana@example.com')
    signInAs(ana)

    expect((await link({ clientId: '501' })).status).toBe(200)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 501 })
  })

  it.each(['501abc', '0x1F5', '501.0', '-501', 0, 501.5, true, { id: 501 }])(
    'answers 400 to %j for a client id, and asks Mindbody nothing',
    async (clientId) => {
      signInAs(account('ana@example.com'))

      const res = await link({ clientId })

      expect(res.status).toBe(400)
      expect(world.mindbody).toEqual([])
    }
  )

  it('answers 400 when no client is named, or the request cannot be read', async () => {
    signInAs(account('ana@example.com'))

    expect((await link({})).status).toBe(400)
    expect((await link('{not json')).status).toBe(400)
    expect(world.mindbody).toEqual([])
  })

  it('refuses a client Mindbody does not have, in the same words as one that is not theirs', async () => {
    signInAs(account('ana@example.com'))

    const res = await link({ clientId: 999 })

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(REFUSED)
  })

  // The record that proves a link must be the record of the id asked for. If
  // Mindbody ever answers with another client (a list it did not narrow to
  // the id), that client's email proves nothing about the one named.
  it('refuses when Mindbody answers with another client than the one asked for', async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)
    world.clients['501'] = { ...world.clients['502'], Id: '502' }

    const res = await link({ clientId: 501 })

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(REFUSED)
    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: null })
  })

  it('refuses a client that has no email in Mindbody', async () => {
    world.clients['501'].Email = null
    const ana = account('ana@example.com')
    signInAs(ana)

    expect((await link({ clientId: 501 })).status).toBe(403)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: null })
  })

  // A session only proves an address once Supabase has confirmed it.
  it('refuses a session whose email was never confirmed, and asks Mindbody nothing', async () => {
    signInAs(account('ana@example.com', { confirmed: false }))

    const res = await link({ clientId: 501 })

    expect(res.status).toBe(403)
    expect(world.mindbody).toEqual([])
  })

  // The address of a phone's account is not a mailbox anybody proved.
  it("does not take a phone account's address for an email, even when a client's record carries it", async () => {
    world.clients['502'].Email = 'phone.50766124546@auth.mimosaspa.app'
    const phoneAccount = account('phone.50766124546@auth.mimosaspa.app')
    signInAs(phoneAccount)

    const res = await link({ clientId: 502 })

    expect(res.status).toBe(403)
    expect(world.mindbody).toEqual([])
    expect(profileOf(phoneAccount)).toMatchObject({ mindbody_client_id: null })
  })

  // Two people of one family often share an email in Mindbody.
  it('lets a user choose between two clients that share their email', async () => {
    world.clients['503'] = { FirstName: 'Luis', LastName: 'Pérez', Email: 'ana@example.com', MobilePhone: null }
    const ana = account('ana@example.com')
    signInAs(ana)

    expect((await link({ clientId: 501 })).status).toBe(200)
    expect((await link({ clientId: 503 })).status).toBe(200)

    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 503, full_name: 'Luis Pérez' })
    expect(links().map((row) => row.mindbody_client_id)).toEqual([501, 503])
  })

  it('links an admin who signs in to the portal with their own email, and leaves their role alone', async () => {
    world.clients['504'] = { FirstName: 'Dueño', LastName: 'Spa', Email: 'owner@example.com', MobilePhone: null }
    const owner = account('owner@example.com', { role: 'admin' })
    signInAs(owner)

    expect((await link({ clientId: 504 })).status).toBe(200)
    expect(profileOf(owner)).toMatchObject({ mindbody_client_id: 504, role: 'admin' })
  })

  // A confirmed email proves the mailbox only to a session that was opened
  // by a code sent to it. Anyone can sign up at Supabase with another
  // person's email and a password of their own; that person's first sign-in
  // by code confirms the account, and the password then opens it.
  it.each([
    ['a password', [{ method: 'password', timestamp: 1764774000 }]],
    ['a password, then something else', [{ method: 'password', timestamp: 1 }, { method: 'totp', timestamp: 2 }]],
    ['a password, in the short way of writing it', ['pwd']],
  ])('refuses a session opened with %s, and asks Mindbody nothing', async (_how, opened) => {
    const ana = account('ana@example.com')
    signInAs(ana)
    world.sessionOpenedWith = opened

    const res = await link({ clientId: 501 })

    expect(res.status).toBe(401)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: null })
    expect(links()).toEqual([])
    expect(world.mindbody).toEqual([])
  })

  it.each([
    ['a code', [{ method: 'otp', timestamp: 1 }]],
    ['a link in an email', [{ method: 'magiclink', timestamp: 1 }]],
    // Nobody is locked out because a token is written another way.
    ['nothing its token tells', null],
  ])('links a session opened with %s', async (_how, opened) => {
    signInAs(account('ana@example.com'))
    world.sessionOpenedWith = opened

    expect((await link({ clientId: 501 })).status).toBe(200)
  })

  it('answers 502 and links nothing when Mindbody does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    world.mindbodyDown = true
    const ana = account('ana@example.com')
    signInAs(ana)

    const res = await link({ clientId: 501 })

    expect(res.status).toBe(502)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: null })
    expect(links()).toEqual([])
  })

  it('asks Mindbody once for a link', async () => {
    signInAs(account('ana@example.com'))

    await link({ clientId: 501 })

    expect(world.mindbody).toEqual(['client 501'])
  })
})

describe('POST /api/portal/auth/save-profile', () => {
  const save = (body: unknown) => saveProfile(request(body))

  it('answers 401 to a caller who is not signed in', async () => {
    expect((await save({ clientId: 501 })).status).toBe(401)
  })

  it("refuses a signed-in user who names another person's client", async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)

    const res = await save({ clientId: 501 })

    expect(res.status).toBe(403)
    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: null })
  })

  it('links the client whose email is the session\'s, with the id as a number or as text', async () => {
    const ana = account('ana@example.com')
    signInAs(ana)

    expect((await save({ clientId: 501 })).status).toBe(200)
    expect((await save({ clientId: '501' })).status).toBe(200)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 501 })
  })
})
