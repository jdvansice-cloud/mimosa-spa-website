import { describe, it, expect, vi, afterEach } from 'vitest'
import { captureLog } from '@/lib/testing/writtenLog'

// What the Mindbody helper writes to the server log. Everyone who can open
// the project's logs reads it, so it carries what a diagnosis needs (method,
// path, status, time, Mindbody ids) and nothing that says who the customer is.
// The real helper, with only the network replaced.

const EMAIL = 'mariela.quintero@example.com'
const PHONE = '50766124546'
const CLIENT = {
  Id: '100012345',
  UniqueId: 100012345,
  FirstName: 'Mariela',
  LastName: 'Quintero',
  Email: EMAIL,
  MobilePhone: PHONE,
  BirthDate: '1988-04-12T00:00:00',
  AddressLine1: 'Calle 50, PH Mar Azul',
}
/** Nothing of the customer above: neither whole nor in the form a URL gives it. */
const PERSONAL = ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '66124546', '1988-04-12', 'Mar Azul']

type Answer = { status?: number; body: unknown } | Error

interface Sent {
  method: string
  url: string
  body: unknown
}

/** The helper, freshly loaded, with Mindbody answering `answers` in order. */
async function mindbodyAnswering(answers: Answer[]) {
  vi.stubEnv('MINDBODY_API_KEY', 'test-key')
  vi.stubEnv('MINDBODY_SITE_ID', '-99')
  vi.stubEnv('MINDBODY_API_URL', 'https://mindbody.test/public/v6')
  vi.resetModules()
  const sent: Sent[] = []
  const queue = [...answers]
  global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/usertoken/issue')) return Response.json({ AccessToken: 'token' })
    sent.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const answer = queue.shift()
    if (!answer) throw new Error(`Mindbody was asked more than the test answers: ${url}`)
    if (answer instanceof Error) throw answer
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }) as unknown as typeof fetch
  const written = captureLog()
  return { mindbody: await import('./mindbody'), sent, written }
}

function expectNothingPersonal(written: string) {
  for (const piece of PERSONAL) expect(written).not.toContain(piece)
}

const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('what a Mindbody request writes to the log', () => {
  it('sends a search by email whole, and logs the method, the path, the status and the time without the address', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ body: { Clients: [CLIENT] } }])

    const found = await mindbody.searchClients(EMAIL)

    expect(found).toEqual([CLIENT])
    expect(sent[0].url).toBe('https://mindbody.test/public/v6/client/clients?searchText=mariela.quintero%40example.com')
    expect(written()).toMatch(/Mindbody API request: GET \/client\/clients\?searchText=\[not logged\] → 200 in \d+ ms/)
    expectNothingPersonal(written())
  })

  it('logs a search by phone without the number', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ body: { Clients: [] } }])

    await mindbody.searchClients(PHONE)

    expect(sent[0].url).toContain(`searchText=${PHONE}`)
    expect(written()).toContain('GET /client/clients?searchText=[not logged]')
    expectNothingPersonal(written())
  })

  it('keeps Mindbody ids, dates and paging readable in the logged query', async () => {
    const { mindbody, written } = await mindbodyAnswering([{ body: { Visits: [] } }, { body: { Appointments: [] } }])

    await mindbody.getClientVisits({ clientId: '100012345', startDate: '2026-12-01', limit: 50 })
    await mindbody.getStaffAppointments({ locationId: 1, startDate: '2026-12-08', endDate: '2026-12-09', staffIds: [7, 9] })

    expect(written()).toContain(
      'GET /client/clientvisits?request.clientId=100012345&request.startDate=2026-12-01&request.limit=50 → 200'
    )
    expect(written()).toContain(
      'GET /appointment/staffappointments?locationIds=1&startDate=2026-12-08&endDate=2026-12-09&limit=200&offset=0&staffIds=7&staffIds=9 → 200'
    )
  })

  it('does not log the value of a parameter it does not know', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ body: {} }])

    await mindbody.mindbodyRequest('/client/clients', { params: { firstName: 'Mariela', limit: 5 } })

    expect(sent[0].url).toContain('firstName=Mariela')
    expect(written()).toContain('GET /client/clients?firstName=[not logged]&limit=5 → 200')
    expectNothingPersonal(written())
  })

  it('says for each attempt the status Mindbody answered', async () => {
    vi.useFakeTimers()
    const { mindbody, written } = await mindbodyAnswering([{ status: 500, body: { Error: 'down' } }, { body: { Clients: [] } }])

    const search = mindbody.searchClients(EMAIL)
    await vi.advanceTimersByTimeAsync(1500)
    await search

    expect(written()).toMatch(/GET \/client\/clients\?searchText=\[not logged\] → 500 in \d+ ms\n/)
    expect(written()).toMatch(/GET \/client\/clients\?searchText=\[not logged\] → 200 in \d+ ms \(attempt 2\)/)
    expectNothingPersonal(written())
  })

  it('logs a request Mindbody never answered with its method and path, and throws what it threw before', async () => {
    const { mindbody, written } = await mindbodyAnswering([new TypeError('fetch failed')])

    await expect(mindbody.searchClients(EMAIL)).rejects.toThrow('fetch failed')

    expect(written()).toMatch(
      /Mindbody API request: GET \/client\/clients\?searchText=\[not logged\] → no answer after \d+ ms: fetch failed/
    )
    expectNothingPersonal(written())
  })
})

