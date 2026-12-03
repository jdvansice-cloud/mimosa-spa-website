import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { account, profileOf, resetWorld, signInAs, world } from '@/lib/testing/portalWorld'

// The real route, code check and link check, against a stand-in session,
// Supabase accounts, database and Mindbody (see lib/testing/portalWorld.ts).
vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/portalWorld')).mindbodyModule)

import { POST } from './route'

const NOW = new Date('2026-12-03T15:00:00.000Z')
const CODE = '482913'
const REFUSED = { error: 'No pudimos confirmar que esta cuenta te pertenece. Prueba con el otro método de verificación o escríbenos por WhatsApp.' }

// Client 501 is Ana (ana@example.com, 50766124546), from the stand-in.
const ANA_PHONE = '50766124546'
// Mallory holds her own phone and her own client, 502.
const MALLORY_PHONE = '50762223333'
// Rosa has no email in Mindbody: client 505.
const ROSA_PHONE = '50761112222'
const ROSA_ACCOUNT = 'phone.50761112222@auth.mimosaspa.app'
const ANA_ACCOUNT = 'phone.50766124546@auth.mimosaspa.app'
const MALLORY_ACCOUNT = 'phone.50762223333@auth.mimosaspa.app'

const verify = (body: unknown) =>
  POST(
    new NextRequest('https://mimosa.example/api/portal/auth/verify-otp', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )

/** What send-otp leaves behind: a live code for the phone. */
function codeSentTo(phone: string, code = CODE) {
  const row = {
    id: `code-${phone}`,
    phone,
    otp_code: code,
    used: false,
    attempts: 0,
    created_at: new Date(NOW.getTime() - 60_000).toISOString(),
    expires_at: new Date(NOW.getTime() + 9 * 60_000).toISOString(),
  }
  ;(world.tables.phone_verifications ??= []).push(row)
  return row
}

const links = () => world.tables.linked_accounts ?? []
const accountOf = (email: string) => world.accounts.find((a) => a.email === email)

beforeEach(() => {
  resetWorld()
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  world.clients['502'] = { FirstName: 'Mallory', LastName: 'Ruiz', Email: 'mallory@example.com', MobilePhone: MALLORY_PHONE }
  world.clients['505'] = { FirstName: 'Rosa', LastName: 'Díaz', Email: null, MobilePhone: ROSA_PHONE }
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('POST /api/portal/auth/verify-otp: the code', () => {
  it.each([
    ['no phone', { otp_code: CODE, clientId: 505 }],
    ['a code that is not six digits', { phone: ROSA_PHONE, otp_code: '48291a', clientId: 505 }],
    ['no client', { phone: ROSA_PHONE, otp_code: CODE }],
    ['a client id that is not a number', { phone: ROSA_PHONE, otp_code: CODE, clientId: '505abc' }],
    ['a body that cannot be read', '{not json'],
  ])('answers 400 to %s, without spending the code or asking Mindbody', async (_what, body) => {
    const code = codeSentTo(ROSA_PHONE)

    const res = await verify(body)

    expect(res.status).toBe(400)
    expect(code).toMatchObject({ used: false, attempts: 0 })
    expect(world.mindbody).toEqual([])
  })

  it('answers 401 to a wrong code, and asks Mindbody nothing', async () => {
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: '000000', clientId: 505 })

    expect(res.status).toBe(401)
    expect(world.mindbody).toEqual([])
    expect(world.accounts).toEqual([])
  })

  it('stops taking tries at the fifth wrong code: the right one no longer signs in', async () => {
    codeSentTo(ROSA_PHONE)

    for (const guess of ['000001', '000002', '000003', '000004']) {
      expect((await verify({ phone: ROSA_PHONE, otp_code: guess, clientId: 505 })).status).toBe(401)
    }
    expect((await verify({ phone: ROSA_PHONE, otp_code: '000005', clientId: 505 })).status).toBe(429)

    const late = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })
    expect(late.status).toBe(401)
    expect(await late.json()).not.toHaveProperty('token_hash')
    expect(world.mindbody).toEqual([])
  })

  it('takes a code only once', async () => {
    codeSentTo(ROSA_PHONE)

    expect((await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })).status).toBe(200)
    expect((await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })).status).toBe(401)
  })
})

