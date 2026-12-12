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
/** A request, each from another address so the route's rate limit stays out of the way. */
const post = (body: Record<string, unknown>) =>
  POST(
    new NextRequest('https://mimosa.example/api/mindbody/auth', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${++caller}` },
      body: JSON.stringify(body),
    })
  )
/** A registration with an email, as the booking widget sends it. */
const register = () =>
  post({
    action: 'register',
    searchText: EMAIL,
    firstName: 'Mariela',
    lastName: 'Quintero',
    email: EMAIL,
    phone: PHONE,
  })
/** A registration after a WhatsApp sign-in, which asks for no email. */
const registerByPhone = () =>
  post({
    action: 'register',
    searchText: PHONE,
    searchType: 'phone',
    firstName: 'Mariela',
    lastName: 'Quintero',
    phone: PHONE,
  })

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
    const body = await res.json()
    expect(body.details).toBe('Mindbody API error: 400 - Gender is required')
    // An email was given: asking for one would not help.
    expect(body.needsEmail).toBeUndefined()
    expect(written()).toContain('Client creation failed:')
    expect(written()).toContain('Gender is required')
    expectNothingPersonal()
  })
})

describe('POST /api/mindbody/auth, a registration without an email', () => {
  const CLIENT_NO_EMAIL = { ...CLIENT, Email: null }

  it('looks the client up by phone alone and hands back the one found', async () => {
    mindbody.searchClients.mockResolvedValueOnce([CLIENT_NO_EMAIL])

    const res = await registerByPhone()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, client: CLIENT_NO_EMAIL, existingClient: true })
    expect(mindbody.searchClients).toHaveBeenCalledTimes(1)
    expect(mindbody.searchClients).toHaveBeenCalledWith(PHONE)
    expect(mindbody.addClient).not.toHaveBeenCalled()
    expectNothingPersonal()
  })

  it('creates the client nobody found without an Email field', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockResolvedValueOnce(CLIENT_NO_EMAIL)

    const res = await registerByPhone()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, client: CLIENT_NO_EMAIL })
    expect(mindbody.searchClients).toHaveBeenCalledTimes(1)
    expect(mindbody.searchClients).toHaveBeenCalledWith(PHONE)
    const sent = mindbody.addClient.mock.calls[0][0]
    expect(sent).toMatchObject({ FirstName: 'Mariela', LastName: 'Quintero', MobilePhone: PHONE })
    expect(sent).not.toHaveProperty('Email')
    expectNothingPersonal()
  })

  // The page asks for the email and the client goes on: an ordinary answer
  // (owner, Dec 11 2026), so a 400 and an info line, never a 500 or an error line.
  it('says an email is needed when Mindbody refuses the client without one', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockRejectedValueOnce(new Error('Mindbody API error: 400 - Email is required'))

    const res = await registerByPhone()

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'No pudimos completar el registro. Por favor, intenta nuevamente.',
      details: 'Mindbody API error: 400 - Email is required',
      needsEmail: true,
    })
    expect(console.error).not.toHaveBeenCalled()
    expect(written()).toContain('the page asks for it')
    expectNothingPersonal()
  })

  it('answers Mindbody\'s own "required: Email" refusal the same way', async () => {
    const live = 'Mindbody API error: 400 - {"Error":{"Message":"The following are required: Email","Code":"MissingRequiredFields","ReasonCode":null}}'
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockRejectedValueOnce(new Error(live))

    const res = await registerByPhone()

    expect(res.status).toBe(400)
    expect((await res.json()).needsEmail).toBe(true)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('still refuses a registration without a phone', async () => {
    const res = await post({ action: 'register', searchText: EMAIL, firstName: 'Mariela', lastName: 'Quintero', email: EMAIL })

    expect(res.status).toBe(400)
    expect(mindbody.searchClients).not.toHaveBeenCalled()
    expect(mindbody.addClient).not.toHaveBeenCalled()
  })

  it('still refuses an email that is not one, as before', async () => {
    const res = await post({
      action: 'register',
      searchText: 'mariela-at-example',
      firstName: 'Mariela',
      lastName: 'Quintero',
      email: 'mariela-at-example',
      phone: PHONE,
    })

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Por favor, ingresa un correo electrónico válido.')
    expect(mindbody.searchClients).not.toHaveBeenCalled()
    expect(mindbody.addClient).not.toHaveBeenCalled()
  })

  // A landline, or a number missing a digit, cannot take the WhatsApp code:
  // created without an email, the client could never sign in, and every new
  // try would find that record again with nothing to send a code to.
  it('asks for an email, before looking anyone up, when the phone cannot take WhatsApp', async () => {
    const res = await post({
      action: 'register',
      searchText: '5072701234',
      searchType: 'phone',
      firstName: 'Mariela',
      lastName: 'Quintero',
      phone: '5072701234',
    })

    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ needsEmail: true })
    expect(mindbody.searchClients).not.toHaveBeenCalled()
    expect(mindbody.addClient).not.toHaveBeenCalled()
  })

  it('registers a phone that cannot take WhatsApp when an email comes with it, as before', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockResolvedValueOnce(CLIENT)

    const res = await post({
      action: 'register',
      searchText: EMAIL,
      firstName: 'Mariela',
      lastName: 'Quintero',
      email: EMAIL,
      phone: '5072701234',
    })

    expect(res.status).toBe(200)
    expect(mindbody.addClient).toHaveBeenCalledWith(expect.objectContaining({ Email: EMAIL, MobilePhone: '5072701234' }))
  })

  // An outage, or a refusal over another field, is not "we need your email":
  // the page shows the route's own error instead.
  it('does not ask for an email when Mindbody refused for another reason', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockRejectedValueOnce(new Error('Mindbody API: request timed out'))

    const res = await registerByPhone()

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('No pudimos completar el registro. Por favor, intenta nuevamente.')
    expect(body.needsEmail).toBeUndefined()
  })

  it('asks for an email when Mindbody says so in Spanish too', async () => {
    mindbody.searchClients.mockResolvedValue([])
    mindbody.addClient.mockRejectedValueOnce(new Error('Mindbody API error: 400 - El correo es obligatorio'))

    const res = await registerByPhone()

    expect((await res.json()).needsEmail).toBe(true)
  })
})