describe('what creating a client writes to the log', () => {
  const NEW_CLIENT = { FirstName: 'Mariela', LastName: 'Quintero', Email: EMAIL, MobilePhone: PHONE }

  it('sends the whole client, hands back the whole record, and logs the names of the fields and the new id', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ body: { Client: CLIENT } }])

    const created = await mindbody.addClient(NEW_CLIENT)

    expect(created).toEqual(CLIENT)
    expect(sent[0]).toEqual({
      method: 'POST',
      url: 'https://mindbody.test/public/v6/client/addclient',
      body: { ...NEW_CLIENT, AddressLine1: 'Panamá', ReferredBy: 'Website', Gender: 'Female' },
    })
    expect(written()).toContain(
      'addClient - Sending to Mindbody: fields FirstName, LastName, Email, MobilePhone, AddressLine1, ReferredBy, Gender'
    )
    expect(written()).toContain('addClient - Mindbody response: client 100012345')
    expect(written()).toMatch(/POST \/client\/addclient → 200 in \d+ ms/)
    expectNothingPersonal(written())
  })

  it('logs a refusal with its status and the names of the fields sent, and throws what it threw before', async () => {
    const refusal = { Error: { Message: 'Duplicate client detected', Code: 'InvalidClientCreation' } }
    const { mindbody, written } = await mindbodyAnswering([{ status: 400, body: refusal }])

    await expect(mindbody.addClient(NEW_CLIENT)).rejects.toThrow(`Mindbody API error: 400 - ${JSON.stringify(refusal)}`)

    expect(written()).toMatch(/POST \/client\/addclient → 400 in \d+ ms/)
    expect(written()).toContain('Duplicate client detected')
    expect(written()).toContain('"MobilePhone":"[not logged]"')
    expectNothingPersonal(written())
  })

  // Mindbody wants an email for every new client; the WhatsApp sign-in sends
  // none and asks for it when Mindbody says so. That answer is the sign-in
  // working, not a failure: an info line, never an error line.
  const WANTS_EMAIL = { Error: { Message: 'The following are required: Email', Code: 'MissingRequiredFields', ReasonCode: null } }
  const NO_EMAIL_CLIENT = { FirstName: 'Mariela', LastName: 'Quintero', MobilePhone: PHONE }

  it('writes "an email is required" for a client sent without one as an info line, and throws what it threw before', async () => {
    const { mindbody, written } = await mindbodyAnswering([{ status: 400, body: WANTS_EMAIL }])

    await expect(mindbody.addClient(NO_EMAIL_CLIENT)).rejects.toThrow(`Mindbody API error: 400 - ${JSON.stringify(WANTS_EMAIL)}`)

    expect(console.error).not.toHaveBeenCalled()
    expect(written()).toMatch(/POST \/client\/addclient → 400 in \d+ ms/)
    expect(written()).toContain('MissingRequiredFields')
    expectNothingPersonal(written())
  })

  it('still writes an error line when Mindbody wants another field from a client sent without an email', async () => {
    const wantsBirthDate = { Error: { Message: 'The following are required: BirthDate', Code: 'MissingRequiredFields', ReasonCode: null } }
    const { mindbody } = await mindbodyAnswering([{ status: 400, body: wantsBirthDate }])

    await expect(mindbody.addClient(NO_EMAIL_CLIENT)).rejects.toThrow('Mindbody API error: 400')

    expect(console.error).toHaveBeenCalled()
  })

  it('still writes an error line when a client sent with an email is refused over the email', async () => {
    const { mindbody } = await mindbodyAnswering([{ status: 400, body: WANTS_EMAIL }])

    await expect(mindbody.addClient(NEW_CLIENT)).rejects.toThrow('Mindbody API error: 400')

    expect(console.error).toHaveBeenCalled()
  })

  it('logs an answer that holds no client by the names of its fields', async () => {
    const { mindbody, written } = await mindbodyAnswering([{ body: { Clients: [CLIENT] } }])

    await expect(mindbody.addClient(NEW_CLIENT)).rejects.toThrow('Mindbody API did not return a client')

    expect(written()).toContain('Mindbody addClient - No client in response: fields Clients')
    expectNothingPersonal(written())
  })
})

