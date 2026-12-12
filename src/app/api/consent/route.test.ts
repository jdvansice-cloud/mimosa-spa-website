import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, signIn, world } from '@/lib/testing/portalWorld'
import { CONSENT_WORDING } from '@/lib/mailer/consent'

// The real route, the real session check and the real consent store, against a
// stand-in session, `profiles` / `email_consents` tables and Mindbody (see
// lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

// The consent table is not there until its migration is run: then every read
// and write of it fails, as here when `down` is set.
const consentTable = vi.hoisted(() => ({ down: false }))
vi.mock('@/lib/mailer/consent', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/mailer/consent')>()
  const missing = () => {
    throw new Error('relation "public.email_consents" does not exist')
  }
  return {
    ...real,
    latestConsent: async (...args: Parameters<typeof real.latestConsent>) =>
      consentTable.down ? missing() : real.latestConsent(...args),
    recordConsent: async (...args: Parameters<typeof real.recordConsent>) =>
      consentTable.down ? missing() : real.recordConsent(...args),
  }
})

import { GET, POST } from './route'

const read = () => GET()
const say = (body: unknown) =>
  POST(
    new NextRequest('https://mimosa.example/api/consent', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )
const rows = () => world.tables.email_consents ?? []

/** Client 123, signed in, whose Mindbody record has this address. */
function signedInWith(email: string | null) {
  world.clients['123'] = { FirstName: 'Ana', LastName: 'Pérez', Email: email, MobilePhone: '50766124546' }
  signIn({ linkedClientId: 123 })
}

beforeEach(() => {
  resetWorld()
  consentTable.down = false
})
afterEach(() => vi.restoreAllMocks())

describe('POST /api/consent', () => {
  it("stores a yes for the address Mindbody has, lowercased, with the client and the exact words shown", async () => {
    signedInWith('Ana@Gmail.com')

    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'yes' })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      email: 'ana@gmail.com',
      client_id: '123',
      status: 'yes',
      source: 'signin',
      wording: CONSENT_WORDING.es,
    })
  })

  it('stores a no from the portal switch with the English words when the page was in English', async () => {
    signedInWith(' Ana@Gmail.com ')

    const res = await say({ status: 'no', source: 'portal', locale: 'en' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'no' })
    expect(rows()).toEqual([
      expect.objectContaining({ email: 'ana@gmail.com', client_id: '123', status: 'no', source: 'portal', wording: CONSENT_WORDING.en }),
    ])
  })

  it('takes a yes given on the desk QR page', async () => {
    signedInWith('ana@gmail.com')

    const res = await say({ status: 'yes', source: 'desk_qr', locale: 'es' })

    expect(res.status).toBe(200)
    expect(rows()[0]).toMatchObject({ source: 'desk_qr', status: 'yes' })
  })

  it('ignores an address the browser sends: the one Mindbody has is the one stored', async () => {
    signedInWith('ana@gmail.com')

    await say({ status: 'yes', source: 'signin', locale: 'es', email: 'someone.else@gmail.com' })

    expect(rows().map((r) => r.email)).toEqual(['ana@gmail.com'])
  })

  it('answers 401 to a caller who is not signed in, stores nothing and asks Mindbody nothing', async () => {
    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(401)
    expect(rows()).toHaveLength(0)
    expect(world.mindbody).toEqual([])
  })

  it('answers 401 to a session that was opened with a password', async () => {
    signedInWith('ana@gmail.com')
    world.sessionOpenedWith = [{ method: 'password', timestamp: 1764774000 }]

    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(401)
    expect(rows()).toHaveLength(0)
  })

  it('answers 401 to a signed-in user linked to no client', async () => {
    signIn()

    expect((await say({ status: 'yes', source: 'signin', locale: 'es' })).status).toBe(401)
    expect(rows()).toHaveLength(0)
  })

  it.each([
    ['a placeholder the desks type', 'editar.correo@hotmail.com'],
    ['another placeholder', 'NoEmail@gmail.com'],
    ['no address', null],
    ['an empty address', ''],
    ['something that is not an address', 'ana at gmail'],
  ])('answers 409 no_email and stores nothing when Mindbody has %s', async (_what, email) => {
    signedInWith(email)

    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'no_email' })
    expect(rows()).toHaveLength(0)
  })

  // Only the three places a client answers in the browser: the others are the
  // server's own (Mailchimp, unsubscribe links, bounces, the admin...).
  it.each(['mailchimp', 'unsubscribe', 'admin', 'bounce', 'complaint', 'mindbody_no', '', undefined, 7])(
    'answers 400 to the source %j, stores nothing and asks Mindbody nothing',
    async (source) => {
      signedInWith('ana@gmail.com')

      const res = await say({ status: 'yes', source, locale: 'es' })

      expect(res.status).toBe(400)
      expect(rows()).toHaveLength(0)
      expect(world.mindbody).toEqual([])
    }
  )

  it.each(['maybe', 'YES', '', undefined, true])('answers 400 to the status %j', async (status) => {
    signedInWith('ana@gmail.com')

    const res = await say({ status, source: 'signin', locale: 'es' })

    expect(res.status).toBe(400)
    expect(rows()).toHaveLength(0)
  })

  it.each(['fr', 'ES', '', undefined])('answers 400 to the locale %j', async (locale) => {
    signedInWith('ana@gmail.com')

    const res = await say({ status: 'yes', source: 'signin', locale })

    expect(res.status).toBe(400)
    expect(rows()).toHaveLength(0)
  })

  it('answers 400 to a signed-in client whose body cannot be read', async () => {
    signedInWith('ana@gmail.com')

    expect((await say('{not json')).status).toBe(400)
    expect((await say('null')).status).toBe(400)
    expect(rows()).toHaveLength(0)
  })

  it('answers 500 when the consent table is not there, and logs the client id but never the address', async () => {
    const logged = [
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'log').mockImplementation(() => {}),
    ]
    signedInWith('Ana@Gmail.com')
    consentTable.down = true

    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'server' })
    const text = logged.flatMap((spy) => spy.mock.calls.flat()).map(String).join('\n')
    expect(text).toContain('123')
    expect(text.toLowerCase()).not.toContain('ana@gmail.com')
  })

  it('answers 500 when Mindbody does not answer, and stores nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInWith('ana@gmail.com')
    world.mindbodyDown = true

    const res = await say({ status: 'yes', source: 'signin', locale: 'es' })

    expect(res.status).toBe(500)
    expect(rows()).toHaveLength(0)
  })

  it('answers 500 when the link to the client cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInWith('ana@gmail.com')
    world.profilesUnreadable = true

    expect((await say({ status: 'yes', source: 'signin', locale: 'es' })).status).toBe(500)
    expect(rows()).toHaveLength(0)
  })
})

