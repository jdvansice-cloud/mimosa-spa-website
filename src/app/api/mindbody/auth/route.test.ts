import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { captureLog } from '@/lib/testing/writtenLog'

// The "who are you" step of a booking: the client is looked up in Mindbody by
// email, then by phone, and created when neither finds them. The real route,
// with Mindbody replaced. Its log is read by everyone who can open the
// project: it names the client by their Mindbody id and by nothing else.

const mindbody = vi.hoisted(() => ({ searchClients: vi.fn(), addClient: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => mindbody)

import { POST } from './route'

const EMAIL = 'mariela.quintero@example.com'
const PHONE = '6612-4546'
const CLIENT = { Id: 100012345, FirstName: 'Mariela', LastName: 'Quintero', Email: EMAIL, MobilePhone: '50766124546' }
const PERSONAL = ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '6612', '4546']

let caller = 0
/** A registration, each from another address so the route's rate limit stays out of the way. */
const register = () =>
  POST(
    new NextRequest('https://mimosa.example/api/mindbody/auth', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify({
        action: 'register',
        searchText: EMAIL,
        firstName: 'Mariela',
        lastName: 'Quintero',
        email: EMAIL,
        phone: PHONE,
      }),
    })
  )

let written: () => string
const expectNothingPersonal = () => {
  for (const piece of PERSONAL) expect(written()).not.toContain(piece)
}

beforeEach(() => {
  vi.stubEnv('MINDBODY_API_KEY', 'test-key')
  vi.stubEnv('MINDBODY_SITE_ID', '-99')
  mindbody.searchClients.mockReset()
  mindbody.addClient.mockReset()
  written = captureLog()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/mindbody/auth, a registration', () => {
  it('hands back the client found by email, and logs their Mindbody id alone', async () => {
    mindbody.searchClients.mockResolvedValueOnce([CLIENT])

    const res = await register()

    expect(await res.json()).toEqual({ success: true, client: CLIENT, existingClient: true })
    expect(mindbody.searchClients).toHaveBeenCalledWith(EMAIL)
    expect(written()).toContain('Found existing client by email: 100012345')
    expectNothingPersonal()
  })

  it('hands back the client found by phone, and logs their Mindbody id alone', async () => {
    mindbody.searchClients.mockResolvedValueOnce([]).mockResolvedValueOnce([CLIENT])

    const res = await register()

    expect(await res.json()).toEqual({ success: true, client: CLIENT, existingClient: true })
    expect(mindbody.searchClients).toHaveBeenLastCalledWith(PHONE)
    expect(written()).toContain('Found existing client by phone: 100012345')
    expectNothingPersonal()
  })

  it('creates the client nobody found, and logs the new Mindbody id alone', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockResolvedValueOnce(CLIENT)

    const res = await register()

    expect(await res.json()).toEqual({ success: true, client: CLIENT })
    expect(mindbody.addClient).toHaveBeenCalledWith(
      expect.objectContaining({ FirstName: 'Mariela', LastName: 'Quintero', Email: EMAIL, MobilePhone: PHONE })
    )
    expect(written()).toContain('No existing client found, creating a new one')
    expect(written()).toContain('Client created: 100012345')
    expectNothingPersonal()
  })

  it('logs why Mindbody refused a new client, without the client', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockRejectedValueOnce(new Error('Mindbody API error: 400 - Gender is required'))

    const res = await register()

    expect(res.status).toBe(500)
    expect((await res.json()).details).toBe('Mindbody API error: 400 - Gender is required')
    expect(written()).toContain('Client creation failed:')
    expect(written()).toContain('Gender is required')
    expectNothingPersonal()
  })
})