describe('POST /api/portal/auth/verify-otp: whose client', () => {
  // The takeover: a code on your own phone, and somebody else's client id.
  it("refuses a caller whose phone is not the client's, and signs nobody in", async () => {
    const ana = account('ana@example.com')
    codeSentTo(MALLORY_PHONE)

    const res = await verify({ phone: MALLORY_PHONE, otp_code: CODE, clientId: 501, clientName: 'Ana Pérez' })

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(REFUSED)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: null })
    expect(links()).toEqual([])
    expect(world.accounts).toEqual([ana])
    expect(world.mindbody).toEqual(['client 501'])
  })

  // The takeover that reached the admin panel: a code on your own phone, your
  // own client, and an administrator's email in the request.
  it.each(['admin', 'mobile_manager'])(
    "never hands out a session for the account of an email in the request whose role is %s",
    async (role) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const owner = account('owner@example.com', { role })
      codeSentTo(MALLORY_PHONE)

      const res = await verify({ phone: MALLORY_PHONE, otp_code: CODE, clientId: 502, email: 'owner@example.com' })

      expect(await res.json()).toMatchObject({ token_hash: `magic:${MALLORY_ACCOUNT}`, session_email: MALLORY_ACCOUNT })
      expect(profileOf(owner)).toMatchObject({ mindbody_client_id: null, role })
      expect(owner.user_metadata).toEqual({})
    }
  )

  // Whatever account a code would open, it is never one with a role above `user`.
  it.each(['admin', 'mobile_manager'])('refuses to open an account whose role is %s', async (role) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const promoted = account(ROSA_ACCOUNT, { role })
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(403)
    expect(await res.json()).not.toHaveProperty('token_hash')
    expect(profileOf(promoted)).toMatchObject({ mindbody_client_id: null, role })
  })

  it('signs in a client who has no email in Mindbody, into the account of their phone', async () => {
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, token_hash: `magic:${ROSA_ACCOUNT}`, session_email: ROSA_ACCOUNT })
    const rosa = accountOf(ROSA_ACCOUNT)!
    expect(rosa.email_confirmed_at).not.toBeNull()
    expect(profileOf(rosa)).toMatchObject({ mindbody_client_id: 505, full_name: 'Rosa Díaz', role: 'user' })
    expect(links()).toEqual([
      expect.objectContaining({
        credential: ROSA_PHONE,
        credential_type: 'phone',
        mindbody_client_id: 505,
        client_name: 'Rosa Díaz',
        verified_at: NOW.toISOString(),
      }),
    ])
  })

  it('signs a returning client into the account they already have', async () => {
    const rosa = account(ROSA_ACCOUNT)
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(world.accounts).toEqual([rosa])
    expect(profileOf(rosa)).toMatchObject({ mindbody_client_id: 505 })
  })

  it("records Mindbody's name for the client, not the one in the request", async () => {
    codeSentTo(ROSA_PHONE)

    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505, clientName: 'Dueña del Spa' })

    expect(profileOf(accountOf(ROSA_ACCOUNT)!)).toMatchObject({ full_name: 'Rosa Díaz' })
    expect(links()[0]).toMatchObject({ client_name: 'Rosa Díaz' })
  })

  it.each([
    ['as the front desk typed it, without the country code', { MobilePhone: '6111-2222' }],
    ['as the home phone', { MobilePhone: null, HomePhone: '+507 6111-2222' }],
  ])('finds the phone on a record that has it %s', async (_how, phones) => {
    Object.assign(world.clients['505'], phones)
    codeSentTo(ROSA_PHONE)

    expect((await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })).status).toBe(200)
  })

  // A mother and a daughter on one phone: the page shows both, the caller picks.
  it('lets a caller choose between two clients that share their phone', async () => {
    world.clients['506'] = { FirstName: 'Lía', LastName: 'Díaz', Email: null, MobilePhone: ROSA_PHONE }
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 506 })

    expect(res.status).toBe(200)
    expect(profileOf(accountOf(ROSA_ACCOUNT)!)).toMatchObject({ mindbody_client_id: 506, full_name: 'Lía Díaz' })
  })

  // The code is kept under the number it was delivered to, with the country
  // code; a page that sends the eight digits alone means the same phone.
  it("takes a phone written without Panama's code for the same phone", async () => {
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: '6111-2222', otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ token_hash: `magic:${ROSA_ACCOUNT}`, session_email: ROSA_ACCOUNT })
  })

  // A number nobody has to hold: Ana's, with a digit in front. It got its own
  // codes and its own tries, and used to pass for the phone on her record.
  it.each(['950766124546', '150766124546', '50750766124546'])(
    "refuses the right code of %s, a number that only ends like the client's phone",
    async (almost) => {
      codeSentTo(almost)

      const res = await verify({ phone: almost, otp_code: CODE, clientId: 501 })

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(REFUSED)
      expect(world.accounts).toEqual([])
      expect(links()).toEqual([])
    }
  )

  it('asks Mindbody once for a sign-in', async () => {
    codeSentTo(ROSA_PHONE)

    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(world.mindbody).toEqual(['client 505'])
  })

  it('answers 502 and signs nobody in when Mindbody does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    world.mindbodyDown = true
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(502)
    expect(await res.json()).not.toHaveProperty('token_hash')
    expect(world.accounts).toEqual([])
  })

})