describe('GET /api/consent', () => {
  it("answers yes when the client's latest answer is yes", async () => {
    signedInWith(' Ana@Gmail.com')
    world.tables.email_consents = [
      { email: 'ana@gmail.com', status: 'no', source: 'unsubscribe', at: '2026-11-01T10:00:00Z' },
      { email: 'ana@gmail.com', status: 'yes', source: 'signin', at: '2026-12-01T10:00:00Z' },
      { email: 'leo@gmail.com', status: 'no', source: 'portal', at: '2026-12-02T10:00:00Z' },
    ]

    const res = await read()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'yes' })
  })

  it("answers no when the client's latest answer is no", async () => {
    signedInWith('ana@gmail.com')
    world.tables.email_consents = [
      { email: 'ana@gmail.com', status: 'yes', source: 'signin', at: '2026-11-01T10:00:00Z' },
      { email: 'ana@gmail.com', status: 'no', source: 'unsubscribe', at: '2026-12-01T10:00:00Z' },
    ]

    expect(await (await read()).json()).toEqual({ status: 'no' })
  })

  it('answers null when the address never answered', async () => {
    signedInWith('ana@gmail.com')
    world.tables.email_consents = [{ email: 'leo@gmail.com', status: 'yes', source: 'signin', at: '2026-12-01T10:00:00Z' }]

    const res = await read()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: null })
  })

  it('answers 401 to a caller who is not signed in, and asks Mindbody nothing', async () => {
    const res = await read()

    expect(res.status).toBe(401)
    expect(world.mindbody).toEqual([])
  })

  it('answers 409 no_email when Mindbody has a placeholder address', async () => {
    signedInWith('editar.correo@hotmail.com')

    const res = await read()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'no_email' })
  })

  it('answers 500 when the consent table is not there, without logging the address', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInWith('ana@gmail.com')
    consentTable.down = true

    const res = await read()

    expect(res.status).toBe(500)
    expect(error.mock.calls.flat().map(String).join('\n')).not.toContain('ana@gmail.com')
  })

  it('answers 500 when the link to the client cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    signedInWith('ana@gmail.com')
    world.profilesUnreadable = true

    expect((await read()).status).toBe(500)
  })
})
