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

  // The owner's rule for the server log: a client by their Mindbody id only.
  it("logs WhatsApp's refusal with WATI's reason and the Mindbody id, without the number", async () => {
    const errored = vi.spyOn(console, 'error').mockImplementation(() => {})
    // WATI's text for an error may repeat the number it was sent.
    world.whatsappError = `HTTP 400: Invalid WhatsApp number ${PHONE} (66124546)`

    await ask()

    const lines = errored.mock.calls.map((call: unknown[]) => call.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Failed to send WhatsApp OTP')
    expect(lines[0]).toContain('501')
    expect(lines[0]).toContain('HTTP 400: Invalid WhatsApp number')
    expect(lines[0]).not.toContain(PHONE)
    expect(lines[0]).not.toContain('66124546')
    expect(lines[0]).not.toContain('Ana')
  })

  // The page shows the visitor whatever this route answers.
  it('tells the visitor that the code was not sent, without the technical reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    world.whatsappError = 'template paused'

    const res = await ask()

    expect(await res.json()).toEqual({
      error: 'No pudimos enviar el código por WhatsApp. Intenta de nuevo en unos minutos o usa tu correo.',
    })
  })

  // Seen in the live log in the first week of Dec 2026: an account whose phone
  // had seven digits asked for its code and was answered, with a 500,
  // "Error al enviar código por WhatsApp: placeholder phone".
  describe('for a number no WhatsApp message can be sent to', () => {
    const SEVEN_DIGITS = '5076612454'
    const askFor = (phone: string) => ask({ phone, clientId: 501, clientName: 'Ana Pérez' })
    let warned: ReturnType<typeof vi.spyOn>
    let errored: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      errored = vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it.each([
      ['a Panamanian mobile with a digit missing', SEVEN_DIGITS],
      ['the number the desks type for a client with no phone', '50760000000'],
      ['a number of one repeated digit', '50766666666'],
    ])('tells the visitor in plain words what to do: %s', async (_what, phone) => {
      const res = await askFor(phone)

      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({
        error:
          'Ese número no puede recibir el código por WhatsApp. Revisa que esté completo (un celular de Panamá tiene 8 dígitos) o usa tu correo.',
      })
    })

    it('stores no code and sends nothing, so it uses up none of the codes the phone may ask for', async () => {
      await askFor(SEVEN_DIGITS)

      expect(stored()).toEqual([])
      expect(world.whatsapp).toEqual([])
    })

    // The owner's rule for the server log: a client by their Mindbody id only.
    it('leaves one line in the log, with the Mindbody id and without the number', async () => {
      await askFor(SEVEN_DIGITS)

      const lines = [...warned.mock.calls, ...errored.mock.calls].map((call: unknown[]) => call.join(' '))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('501')
      expect(lines[0]).not.toContain(SEVEN_DIGITS)
      expect(errored).not.toHaveBeenCalled()
    })
  })
})