describe('what changing a client writes to the log', () => {
  it('logs a refused profile update with the client id and nothing of the profile', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ status: 400, body: { Error: { Message: 'Invalid email' } } }])

    await expect(
      mindbody.updateClient({
        Id: '100012345',
        FirstName: 'Mariela',
        Email: EMAIL,
        BirthDate: '1988-04-12',
        CustomClientFields: [{ Id: 2, Value: '8-765-4321' }],
      })
    ).rejects.toThrow('Mindbody API error: 400')

    expect(sent[0].body).toMatchObject({ Client: { Email: EMAIL, CustomClientFields: [{ Id: 2, Value: '8-765-4321' }] } })
    expect(written()).toContain('"Id":"100012345"')
    expect(written()).toContain('"CustomClientFields":[{"Id":2,"Value":"[not logged]"}]')
    expect(written()).not.toContain('8-765-4321')
    expectNothingPersonal(written())
  })
})

describe('what booking an appointment writes to the log', () => {
  const NOTE = 'Reservado en línea | alérgica a las nueces | Gift card: MO000023'
  const REQUEST = {
    ClientId: '100012345',
    LocationId: 1,
    StaffId: 7,
    SessionTypeId: 31,
    StartDateTime: '2026-12-10T10:00:00',
    Notes: NOTE,
    StaffRequested: true,
  }
  const APPOINTMENT = {
    Id: 555001,
    ClientId: '100012345',
    LocationId: 1,
    StaffId: 7,
    SessionTypeId: 31,
    StartDateTime: '2026-12-10T10:00:00',
    EndDateTime: '2026-12-10T11:00:00',
    Status: 'Booked',
    Notes: NOTE,
    Staff: { Id: 7, FirstName: 'Laura', LastName: 'Batista' },
    Client: CLIENT,
  }

  it('sends the note, hands back the whole appointment, and logs the ids and the times alone', async () => {
    const { mindbody, sent, written } = await mindbodyAnswering([{ body: { Appointment: APPOINTMENT } }])

    const booked = await mindbody.addAppointment(REQUEST)

    expect(booked).toEqual(APPOINTMENT)
    expect(sent[0].body).toMatchObject({ ClientId: '100012345', Notes: NOTE, StaffRequested: true })
    expect(written()).toContain('"ClientId":"100012345"')
    expect(written()).toContain('"SessionTypeId":31')
    expect(written()).toContain('"StartDateTime":"2026-12-10T10:00:00"')
    expect(written()).toContain('"Notes":"[not logged]"')
    expect(written()).toContain('"Id":555001')
    expect(written()).toContain('"EndDateTime":"2026-12-10T11:00:00"')
    expect(written()).toContain('"Status":"Booked"')
    expect(written()).not.toContain('nueces')
    expect(written()).not.toContain('MO000023')
    expect(written()).not.toContain('Batista')
    expectNothingPersonal(written())
  })

  it('logs an answer that holds no appointment by the names of its fields', async () => {
    const { mindbody, written } = await mindbodyAnswering([{ body: { Appointment: { Client: CLIENT } } }])

    await expect(mindbody.addAppointment(REQUEST)).rejects.toThrow('Mindbody API did not return a valid appointment')

    expect(written()).toContain('Mindbody API did not return a valid appointment: fields Appointment')
    expectNothingPersonal(written())
  })
})

describe('what a refused sale writes to the log', () => {
  it('keeps the ids and the amounts of the cart, which say what Mindbody refused', async () => {
    const { mindbody, written } = await mindbodyAnswering([{ status: 400, body: { Error: { Message: 'Payment total mismatch' } } }])

    await expect(
      mindbody.checkoutShoppingCart({
        clientId: '100012345',
        locationId: 2,
        items: [{ type: 'Service', metadataId: 10231, appointmentIds: [555001], discountAmount: 5.35, salesNotes: 'tpt 778899' }],
        payments: [{ type: 'Custom', customPaymentMethodId: 25, amount: 48.15 }],
      })
    ).rejects.toThrow('Mindbody API error: 400')

    const log = written()
    expect(log).toMatch(/POST \/sale\/checkoutshoppingcart → 400 in \d+ ms/)
    expect(log).toContain('"ClientId":"100012345"')
    expect(log).toContain('"LocationId":2')
    expect(log).toContain('"Item":{"Type":"Service","Metadata":{"Id":10231}}')
    expect(log).toContain('"AppointmentIds":[555001]')
    expect(log).toContain('"DiscountAmount":5.35')
    expect(log).toContain('"Payments":[{"Type":"Custom","Metadata":{"Id":25,"Amount":48.15}}]')
    expect(log).toContain('Payment total mismatch')
  })
})
