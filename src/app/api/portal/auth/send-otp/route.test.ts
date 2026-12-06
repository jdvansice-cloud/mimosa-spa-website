import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, world } from '@/lib/testing/portalWorld'

// The real route against a stand-in `phone_verifications` table and WhatsApp
// sender (see lib/testing/portalWorld.ts).
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/portalWorld')).watiModule)

import { POST } from './route'

const PHONE = '50766124546'
const NOW = new Date('2026-12-03T15:00:00.000Z')
const MINUTE = 60_000

const ask = (body: unknown = { phone: PHONE, clientId: 501, clientName: 'Ana Pérez' }) =>
  POST(new NextRequest('https://mimosa.example/api/portal/auth/send-otp', { method: 'POST', body: JSON.stringify(body) }))

const stored = () => world.tables.phone_verifications ?? []

beforeEach(() => {
  resetWorld()
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('POST /api/portal/auth/send-otp', () => {
  it('sends the phone six digits and keeps them for ten minutes', async () => {
    const res = await ask({ phone: '+507 6612-4546', clientId: 501, clientName: 'Ana Pérez' })

    expect(res.status).toBe(200)
    expect(world.whatsapp).toEqual([{ phone: PHONE, code: expect.stringMatching(/^\d{6}$/) }])
    expect(stored()).toEqual([
      expect.objectContaining({
        phone: PHONE,
        otp_code: world.whatsapp[0].code,
        used: false,
        expires_at: '2026-12-03T15:10:00.000Z',
      }),
    ])
  })

  // Math.random can be predicted from earlier outputs; a sign-in code must not be.
  it('does not take the code from Math.random', async () => {
    const guessable = vi.spyOn(Math, 'random')

    await ask()

    expect(world.whatsapp).toHaveLength(1)
    expect(guessable).not.toHaveBeenCalled()
  })

  it('refuses a second code within a minute of the first', async () => {
    await ask()
    vi.setSystemTime(NOW.getTime() + 30_000)

    const res = await ask()

    expect(res.status).toBe(429)
    expect(world.whatsapp).toHaveLength(1)
  })

  it('replaces the code when a new one is asked for after a minute', async () => {
    await ask()
    vi.setSystemTime(NOW.getTime() + 2 * MINUTE)

    await ask()

    expect(world.whatsapp).toHaveLength(2)
    expect(stored().map((row) => row.used)).toEqual([true, false])
  })

  // Five tries per code mean little if a new code can be had without end.
  it('sends a phone no more than five codes in an hour', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let n = 0; n < 5; n++) {
      vi.setSystemTime(NOW.getTime() + n * 2 * MINUTE)
      expect((await ask()).status).toBe(200)
    }

    vi.setSystemTime(NOW.getTime() + 12 * MINUTE)
    const sixth = await ask()

    expect(sixth.status).toBe(429)
    expect(world.whatsapp).toHaveLength(5)
    expect(stored()).toHaveLength(5)

    vi.setSystemTime(NOW.getTime() + 61 * MINUTE)
    expect((await ask()).status).toBe(200)
    expect(world.whatsapp).toHaveLength(6)
  })

  // The count is read before the code is stored, so requests made at the same
  // moment all read "none so far".
  it('sends no more than five codes when many are asked for at the same moment', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const answers = await Promise.all(Array.from({ length: 8 }, () => ask()))

    expect(world.whatsapp.length).toBeLessThanOrEqual(5)
    expect(stored().filter((row) => row.used === false).length).toBeLessThanOrEqual(5)
    expect(answers.filter((res) => res.status === 200)).toHaveLength(world.whatsapp.length)

    vi.setSystemTime(NOW.getTime() + 2 * MINUTE)
    expect((await ask()).status).toBe(429)
  })

  // The table wants every token to be different; two codes stored in the
  // same millisecond used to get the same one, and the second failed after
  // it had already cancelled the first.
  it('gives two codes stored in the same millisecond different tokens', async () => {
    await Promise.all([ask(), ask()])

    const tokens = stored().map((row) => row.token)
    expect(tokens).toHaveLength(2)
    expect(new Set(tokens).size).toBe(2)
  })

  // One phone, however the page writes it: the code is kept, counted and sent
  // under the number WhatsApp delivers to.
  it("takes eight digits and the same number with Panama's code for one phone", async () => {
    const res = await ask({ phone: '6612-4546', clientId: 501, clientName: 'Ana Pérez' })

    expect(res.status).toBe(200)
    expect(world.whatsapp).toEqual([{ phone: PHONE, code: expect.any(String) }])
    expect(stored()).toEqual([expect.objectContaining({ phone: PHONE })])

    vi.setSystemTime(NOW.getTime() + 30_000)
    expect((await ask({ phone: PHONE, clientId: 501, clientName: 'Ana Pérez' })).status).toBe(429)
  })

  it('counts the codes of each phone on their own', async () => {
    for (let n = 0; n < 5; n++) {
      vi.setSystemTime(NOW.getTime() + n * 2 * MINUTE)
      await ask()
    }

    const other = await ask({ phone: '50762223333', clientId: 502, clientName: 'Luis Mora' })

    expect(other.status).toBe(200)
  })

  it('answers 400 to a phone too short to be one, and sends nothing', async () => {
    const res = await ask({ phone: '12345', clientId: 501, clientName: 'Ana Pérez' })

    expect(res.status).toBe(400)
    expect(world.whatsapp).toEqual([])
  })

  it('leaves no usable code behind when WhatsApp does not deliver', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    world.whatsappError = 'template paused'

    const res = await ask()

    expect(res.status).toBe(500)
    expect(stored().map((row) => row.used)).toEqual([true])
  })
})