// The owner's decision (2026-12-03): a WhatsApp code signs in the phone's own
// account, always. The account of an email is opened only by a code that
// Supabase sent to that email.
describe("POST /api/portal/auth/verify-otp: whose account", () => {
  // The takeover: a code on your own phone, your own client, and somebody
  // else's email in the request. It used to sign the caller in as that person.
  it("never signs in the account of an email the request names: the caller gets their own phone's account", async () => {
    const ana = account('ana@example.com')
    profileOf(ana)!.mindbody_client_id = 501
    codeSentTo(MALLORY_PHONE)

    const res = await verify({ phone: MALLORY_PHONE, otp_code: CODE, clientId: 502, email: 'ana@example.com' })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ token_hash: `magic:${MALLORY_ACCOUNT}`, session_email: MALLORY_ACCOUNT, clientId: 502 })
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 501, full_name: '' })
    expect(ana.user_metadata).toEqual({})
    expect(profileOf(accountOf(MALLORY_ACCOUNT)!)).toMatchObject({ mindbody_client_id: 502, full_name: 'Mallory Ruiz' })
  })

  it("signs a client who has an email in Mindbody into the account of their phone, not the email's", async () => {
    const byEmail = account('ana@example.com')
    codeSentTo(ANA_PHONE)

    const res = await verify({ phone: ANA_PHONE, otp_code: CODE, clientId: 501 })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ token_hash: `magic:${ANA_ACCOUNT}`, session_email: ANA_ACCOUNT, clientId: 501 })
    expect(profileOf(accountOf(ANA_ACCOUNT)!)).toMatchObject({ mindbody_client_id: 501, full_name: 'Ana Pérez', role: 'user' })
    expect(profileOf(byEmail)).toMatchObject({ mindbody_client_id: null })
  })

  // Anyone can sign up at Supabase with a phone's address and a password of
  // their own, before the phone's owner ever signs in. Once the owner's first
  // sign-in confirmed that account, it would answer to the stranger's password.
  it("takes the password off an account at the phone's address that somebody else made, before it hands out a session", async () => {
    const planted = account(ROSA_ACCOUNT, { confirmed: false })
    world.passwords[planted.id] = 'known-to-a-stranger'
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(world.passwords[planted.id]).not.toBe('known-to-a-stranger')
    expect(world.passwords[planted.id].length).toBeGreaterThanOrEqual(32)
    expect(planted.email_confirmed_at).not.toBeNull()
    // The token it hands out was made after the password changed, so it still works.
    expect(world.liveTokens).toContain((await res.json()).token_hash)
  })

  // Planted before this check existed, and confirmed since by its owner's own sign-in.
  it('does the same for an account that was planted and is confirmed by now', async () => {
    const planted = account(ROSA_ACCOUNT)
    world.passwords[planted.id] = 'known-to-a-stranger'
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(world.passwords[planted.id]).not.toBe('known-to-a-stranger')
    expect(world.liveTokens).toContain((await res.json()).token_hash)
  })

  // A new password ends the account's other sessions: once, not at every sign-in.
  it('replaces the password of an account once, not at every sign-in', async () => {
    const rosa = account(ROSA_ACCOUNT)
    codeSentTo(ROSA_PHONE)
    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })
    const first = world.passwords[rosa.id]

    world.tables.phone_verifications = []
    codeSentTo(ROSA_PHONE)
    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(200)
    expect(first).toBeDefined()
    expect(world.passwords[rosa.id]).toBe(first)
  })

  it('gives an account it makes itself no password at all, the first time or later', async () => {
    codeSentTo(ROSA_PHONE)
    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })
    world.tables.phone_verifications = []
    codeSentTo(ROSA_PHONE)
    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(world.passwords[accountOf(ROSA_ACCOUNT)!.id]).toBeUndefined()
  })

  it('gives every account a password of its own', async () => {
    const rosa = account(ROSA_ACCOUNT)
    const ana = account(ANA_ACCOUNT)
    codeSentTo(ROSA_PHONE)
    codeSentTo(ANA_PHONE)

    await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })
    await verify({ phone: ANA_PHONE, otp_code: CODE, clientId: 501 })

    expect(world.passwords[rosa.id]).not.toBe(world.passwords[ana.id])
  })

  it('signs nobody in when that password cannot be replaced', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const planted = account(ROSA_ACCOUNT, { confirmed: false })
    world.passwords[planted.id] = 'known-to-a-stranger'
    world.accountUpdateError = 'Database error updating user'
    codeSentTo(ROSA_PHONE)

    const res = await verify({ phone: ROSA_PHONE, otp_code: CODE, clientId: 505 })

    expect(res.status).toBe(500)
    expect(await res.json()).not.toHaveProperty('token_hash')
    expect(profileOf(planted)).toMatchObject({ mindbody_client_id: null })
  })
})

// The second step of claiming an existing client with a new email and phone:
// the email code already made the session, this code only proves the phone.
describe('POST /api/portal/auth/verify-otp: keeping the session', () => {
  const NEW_PHONE = '50769998888'

  it('answers 401 with no session, without spending the code', async () => {
    const code = codeSentTo(ANA_PHONE)

    const res = await verify({ phone: ANA_PHONE, otp_code: CODE, clientId: 501, keepSession: true })

    expect(res.status).toBe(401)
    expect(code).toMatchObject({ used: false, attempts: 0 })
    expect(world.mindbody).toEqual([])
  })

  it('answers 401 to a session opened with a password, without spending the code', async () => {
    signInAs(account('ana@example.com'))
    world.sessionOpenedWith = [{ method: 'password', timestamp: 1764774000 }]
    const code = codeSentTo(ANA_PHONE)

    const res = await verify({ phone: ANA_PHONE, otp_code: CODE, clientId: 501, keepSession: true })

    expect(res.status).toBe(401)
    expect(code).toMatchObject({ used: false, attempts: 0 })
    expect(world.mindbody).toEqual([])
  })

  it("links the signed-in account when the phone is the client's, and hands out no new session", async () => {
    const claimant = account('ana.nueva@example.com')
    signInAs(claimant)
    codeSentTo(ANA_PHONE)

    const res = await verify({ phone: ANA_PHONE, otp_code: CODE, clientId: 501, keepSession: true })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, linked: true, clientId: 501, clientName: 'Ana Pérez' })
    expect(profileOf(claimant)).toMatchObject({ mindbody_client_id: 501, full_name: 'Ana Pérez' })
    expect(links()).toEqual([expect.objectContaining({ credential: ANA_PHONE, credential_type: 'phone', mindbody_client_id: 501 })])
    expect(world.accounts).toEqual([claimant])
    expect(world.mindbody).toEqual(['client 501'])
  })

  it("links the signed-in account when its email is the client's and the phone is a new one", async () => {
    const ana = account('ana@example.com')
    signInAs(ana)
    codeSentTo(NEW_PHONE)

    const res = await verify({ phone: NEW_PHONE, otp_code: CODE, clientId: 501, keepSession: true })

    expect(res.status).toBe(200)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: 501 })
    expect(links()).toEqual([expect.objectContaining({ credential: NEW_PHONE, credential_type: 'phone', mindbody_client_id: 501 })])
  })

  it("refuses when neither the phone nor the session's email is on the client's record", async () => {
    const mallory = account('mallory@example.com')
    signInAs(mallory)
    codeSentTo(MALLORY_PHONE)

    const res = await verify({ phone: MALLORY_PHONE, otp_code: CODE, clientId: 501, keepSession: true, email: 'ana@example.com' })

    expect(res.status).toBe(403)
    expect(profileOf(mallory)).toMatchObject({ mindbody_client_id: null })
    expect(links()).toEqual([])
  })

  it('still wants the right code', async () => {
    const ana = account('ana@example.com')
    signInAs(ana)
    codeSentTo(NEW_PHONE)

    const res = await verify({ phone: NEW_PHONE, otp_code: '000000', clientId: 501, keepSession: true })

    expect(res.status).toBe(401)
    expect(profileOf(ana)).toMatchObject({ mindbody_client_id: null })
    expect(world.mindbody).toEqual([])
  })
})
