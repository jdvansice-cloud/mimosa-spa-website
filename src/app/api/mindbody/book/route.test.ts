import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { captureLog } from '@/lib/testing/writtenLog'
import { resetWorld, signIn, world } from '@/lib/testing/portalWorld'

// The real route, with Mindbody, WhatsApp and mail replaced. The session is
// the portal's (the real check of who is signed in, against stand-ins for
// Supabase); the replacement check is replaced, its own test is next to it.

const mindbody = vi.hoisted(() => ({
  getClientWithCustomFields: vi.fn(),
  updateClient: vi.fn(),
  addMultipleAppointments: vi.fn(),
  removeAppointment: vi.fn(),
  getSessionTypes: vi.fn(),
}))
vi.mock('@/lib/booking/mindbody', () => mindbody)

const wati = vi.hoisted(() => ({
  isWatiConfigured: vi.fn(() => true),
  sendBookingConfirmation: vi.fn(),
  sendBookingChange: vi.fn(),
}))
vi.mock('@/lib/booking/wati', () => wati)
const email = vi.hoisted(() => ({ isEmailConfigured: vi.fn(() => false), sendEmail: vi.fn() }))
vi.mock('@/lib/email/resend', () => email)

// Who can do a treatment (asked only by a booking for two).
const qualifiedStaff = vi.hoisted(() => ({ getQualifiedStaff: vi.fn() }))
vi.mock('@/lib/booking/qualifiedStaff', () => qualifiedStaff)

const replacement = vi.hoisted(() => ({ rescheduleTarget: vi.fn() }))
vi.mock('@/lib/booking/rescheduleTarget', () => replacement)

vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)

import { POST } from './route'
import { sitePairIds, type PairRowLike } from '@/lib/booking/couples'

const CLIENT = {
  Id: '100012345',
  UniqueId: 100012345,
  Active: true,
  FirstName: 'Mariela',
  LastName: 'Quintero',
  Email: 'mariela.quintero@example.com',
  MobilePhone: '50766124546',
}
const PERSONAL = ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '66124546']

let caller = 0
/** A booking request, each time from another address (the route limits attempts per address). */
const post = (body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  POST(
    new NextRequest('https://mimosa.example/api/mindbody/book', {
      method: 'POST',
      headers: { 'x-forwarded-for': `198.51.100.${++caller}`, ...headers },
      body: JSON.stringify(body),
    })
  )
/** Stops at the first check after the client one (a service with no session type). */
const book = () =>
  post({ clientId: 100012345, locationId: 1, services: [{}], startDateTime: '2030-01-10T10:00:00' })

let written: () => string
const expectNothingPersonal = () => {
  for (const piece of PERSONAL) expect(written()).not.toContain(piece)
}
/** The request went past the client check: it was refused by the check that follows it. */
const expectStoppedAtTheServices = async (res: Response) => {
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ error: 'Servicio inválido: falta sessionTypeId' })
}

beforeEach(() => {
  for (const fn of Object.values(mindbody)) fn.mockReset()
  wati.sendBookingConfirmation.mockReset()
  wati.sendBookingChange.mockReset()
  replacement.rescheduleTarget.mockReset()
  resetWorld()
  written = captureLog()
  // Nothing in this file reaches the network: the route would only fetch to
  // find a therapist, and every request here names one.
  vi.stubGlobal('fetch', async (url: unknown) => {
    throw new Error(`unexpected request: ${String(url)}`)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/mindbody/book, the check of the client', () => {
  beforeEach(() => signIn({ linkedClientId: 100012345 }))

  it('logs the client it verified by their Mindbody id', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce(CLIENT)

    await expectStoppedAtTheServices(await book())

    expect(mindbody.getClientWithCustomFields).toHaveBeenCalledWith('100012345')
    expect(written()).toContain('Mindbody client verified:')
    expect(written()).toContain("Id: '100012345'")
    expectNothingPersonal()
  })

  it('logs a client with no name by their Mindbody ids', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce({ ...CLIENT, FirstName: '', LastName: '' })

    await expectStoppedAtTheServices(await book())

    expect(written()).toContain('BOOKING WARNING: Mindbody client has no name:')
    expect(written()).toContain("Id: '100012345'")
    expectNothingPersonal()
  })

  it('reactivates an inactive client and logs them by their Mindbody ids', async () => {
    mindbody.getClientWithCustomFields.mockResolvedValueOnce({ ...CLIENT, Active: false })
    mindbody.updateClient.mockResolvedValueOnce({})

    await expectStoppedAtTheServices(await book())

    expect(mindbody.updateClient).toHaveBeenCalledWith({ Id: '100012345', Active: true })
    expect(written()).toContain('Client is inactive in Mindbody, attempting reactivation:')
    expect(written()).toContain('UniqueId: 100012345')
    expectNothingPersonal()
  })
})

describe('POST /api/mindbody/book, who the booking is for', () => {
  /** A massage on a future day with the therapist chosen, for the client the body names. */
  const aMassage = (over: Record<string, unknown> = {}) => ({
    clientId: 222,
    locationId: 1,
    locationName: 'Mimosa Costa del Este',
    services: [{ sessionTypeId: 11, duration: 60, name: 'Masaje Relajante' }],
    staffId: 55,
    staffRequested: true,
    therapistName: 'Laura',
    startDateTime: '2030-01-10T10:00:00',
    ...over,
  })
  /** The client each Mindbody booking was made for. */
  const bookedFor = () =>
    mindbody.addMultipleAppointments.mock.calls.flatMap(([appointments]) =>
      (appointments as Array<{ ClientId: string }>).map((a) => a.ClientId)
    )
  const theSitesOwnCredential = { Authorization: 'Bearer s3cret' }

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    // Mindbody knows every client asked for; each is Mariela's record under that id.
    mindbody.getClientWithCustomFields.mockImplementation(async (id: string) => ({ ...CLIENT, Id: id, UniqueId: Number(id) }))
    mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }] })
    mindbody.getSessionTypes.mockResolvedValue([])
    mindbody.removeAppointment.mockResolvedValue(true)
    wati.sendBookingConfirmation.mockResolvedValue({ result: true })
    wati.sendBookingChange.mockResolvedValue({ result: true })
  })

  it('books for the signed-in client, whatever client the request names', async () => {
    // The user metadata names 222 too: the browser can write it, so it is not read.
    signIn({ linkedClientId: 111, metadataClientId: 222 })

    const res = await post(aMassage({ clientId: 222 }))

    expect(res.status).toBe(200)
    expect(mindbody.getClientWithCustomFields).toHaveBeenCalledWith('111')
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalledWith('222')
    expect(bookedFor()).toEqual(['111'])
  })

  it('books for the signed-in client when the request names none', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(aMassage({ clientId: undefined }))

    expect(res.status).toBe(200)
    expect(bookedFor()).toEqual(['111'])
  })

  it('refuses with 401 when nobody is signed in and there is no credential, and asks Mindbody nothing', async () => {
    const res = await post(aMassage())

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('refuses with 401 a signed-in user linked to no client', async () => {
    signIn({ linkedClientId: null, metadataClientId: 222 })

    const res = await post(aMassage())

    expect(res.status).toBe(401)
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
  })

  it('refuses with 401 a session opened with a password', async () => {
    signIn({ linkedClientId: 111 })
    world.sessionOpenedWith = ['pwd']

    const res = await post(aMassage())

    expect(res.status).toBe(401)
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('refuses with 401 a wrong credential', async () => {
    const res = await post(aMassage(), { Authorization: 'Bearer guessed' })

    expect(res.status).toBe(401)
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
  })

  it('answers 500, and books nothing, when the link to the client cannot be read', async () => {
    signIn({ linkedClientId: 111 })
    world.profilesUnreadable = true

    const res = await post(aMassage())

    expect(res.status).toBe(500)
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('books for the client the request names when it carries the site\'s own credential (a paid order)', async () => {
    const res = await post(aMassage({ clientId: 222 }), theSitesOwnCredential)

    expect(res.status).toBe(200)
    expect(mindbody.getClientWithCustomFields).toHaveBeenCalledWith('222')
    expect(bookedFor()).toEqual(['222'])
  })

  it('takes the credential over a session: a paid order books for its own client', async () => {
    signIn({ linkedClientId: 111 })

    await post(aMassage({ clientId: 222 }), theSitesOwnCredential)

    expect(bookedFor()).toEqual(['222'])
  })

  describe('the WhatsApp confirmation', () => {
    it('goes to the name and phone Mindbody holds when the request sends none', async () => {
      signIn({ linkedClientId: 111 })

      const res = await post(aMassage({ clientName: undefined, clientPhone: undefined }))

      expect(res.status).toBe(200)
      expect(wati.sendBookingConfirmation).toHaveBeenCalledTimes(1)
      expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({
        clientName: 'Mariela Quintero',
        clientPhone: '50766124546',
      })
    })

    it('goes to the name and phone the request sends (a paid order sends its buyer\'s)', async () => {
      const res = await post(
        aMassage({ clientName: 'Ana Pérez', clientPhone: '50761112222' }),
        theSitesOwnCredential
      )

      expect(res.status).toBe(200)
      expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({
        clientName: 'Ana Pérez',
        clientPhone: '50761112222',
      })
    })

    it('says nothing personal in the log when it falls back to Mindbody', async () => {
      signIn({ linkedClientId: 111 })

      await post(aMassage())

      expectNothingPersonal()
    })

    // A signed-in visitor must not be able to send the confirmation, or a
    // change message, to any number they like.
    it("ignores a browser's name and phone: it goes to the client's own in Mindbody", async () => {
      signIn({ linkedClientId: 111 })

      const res = await post(aMassage({ clientName: 'Otra Persona', clientPhone: '50769990000' }))

      expect(res.status).toBe(200)
      expect(wati.sendBookingConfirmation).toHaveBeenCalledTimes(1)
      expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({
        clientName: 'Mariela Quintero',
        clientPhone: '50766124546',
      })
      // The bookings row keeps the client's own too.
      expect(world.tables.bookings).toEqual([
        expect.objectContaining({ status: 'confirmed', client_name: 'Mariela Quintero', client_phone: '50766124546' }),
      ])
    })

    it("ignores a browser's phone for the change message of a replacement too", async () => {
      signIn({ linkedClientId: 111 })
      replacement.rescheduleTarget.mockResolvedValue({
        ok: true,
        booking: {
          id: 'booking-1', locationId: 1, locationName: 'Mimosa Costa del Este', appointmentStart: '2030-01-08T15:00:00-05:00',
          services: [{ sessionTypeId: 11, name: 'Masaje Relajante', duration: 60 }],
          staffId: 55, therapistName: 'Laura', staffRequested: true,
        },
      })

      const res = await post(aMassage({ replaceAppointmentId: '9001', clientPhone: '50769990000' }))

      expect(await res.json()).toMatchObject({ success: true, replaced: true })
      expect(wati.sendBookingChange).toHaveBeenCalledTimes(1)
      expect(wati.sendBookingChange.mock.calls[0][0]).toMatchObject({ clientPhone: '50766124546' })
    })

    it('a browser with a wrong credential is a browser: its phone is ignored', async () => {
      vi.stubEnv('CRON_SECRET', 's3cret')
      signIn({ linkedClientId: 111 })

      await post(aMassage({ clientPhone: '50769990000' }), { Authorization: 'Bearer guessed' })

      expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({ clientPhone: '50766124546' })
    })
  })

  describe('the limit of attempts per address', () => {
    /** A request from one fixed address. */
    const postFrom = (ip: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
      POST(
        new NextRequest('https://mimosa.example/api/mindbody/book', {
          method: 'POST',
          headers: { 'x-forwarded-for': ip, ...headers },
          body: JSON.stringify(body),
        })
      )

    it('still holds a browser to five a minute', async () => {
      signIn({ linkedClientId: 111 })
      const ip = '192.0.2.10'
      for (let n = 0; n < 5; n++) expect((await postFrom(ip, aMassage())).status).toBe(200)

      const sixth = await postFrom(ip, aMassage())

      expect(sixth.status).toBe(429)
      expect(sixth.headers.get('Retry-After')).toBeTruthy()
      expect(mindbody.addMultipleAppointments).toHaveBeenCalledTimes(5)
    })

    // The reserve route and the paid-order pipeline call from the server's own
    // address: limited per address, they all shared one bucket.
    it("does not count the site's own calls, all from one address", async () => {
      const ip = '192.0.2.20'
      for (let n = 0; n < 8; n++) {
        expect((await postFrom(ip, aMassage({ clientId: 222 }), theSitesOwnCredential)).status).toBe(200)
      }
      expect(mindbody.addMultipleAppointments).toHaveBeenCalledTimes(8)
    })

    it("does not let the site's own calls use up a browser's attempts from that address", async () => {
      const ip = '192.0.2.30'
      for (let n = 0; n < 6; n++) await postFrom(ip, aMassage({ clientId: 222 }), theSitesOwnCredential)
      signIn({ linkedClientId: 111 })

      expect((await postFrom(ip, aMassage())).status).toBe(200)
    })

    it('counts a wrong credential as a browser', async () => {
      const ip = '192.0.2.40'
      for (let n = 0; n < 5; n++) await postFrom(ip, aMassage(), { Authorization: 'Bearer guessed' })

      expect((await postFrom(ip, aMassage(), { Authorization: 'Bearer guessed' })).status).toBe(429)
    })
  })

  describe('a time that is gone', () => {
    beforeEach(() => signIn({ linkedClientId: 111 }))

    it('answers 409 with timeUnavailable when no therapist is free at that time any more, and books nothing', async () => {
      // "El mejor horario" sends no therapist: the route asks availability for one, and the slot has gone.
      vi.stubGlobal('fetch', async () =>
        new Response(JSON.stringify({ availableDates: [{ date: '2030-01-10', slots: [{ time: '11:00', availableStaffIds: [55] }] }] }))
      )

      const res = await post(aMassage({ staffId: undefined, staffRequested: false }))

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        error: 'Ese horario ya no está disponible. Por favor elige otro horario.',
        timeUnavailable: true,
      })
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    })

    it('an inactive account that cannot be reactivated is a 409 of another kind: no timeUnavailable', async () => {
      mindbody.getClientWithCustomFields.mockResolvedValueOnce({ ...CLIENT, Id: '111', Active: false })
      mindbody.updateClient.mockRejectedValueOnce(new Error('Mindbody down'))

      const res = await post(aMassage())

      expect(res.status).toBe(409)
      expect(await res.json()).not.toHaveProperty('timeUnavailable')
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    })
  })

  describe('replacing an appointment', () => {
    beforeEach(() => signIn({ linkedClientId: 111 }))

    it.each([
      ['not_yours', 403],
      ['paid', 403],
      ['started', 409],
      ['not_found', 404],
    ] as const)('refuses one that is %s with %i, before anything is booked or removed', async (reason, status) => {
      replacement.rescheduleTarget.mockResolvedValue({ ok: false, reason })

      const res = await post(aMassage({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(status)
      const body = await res.json()
      expect(body).toMatchObject({ error: expect.any(String), reason })
      expect(body).not.toHaveProperty('timeUnavailable') // not a lost time: no "Elige otra hora"
      expect(replacement.rescheduleTarget).toHaveBeenCalledWith(expect.anything(), 9001, 111, expect.any(Date))
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
      expect(mindbody.removeAppointment).not.toHaveBeenCalled()
      expect(mindbody.updateClient).not.toHaveBeenCalled()
      expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
      expect(wati.sendBookingChange).not.toHaveBeenCalled()
    })

    it('answers 500, and books and removes nothing, when the appointment cannot be checked', async () => {
      replacement.rescheduleTarget.mockRejectedValue(new Error('the booking of appointment 9001 could not be read: timeout'))

      const res = await post(aMassage({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(500)
      expect((await res.json()).error).not.toContain('timeout')
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
      expect(mindbody.removeAppointment).not.toHaveBeenCalled()
    })

    it('refuses an appointment id that is not a number, before anything is booked or removed', async () => {
      const res = await post(aMassage({ replaceAppointmentId: '9001abc' }))

      expect(res.status).toBe(400)
      expect(replacement.rescheduleTarget).not.toHaveBeenCalled()
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
      expect(mindbody.removeAppointment).not.toHaveBeenCalled()
    })

    it('checks the appointment against the signed-in client, not the one the request names', async () => {
      replacement.rescheduleTarget.mockResolvedValue({ ok: false, reason: 'not_yours' })

      await post(aMassage({ clientId: 222, replaceAppointmentId: 9001 }))

      expect(replacement.rescheduleTarget).toHaveBeenCalledWith(expect.anything(), 9001, 111, expect.any(Date))
    })

    it('books the new time for its own future, unpaid appointment, then removes the old one', async () => {
      replacement.rescheduleTarget.mockResolvedValue({
        ok: true,
        booking: {
          id: 'booking-1', locationId: 1, locationName: 'Mimosa Costa del Este', appointmentStart: '2030-01-08T15:00:00-05:00',
          services: [{ sessionTypeId: 11, name: 'Masaje Relajante', duration: 60 }],
          staffId: 55, therapistName: 'Laura', staffRequested: true,
        },
      })

      const res = await post(aMassage({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ success: true, replaced: true })
      expect(bookedFor()).toEqual(['111'])
      expect(mindbody.removeAppointment).toHaveBeenCalledWith(9001)
      expect(wati.sendBookingChange).toHaveBeenCalledTimes(1)
      expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
    })

    /** Ana's booking 9001 + 9002: a massage and its add-on the site booked as two Mindbody appointments. */
    const twoAppointments = (over: { appointmentIds?: number[]; multiVisit?: boolean } = {}) =>
      replacement.rescheduleTarget.mockResolvedValue({
        ok: true,
        appointmentIds: [9001, 9002],
        multiVisit: false,
        ...over,
        booking: {
          id: 'booking-1', locationId: 1, locationName: 'Mimosa Costa del Este', appointmentStart: '2030-01-08T15:00:00-05:00',
          services: [
            { sessionTypeId: 11, name: 'Masaje Relajante', duration: 60 },
            { sessionTypeId: 12, name: 'Exfoliación de pies', duration: 15 },
          ],
          staffId: 55, therapistName: 'Laura', staffRequested: true,
        },
      })
    const withAddOn = (over: Record<string, unknown> = {}) =>
      aMassage({
        services: [
          { sessionTypeId: 11, duration: 60, name: 'Masaje Relajante' },
          { sessionTypeId: 12, duration: 15, name: 'Exfoliación de pies' },
        ],
        ...over,
      })
    const removed = () => mindbody.removeAppointment.mock.calls.map(([id]) => id)

    it('cancels every appointment of the replaced booking (one per treatment and add-on), not just the one asked', async () => {
      twoAppointments()
      mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }, { Id: 7002 }] })

      const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ success: true, replaced: true })
      expect(removed()).toEqual([9001, 9002])
      expect(wati.sendBookingChange).toHaveBeenCalledTimes(1)
    })

    it('never cancels an id the replaced booking’s row does not hold, whatever the request names', async () => {
      twoAppointments()
      mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }, { Id: 7002 }] })

      await post(withAddOn({ replaceAppointmentId: '9001', replaceAppointmentIds: [7777], appointmentIds: [8888] }))

      expect(removed()).toEqual([9001, 9002])
      for (const id of [7777, 8888, 7001, 7002]) expect(mindbody.removeAppointment).not.toHaveBeenCalledWith(id)
    })

    it('when one of them cannot be cancelled: not replaced, no change message, the log names it by its Mindbody id', async () => {
      twoAppointments()
      mindbody.removeAppointment.mockImplementation(async (id: number) => id !== 9002)

      const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ success: true, replaced: false })
      expect(removed()).toEqual([9001, 9002])
      expect(wati.sendBookingChange).not.toHaveBeenCalled()
      expect(written()).toContain('9002')
      expectNothingPersonal()
    })

    it('a cancellation of another appointment that throws is caught: not replaced, the rest still tried', async () => {
      replacement.rescheduleTarget.mockResolvedValue({
        ok: true,
        appointmentIds: [9001, 9002, 9003],
        multiVisit: false,
        booking: { id: 'booking-1', locationId: 1, locationName: null, appointmentStart: '2030-01-08T15:00:00-05:00', services: [], staffId: 55, therapistName: 'Laura', staffRequested: true },
      })
      mindbody.removeAppointment.mockImplementation(async (id: number) => {
        if (id === 9002) throw new Error('Mindbody timeout')
        return true
      })

      const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ success: true, replaced: false })
      expect(removed()).toEqual([9001, 9002, 9003])
      expect(wati.sendBookingChange).not.toHaveBeenCalled()
    })

    it.each([
      ['answers no', async () => false],
      ['throws', async () => {
        throw new Error('Mindbody timeout')
      }],
    ])('when the asked appointment\'s cancel %s, nothing else is cancelled and it is not replaced', async (_how, answer) => {
      twoAppointments()
      mindbody.removeAppointment.mockImplementation(answer)

      const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ success: true, replaced: false })
      expect(removed()).toEqual([9001])
      expect(wati.sendBookingChange).not.toHaveBeenCalled()
    })

    it('cancels the asked appointment first, whatever the order of the row', async () => {
      twoAppointments({ appointmentIds: [9001, 9002] })

      await post(withAddOn({ replaceAppointmentId: '9002' }))

      expect(removed()).toEqual([9002, 9001])
    })

    describe("the replaced booking's row", () => {
      /** The replaced booking's row as the database holds it, next to the new one the route writes. */
      const replacedRow = () => world.tables.bookings.find((row) => row.id === 'booking-1')
      beforeEach(() => {
        world.tables.bookings = [{ id: 'booking-1', status: 'confirmed', mindbody_client_id: 111, mindbody_appointment_ids: [9001, 9002] }]
      })

      it('is marked cancelled once every appointment of it is cancelled', async () => {
        twoAppointments()

        const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

        expect(await res.json()).toMatchObject({ success: true, replaced: true })
        expect(replacedRow()).toMatchObject({ status: 'cancelled' })
        // The new booking is written as its own confirmed row.
        expect(world.tables.bookings.filter((row) => row.id !== 'booking-1')).toEqual([
          expect.objectContaining({ status: 'confirmed', mindbody_client_id: 111 }),
        ])
      })

      it.each([
        ['answers no', async () => false],
        ['throws', async () => {
          throw new Error('Mindbody timeout')
        }],
      ])('stays confirmed when the asked appointment\'s cancel %s', async (_how, answer) => {
        twoAppointments()
        mindbody.removeAppointment.mockImplementation(answer)

        const res = await post(withAddOn({ replaceAppointmentId: '9001' }))

        expect(await res.json()).toMatchObject({ success: true, replaced: false })
        expect(replacedRow()).toEqual({ id: 'booking-1', status: 'confirmed', mindbody_client_id: 111, mindbody_appointment_ids: [9001, 9002] })
      })

      it('stays confirmed when another of its appointments cannot be cancelled', async () => {
        twoAppointments()
        mindbody.removeAppointment.mockImplementation(async (id: number) => id !== 9002)

        await post(withAddOn({ replaceAppointmentId: '9001' }))

        expect(replacedRow()).toMatchObject({ status: 'confirmed' })
      })
    })

    it('refuses half of a pair the site made with 409 multi_visit, before anything is booked or removed', async () => {
      replacement.rescheduleTarget.mockResolvedValue({
        ok: true,
        appointmentIds: [9001],
        multiVisit: true,
        sitePair: true,
        booking: {
          id: 'booking-1', locationId: 1, locationName: 'Mimosa Costa del Este', appointmentStart: '2030-01-08T15:00:00-05:00',
          services: [{ sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 }],
          staffId: 55, therapistName: 'Laura', staffRequested: false,
        },
      })

      const res = await post(aMassage({ replaceAppointmentId: '9001' }))

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'Para cambiar una cita en pareja, escríbenos por WhatsApp', reason: 'multi_visit' })
      expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
      expect(mindbody.removeAppointment).not.toHaveBeenCalled()
      expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
      expect(wati.sendBookingChange).not.toHaveBeenCalled()
    })

    describe('with the real replacement check over the booking row', () => {
      /** Client 111's confirmed, future, unpaid bookings row, as the database holds it. */
      const theRow = async (row: Record<string, unknown>) => {
        const actual = await vi.importActual<typeof import('@/lib/booking/rescheduleTarget')>('@/lib/booking/rescheduleTarget')
        const full: Record<string, unknown> = {
          id: 'booking-1', status: 'confirmed', mindbody_client_id: 111, location_id: 1, location_name: 'Costa del Este',
          appointment_start: '2030-01-08T15:00:00-05:00', services: [], staff_id: 55, therapist_name: 'Laura',
          staff_requested: true, is_couples: false, ...row,
        }
        const db = {
          from: (table: string) => {
            let wanted: unknown[] = []
            const q = {
              select: () => q,
              contains: (_col: string, values: unknown[]) => {
                wanted = values
                return q
              },
              eq: () => q,
              limit: () => q,
              maybeSingle: async () => ({
                data: table === 'bookings' && wanted.every((v) => (full.mindbody_appointment_ids as unknown[]).includes(v)) ? full : null,
                error: null,
              }),
              // order_items: no order line paid for it.
              then: <T>(resolve: (v: unknown) => T, reject?: (e: unknown) => T) =>
                Promise.resolve({ data: [], error: null }).then(resolve, reject),
            }
            return q
          },
        }
        replacement.rescheduleTarget.mockImplementation((_db: unknown, id: number, clientId: number, now: Date) =>
          actual.rescheduleTarget(db as never, id, clientId, now)
        )
      }

      it('a row the sync cron made (MB-, a client\'s whole day) with three appointments: only the asked one is cancelled', async () => {
        await theRow({ confirmation_number: 'MB-9001', mindbody_appointment_ids: [9001, 9002, 9003] })

        const res = await post(aMassage({ replaceAppointmentId: '9002' }))

        expect(await res.json()).toMatchObject({ success: true, replaced: true })
        expect(removed()).toEqual([9002])
      })

      it('a couples row: only the asked one is cancelled (the partner\'s treatment stays)', async () => {
        await theRow({ confirmation_number: 'MIM-MJ4K2Q', is_couples: true, mindbody_appointment_ids: [9001, 9002] })

        const res = await post(aMassage({ replaceAppointmentId: '9001' }))

        expect(await res.json()).toMatchObject({ success: true, replaced: true })
        expect(removed()).toEqual([9001])
      })

      it('a pair the site made (seats on its two services): refused with 409 multi_visit, nothing booked or removed', async () => {
        await theRow({
          confirmation_number: 'MIM-MJ4K2Q',
          is_couples: true,
          mindbody_appointment_ids: [9001, 9002],
          services: [
            { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60, seat: 'booker', therapistName: 'Laura' },
            { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60, seat: 'companion', therapistName: 'Ana' },
          ],
        })

        const res = await post(aMassage({ replaceAppointmentId: '9002' }))

        expect(res.status).toBe(409)
        expect(await res.json()).toMatchObject({ reason: 'multi_visit' })
        expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
        expect(removed()).toEqual([])
      })

      it('a booking the site made: all its appointments are cancelled, the asked one first', async () => {
        await theRow({ confirmation_number: 'MIM-MJ4K2Q', mindbody_appointment_ids: [9001, 9002, 9003] })
        mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }, { Id: 7002 }] })

        const res = await post(withAddOn({ replaceAppointmentId: '9002', replaceAppointmentIds: [7777] }))

        expect(await res.json()).toMatchObject({ success: true, replaced: true })
        expect(removed()).toEqual([9002, 9001, 9003])
      })
    })

    it('does not ask about a replacement when there is none', async () => {
      const res = await post(aMassage())

      expect(res.status).toBe(200)
      expect(replacement.rescheduleTarget).not.toHaveBeenCalled()
      expect(mindbody.removeAppointment).not.toHaveBeenCalled()
    })
  })
})

describe('POST /api/mindbody/book, a booking for two', () => {
  const theSitesOwnCredential = { Authorization: 'Bearer s3cret' }
  /** What the reserve route sends for two: the booker's treatment, the companion's, no therapist, never requested. */
  const forTwo = (over: Record<string, unknown> = {}) => ({
    clientId: 222,
    locationId: 1,
    locationName: 'Mimosa Costa del Este',
    startDateTime: '2030-01-10T10:00:00',
    services: [{ sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 }],
    staffRequested: false,
    totalDuration: 60,
    couples: {
      companionName: 'María',
      companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
    },
    ...over,
  })
  const bookForTwo = (over: Record<string, unknown> = {}) => post(forTwo(over), theSitesOwnCredential)
  /** The start a single booking hands Mindbody for the same request. */
  const START = new Date('2030-01-10T10:00:00').toISOString().replace(/\.\d{3}Z$/, '')
  const LAURA = { Id: 55, FirstName: 'Laura', LastName: 'Gómez' }
  const ANA = { Id: 66, FirstName: 'Ana', LastName: 'Ríos' }
  const booked = (Id: number, Staff: { Id: number; FirstName: string; LastName: string }) =>
    ({ success: true, appointments: [{ Id, StaffId: Staff.Id, Staff }] })
  const TAKEN = { success: false, error: 'Error: Mindbody API error: InvalidBookingTime' }
  const REFUSED = { success: false, error: 'Error: Mindbody API error: Client is suspended' }
  const TIME_GONE = {
    error: 'El horario seleccionado no está disponible para todos los servicios. Por favor elige otro horario.',
    timeUnavailable: true,
  }

  /** The availability lookups the route made. */
  let asked: string[]
  /** Who the availability route says is free at 10:00 that day. */
  const freeAtTen = (ids: number[]) =>
    vi.stubGlobal('fetch', async (url: unknown) => {
      asked.push(String(url))
      return new Response(JSON.stringify({ availableDates: [{ date: '2030-01-10', slots: [{ time: '10:00', availableStaffIds: ids }] }] }))
    })
  /** Each Mindbody appointment asked for, in order (one per call). */
  const adds = () =>
    mindbody.addMultipleAppointments.mock.calls.map(([list]) => {
      expect(list).toHaveLength(1)
      return (list as Array<Record<string, unknown>>)[0]
    })
  const rows = () => (world.tables.bookings ?? []) as Array<Record<string, unknown>>
  /** The log never names the companion, nor the client by name, email or phone. */
  const expectNoNames = () => {
    expect(written()).not.toContain('María')
    expectNothingPersonal()
  }

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    asked = []
    mindbody.getClientWithCustomFields.mockImplementation(async (id: string) => ({ ...CLIENT, Id: id, UniqueId: Number(id) }))
    mindbody.getSessionTypes.mockResolvedValue([])
    mindbody.removeAppointment.mockResolvedValue(true)
    qualifiedStaff.getQualifiedStaff.mockReset()
    qualifiedStaff.getQualifiedStaff.mockResolvedValue([
      { id: 55, name: 'Laura Gómez', imageUrl: null },
      { id: 66, name: 'Ana Ríos', imageUrl: null },
    ])
    wati.sendBookingConfirmation.mockResolvedValue({ result: true })
    email.isEmailConfigured.mockImplementation(() => false)
    email.sendEmail.mockReset()
    freeAtTen([55, 66])
  })
  afterEach(() => {
    email.isEmailConfigured.mockImplementation(() => false)
  })

  it('refuses a browser with 400 and asks Mindbody nothing', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(forTwo())

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    expect(asked).toEqual([])
    expectNoNames()
  })

  it('refuses a browser with a wrong credential with 400', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(forTwo(), { Authorization: 'Bearer guessed' })

    expect(res.status).toBe(400)
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('refuses a replacement with 400, before the replacement is looked at or anything is booked', async () => {
    const res = await bookForTwo({ replaceAppointmentId: '9001' })

    expect(res.status).toBe(400)
    expect(replacement.rescheduleTarget).not.toHaveBeenCalled()
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    expect(mindbody.removeAppointment).not.toHaveBeenCalled()
    expectNoNames()
  })

  it.each([
    ['two services', { services: [
      { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 },
      { sessionTypeId: 12, name: 'Exfoliación de pies', duration: 15 },
    ] }],
    ["the booker's treatment with no name", { services: [{ sessionTypeId: 11, duration: 60 }] }],
    ['no companion name', { couples: { companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 } } }],
    ['a companion name that is not a name', { couples: { companionName: 'María <b>', companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 } } }],
    ["no companion's treatment", { couples: { companionName: 'María' } }],
    ["a companion's treatment with no id", { couples: { companionName: 'María', companionService: { name: 'Piedras Calientes - 60 min', duration: 60 } } }],
    ['two lengths', { couples: { companionName: 'María', companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 90 min', duration: 90 } } }],
    ['a length that is not 60 or 90', {
      services: [{ sessionTypeId: 11, name: 'Mimosa Relax - 45 min', duration: 45 }],
      couples: { companionName: 'María', companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 45 min', duration: 45 } },
    }],
    ['a total length of both treatments added', { totalDuration: 120 }],
    ['couples: null', { couples: null }],
  ])('refuses %s with 400 and asks Mindbody nothing', async (_what, over) => {
    const res = await bookForTwo(over)

    expect(res.status).toBe(400)
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    expectNoNames()
  })

  it('books both appointments at one start, two therapists, under the booker; one bookings row; one WhatsApp', async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))

    const res = await bookForTwo()

    expect(res.status).toBe(200)
    // The free therapists for the length, at that spa, for the booker's treatment; who can do each treatment.
    expect(asked).toHaveLength(1)
    const lookup = new URL(asked[0])
    expect(lookup.pathname).toBe('/api/mindbody/availability')
    expect(Object.fromEntries(lookup.searchParams)).toMatchObject({ locationId: '1', serviceIds: '11', duration: '60', startDate: '2030-01-10' })
    expect(qualifiedStaff.getQualifiedStaff).toHaveBeenCalledWith(1, [11])
    expect(qualifiedStaff.getQualifiedStaff).toHaveBeenCalledWith(1, [22])

    expect(adds()).toEqual([
      { ClientId: '222', LocationId: 1, StaffId: 55, SessionTypeId: 11, StartDateTime: START, Notes: 'Reservado en línea | Cita en pareja con María', StaffRequested: false },
      { ClientId: '222', LocationId: 1, StaffId: 66, SessionTypeId: 22, StartDateTime: START, Notes: 'Reservado en línea | Acompañante: María · cita en pareja de Mariela', StaffRequested: false },
    ])
    expect(mindbody.removeAppointment).not.toHaveBeenCalled()

    expect(rows()).toHaveLength(1)
    const row = rows()[0]
    expect(row).toEqual(expect.objectContaining({
      confirmation_number: expect.stringMatching(/^MIM-[0-9A-Z]+$/),
      status: 'confirmed',
      is_couples: true,
      mindbody_client_id: 222,
      client_name: 'Mariela Quintero',
      location_id: 1,
      location_name: 'Mimosa Costa del Este',
      mindbody_appointment_ids: [7001, 7002],
      services: [
        { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60, seat: 'booker', therapistName: 'Laura Gómez' },
        { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60, seat: 'companion', therapistName: 'Ana Ríos' },
      ],
      total_duration: 60,
      staff_id: 55,
      therapist_name: 'Laura Gómez',
      staff_requested: false,
      total_requested: 2,
      total_booked: 2,
      whatsapp_sent: true,
      appointment_start: '2030-01-10T10:00:00-05:00',
    }))
    // The companion's name is in no column.
    expect(JSON.stringify(row)).not.toContain('María')

    expect(wati.sendBookingConfirmation).toHaveBeenCalledTimes(1)
    expect(wati.sendBookingConfirmation.mock.calls[0][0]).toEqual({
      clientName: 'Mariela Quintero',
      clientPhone: '50766124546',
      locationName: 'Mimosa Costa del Este',
      date: expect.any(String),
      time: expect.any(String),
      services: ['💑 Cita en pareja con María: Mimosa Relax - 60 min + Piedras Calientes - 60 min'],
      totalDuration: 60,
      therapistName: 'Por asignar',
    })
    // Sent as secret, with the companion's name to mask: WATI's error text may repeat it, in any form.
    expect(wati.sendBookingConfirmation.mock.calls[0][1]).toEqual({ secret: true, mask: ['María'] })
    expect(wati.sendBookingChange).not.toHaveBeenCalled()

    expect(await res.json()).toEqual({
      success: true,
      confirmationNumber: row.confirmation_number,
      appointments: [{ Id: 7001, StaffId: 55 }, { Id: 7002, StaffId: 66 }],
      totalBooked: 2,
      totalRequested: 2,
      whatsappSent: true,
      replaced: false,
      message: 'Todos los servicios reservados exitosamente',
    })
    expectNoNames()
  })

  it("masks the companion's name as cleaned, the one the message carries", async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))

    const res = await bookForTwo({
      couples: { companionName: '  María   José ', companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 } },
    })

    expect(res.status).toBe(200)
    const [data, options] = wati.sendBookingConfirmation.mock.calls[0]
    expect(data.services).toEqual(['💑 Cita en pareja con María José: Mimosa Relax - 60 min + Piedras Calientes - 60 min'])
    expect(options).toEqual({ secret: true, mask: ['María José'] })
    expect(written()).not.toContain('María')
  })

  it("a single booking's confirmation is sent as before, not as secret", async () => {
    mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }] })

    const res = await post({
      clientId: 222, locationId: 1, locationName: 'Mimosa Costa del Este', startDateTime: '2030-01-10T10:00:00',
      services: [{ sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 }], staffId: 55, staffRequested: true,
    }, theSitesOwnCredential)

    expect(res.status).toBe(200)
    expect(wati.sendBookingConfirmation).toHaveBeenCalledTimes(1)
    expect(wati.sendBookingConfirmation.mock.calls[0]).toHaveLength(1)
  })

  it('writes a row that reads back as a pair the site made', async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))

    await bookForTwo()

    expect(sitePairIds(rows()[0] as unknown as PairRowLike)).toEqual([7001, 7002])
  })

  it('puts a gift code on both notes', async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))

    await bookForTwo({ giftCode: 'mo000023' })

    expect(adds().map((a) => a.Notes)).toEqual([
      'Reservado en línea | Gift card: MO000023 | Cita en pareja con María',
      'Reservado en línea | Gift card: MO000023 | Acompañante: María · cita en pareja de Mariela',
    ])
  })

  it('ignores a therapist the request names: the pair is worked out, never requested', async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, ANA)).mockResolvedValueOnce(booked(7002, LAURA))
    freeAtTen([66, 55])

    const res = await bookForTwo({ staffId: 99, staffRequested: true, therapistName: 'Otra' })

    expect(res.status).toBe(200)
    expect(adds().map((a) => [a.StaffId, a.StaffRequested])).toEqual([[66, false], [55, false]])
    expect(rows()[0]).toMatchObject({ staff_id: 66, staff_requested: false, therapist_name: 'Ana Ríos' })
    expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({ therapistName: 'Por asignar' })
  })

  it("the companion's taken: the booker's is removed and the next pair, without that therapist, is booked", async () => {
    freeAtTen([55, 66, 77])
    qualifiedStaff.getQualifiedStaff.mockResolvedValue([
      { id: 55, name: 'Laura Gómez', imageUrl: null },
      { id: 66, name: 'Ana Ríos', imageUrl: null },
      { id: 77, name: 'Eva Paz', imageUrl: null },
    ])
    mindbody.addMultipleAppointments
      .mockResolvedValueOnce(booked(7001, LAURA))
      .mockResolvedValueOnce(TAKEN)
      .mockResolvedValueOnce(booked(7003, LAURA))
      .mockResolvedValueOnce(booked(7004, { Id: 77, FirstName: 'Eva', LastName: 'Paz' }))

    const res = await bookForTwo()

    expect(res.status).toBe(200)
    expect(mindbody.removeAppointment.mock.calls).toEqual([[7001]])
    expect(adds().map((a) => a.StaffId)).toEqual([55, 66, 55, 77])
    expect(rows()).toEqual([expect.objectContaining({ status: 'confirmed', mindbody_appointment_ids: [7003, 7004] })])
    expectNoNames()
  })

  it('no two therapists for that time: 409 timeUnavailable for two, nothing booked, no confirmed row, no message', async () => {
    freeAtTen([55])

    const res = await bookForTwo()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true })
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    expect(rows().filter((r) => r.status === 'confirmed')).toEqual([])
    expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
    expectNoNames()
  })

  it('nobody free when the availability lookup fails: 409 timeUnavailable for two, nothing booked', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('availability down')
    })

    const res = await bookForTwo()

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ timeUnavailable: true })
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('three pairs taken one after the other: 409 timeUnavailable for two, every first appointment removed, no confirmed row', async () => {
    freeAtTen([55, 66, 77, 88])
    qualifiedStaff.getQualifiedStaff.mockResolvedValue([55, 66, 77, 88].map((id) => ({ id, name: `T${id}`, imageUrl: null })))
    mindbody.addMultipleAppointments
      .mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(TAKEN)
      .mockResolvedValueOnce(booked(7003, LAURA)).mockResolvedValueOnce(TAKEN)
      .mockResolvedValueOnce(booked(7005, LAURA)).mockResolvedValueOnce(TAKEN)

    const res = await bookForTwo()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Ese horario ya no está disponible para dos. Elige otro horario.', timeUnavailable: true })
    expect(mindbody.addMultipleAppointments).toHaveBeenCalledTimes(6)
    expect(mindbody.removeAppointment.mock.calls).toEqual([[7001], [7003], [7005]])
    expect(rows().filter((r) => r.status === 'confirmed')).toEqual([])
    expectNoNames()
  })

  it("the companion's refused for another reason: the booker's is removed, a failed couples row with no appointment, the existing 409", async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(REFUSED)

    const res = await bookForTwo()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual(TIME_GONE)
    expect(mindbody.removeAppointment.mock.calls).toEqual([[7001]])
    expect(rows()).toEqual([
      expect.objectContaining({
        confirmation_number: expect.stringMatching(/^FAIL-/),
        status: 'failed',
        is_couples: true,
        mindbody_client_id: 222,
        mindbody_appointment_ids: [],
        total_requested: 2,
        total_booked: 0,
        whatsapp_sent: false,
        failure_reason: REFUSED.error,
      }),
    ])
    expect(JSON.stringify(rows())).not.toContain('María')
    expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
    expectNoNames()
  })

  it("the booker's appointment cannot be removed: the failed row holds it, an error line names it and the client by id", async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(TAKEN)
    mindbody.removeAppointment.mockResolvedValue(false)

    const res = await bookForTwo()

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual(TIME_GONE)
    expect(mindbody.addMultipleAppointments).toHaveBeenCalledTimes(2)
    expect(rows()).toEqual([
      expect.objectContaining({ status: 'failed', is_couples: true, mindbody_appointment_ids: [7001], total_booked: 1 }),
    ])
    expect(console.error).toHaveBeenCalledWith('Couples booking: an appointment could not be removed', { appointmentId: 7001, clientId: 222 })
    expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
    expectNoNames()
  })

  it('who can do a treatment cannot be read: 500, nothing booked, no row', async () => {
    qualifiedStaff.getQualifiedStaff.mockRejectedValue(new Error('history unreadable'))

    const res = await bookForTwo()

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No pudimos verificar el equipo. Intenta de nuevo.' })
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    expect(rows()).toEqual([])
    expectNoNames()
  })

  describe('with add-ons', () => {
    const withAddons = (over: Record<string, unknown> = {}) => ({
      services: [
        { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 },
        { sessionTypeId: 31, name: 'Exfoliación de pies', duration: 15 },
      ],
      totalDuration: 75,
      couples: {
        companionName: 'María',
        companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
        companionAddon: { sessionTypeId: 32, name: 'Exfoliación de manos', duration: 15 },
      },
      ...over,
    })

    it('books each chain with the treatment length and the add-on id; the row keeps four ids, four services, the total', async () => {
      mindbody.addMultipleAppointments
        .mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, LAURA))
        .mockResolvedValueOnce(booked(7003, ANA)).mockResolvedValueOnce(booked(7004, ANA))

      const res = await bookForTwo(withAddons())

      expect(res.status).toBe(200)
      expect(new URL(asked[0]).searchParams.get('duration')).toBe('75')
      expect(qualifiedStaff.getQualifiedStaff).toHaveBeenCalledWith(1, [11, 31])
      expect(qualifiedStaff.getQualifiedStaff).toHaveBeenCalledWith(1, [22, 32])
      const AFTER_TREATMENT = new Date(`${START}Z`)
      AFTER_TREATMENT.setUTCMinutes(AFTER_TREATMENT.getUTCMinutes() + 60)
      const LATER = AFTER_TREATMENT.toISOString().slice(0, 19)
      expect(adds().map((a) => [a.SessionTypeId, a.StaffId, a.StartDateTime])).toEqual([
        [11, 55, START], [31, 55, LATER], [22, 66, START], [32, 66, LATER],
      ])
      const row = rows()[0]
      expect(row).toMatchObject({
        status: 'confirmed',
        mindbody_appointment_ids: [7001, 7002, 7003, 7004],
        total_duration: 75,
        total_requested: 4,
        total_booked: 4,
        therapist_name: 'Laura Gómez',
      })
      expect(row.services).toEqual([
          { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60, seat: 'booker', therapistName: 'Laura Gómez' },
          { sessionTypeId: 31, name: 'Exfoliación de pies', duration: 15, seat: 'booker', isAddon: true, therapistName: 'Laura Gómez' },
          { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60, seat: 'companion', therapistName: 'Ana Ríos' },
          { sessionTypeId: 32, name: 'Exfoliación de manos', duration: 15, seat: 'companion', isAddon: true, therapistName: 'Ana Ríos' },
        ])
      expect(JSON.stringify(row)).not.toContain('María')
      expect(wati.sendBookingConfirmation.mock.calls[0][0]).toMatchObject({
        services: ['💑 Cita en pareja con María: Mimosa Relax - 60 min + Exfoliación de pies / Piedras Calientes - 60 min + Exfoliación de manos'],
        totalDuration: 75,
      })
      expect(wati.sendBookingConfirmation.mock.calls[0][1]).toEqual({ secret: true, mask: ['María'] })
      const body = await res.json()
      expect(body).toMatchObject({ totalBooked: 4, totalRequested: 4 })
      expectNoNames()
    })

    it('the email fallback has one line per person', async () => {
      mindbody.addMultipleAppointments
        .mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, LAURA))
        .mockResolvedValueOnce(booked(7003, ANA)).mockResolvedValueOnce(booked(7004, ANA))
      wati.sendBookingConfirmation.mockResolvedValue({ result: false, error: 'HTTP 500' })
      email.isEmailConfigured.mockImplementation(() => true)
      email.sendEmail.mockResolvedValue({ ok: true })

      await bookForTwo(withAddons())

      const mail = email.sendEmail.mock.calls[0][0] as { html: string }
      expect(mail.html).toContain('Mimosa Relax - 60 min + Exfoliación de pies, Piedras Calientes - 60 min + Exfoliación de manos')
    })

    it.each([
      ['a total of 70 with treatments of 60 and add-ons of 15', { totalDuration: 70 }],
      ['a treatment of 75 with add-ons of 15 and 15', {
        services: [
          { sessionTypeId: 11, name: 'X - 75 min', duration: 75 },
          { sessionTypeId: 31, name: 'Exfoliación de pies', duration: 15 },
        ],
        totalDuration: 90,
        couples: { companionName: 'María', companionService: { sessionTypeId: 22, name: 'Y - 75 min', duration: 75 },
          companionAddon: { sessionTypeId: 32, name: 'Exfoliación de manos', duration: 15 } },
      }],
      ['add-ons of 15 and 10', { couples: { companionName: 'María',
        companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
        companionAddon: { sessionTypeId: 32, name: 'Exfoliación de manos', duration: 10 } } }],
      ['an add-on for one and none for the other', { couples: { companionName: 'María',
        companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 } } }],
      ['an add-on that is a treatment', { couples: { companionName: 'María',
        companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
        companionAddon: { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 15 } } }],
    ])('refuses %s with 400 and asks Mindbody nothing', async (_what, over) => {
      const res = await bookForTwo(withAddons(over))

      expect(res.status).toBe(400)
      expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
      expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
    })

    it('a failure with two leftovers: the FAIL- row holds both ids, each is logged by id', async () => {
      mindbody.addMultipleAppointments
        .mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, LAURA))
        .mockResolvedValueOnce(TAKEN)
      mindbody.removeAppointment.mockResolvedValue(false)

      const res = await bookForTwo(withAddons())

      expect(res.status).toBe(409)
      expect(rows()).toEqual([
        expect.objectContaining({
          status: 'failed', is_couples: true, mindbody_appointment_ids: expect.arrayContaining([7001, 7002]), total_booked: 2, total_requested: 4,
        }),
      ])
      expect(console.error).toHaveBeenCalledWith('Couples booking: an appointment could not be removed', { appointmentId: 7001, clientId: 222 })
      expect(console.error).toHaveBeenCalledWith('Couples booking: an appointment could not be removed', { appointmentId: 7002, clientId: 222 })
      expectNoNames()
    })
  })

  it('without add-ons, a therapist Mindbody does not name is filled from the qualified list', async () => {
    mindbody.addMultipleAppointments
      .mockResolvedValueOnce({ success: true, appointments: [{ Id: 7001, StaffId: 55 }] })
      .mockResolvedValueOnce({ success: true, appointments: [{ Id: 7002, StaffId: 66 }] })

    await bookForTwo()

    expect(rows()[0]).toMatchObject({
      therapist_name: 'Laura Gómez',
      total_requested: 2,
      total_booked: 2,
      services: [
        { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60, seat: 'booker', therapistName: 'Laura Gómez' },
        { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60, seat: 'companion', therapistName: 'Ana Ríos' },
      ],
    })
  })

  it('when the WhatsApp is not delivered, the email goes in its couples form', async () => {
    mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))
    wati.sendBookingConfirmation.mockResolvedValue({ result: false, error: 'HTTP 500' })
    email.isEmailConfigured.mockImplementation(() => true)
    email.sendEmail.mockResolvedValue({ ok: true })

    const res = await bookForTwo()

    expect(res.status).toBe(200)
    expect(email.sendEmail).toHaveBeenCalledTimes(1)
    const mail = email.sendEmail.mock.calls[0][0] as { to: string; html: string; kind: string }
    expect(mail).toMatchObject({ to: 'mariela.quintero@example.com', kind: 'booking' })
    expect(mail.html).toContain('💑 Cita en pareja')
    expect(mail.html).toContain('Mimosa Relax - 60 min, Piedras Calientes - 60 min')
    expect(rows()[0]).toMatchObject({ whatsapp_sent: false })
    expectNoNames()
  })
})

// The note of an offer from an email: only the site's own call (the reserve
// route, which checked the code) may put it on an appointment, and on a
// booking for two only on the booker's.
describe('POST /api/mindbody/book, an email offer on the note', () => {
  const theSitesOwnCredential = { Authorization: 'Bearer s3cret' }
  const OFFER = { name: '90 al precio de 60', code: 'M7K2QX' }
  const aMassage = (over: Record<string, unknown> = {}) => ({
    clientId: 222,
    locationId: 1,
    locationName: 'Mimosa Costa del Este',
    services: [
      { sessionTypeId: 11, duration: 60, name: 'Masaje Relajante' },
      { sessionTypeId: 31, duration: 15, name: 'Exfoliación de pies' },
    ],
    staffId: 55,
    staffRequested: false,
    startDateTime: '2030-01-10T10:00:00',
    ...over,
  })
  const notes = () =>
    mindbody.addMultipleAppointments.mock.calls.flatMap(([list]) => (list as Array<{ Notes: string }>).map((a) => a.Notes))

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    mindbody.getClientWithCustomFields.mockImplementation(async (id: string) => ({ ...CLIENT, Id: id, UniqueId: Number(id) }))
    mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }, { Id: 7002 }] })
    mindbody.getSessionTypes.mockResolvedValue([])
    wati.sendBookingConfirmation.mockResolvedValue({ result: true })
  })

  it("the site's own call: every appointment's note carries it, after the gift card", async () => {
    const res = await post(aMassage({ emailOffer: OFFER, giftCode: 'mo000024' }), theSitesOwnCredential)

    expect(res.status).toBe(200)
    expect(notes()).toEqual([
      'Reservado en línea | Gift card: MO000024 | Oferta email: 90 al precio de 60 (M7K2QX)',
      'Reservado en línea | Gift card: MO000024 | Oferta email: 90 al precio de 60 (M7K2QX)',
    ])
  })

  it('a browser (signed in) that sends one: ignored, the booking made without it', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(aMassage({ emailOffer: OFFER }))

    expect(res.status).toBe(200)
    expect(notes()).toEqual(['Reservado en línea', 'Reservado en línea'])
  })

  it('a browser with a wrong credential: ignored as well', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(aMassage({ emailOffer: OFFER }), { Authorization: 'Bearer guessed' })

    expect(res.status).toBe(200)
    expect(notes().join('\n')).not.toContain('Oferta email')
  })

  it.each([
    ['not an object', 'M7K2QX'],
    ['null', null],
    ['no name', { code: 'M7K2QX' }],
    ['an empty name', { name: '   ', code: 'M7K2QX' }],
    ['a name that is not text', { name: 42, code: 'M7K2QX' }],
    ['no code', { name: '90 al precio de 60' }],
    ['a code too short', { name: '90 al precio de 60', code: 'abc' }],
    ['a code with other characters', { name: '90 al precio de 60', code: 'M7K2QX | Gratis' }],
  ])("the site's own call with an offer that is %s: dropped, the booking made without it", async (_what, emailOffer) => {
    const res = await post(aMassage({ emailOffer }), theSitesOwnCredential)

    expect(res.status).toBe(200)
    expect(notes()).toEqual(['Reservado en línea', 'Reservado en línea'])
  })

  it('a name of 80 characters is taken, the code upper-cased', async () => {
    await post(aMassage({ emailOffer: { name: 'x'.repeat(80), code: 'm7k2qx' } }), theSitesOwnCredential)
    expect(notes()[0]).toBe(`Reservado en línea | Oferta email: ${'x'.repeat(80)} (M7K2QX)`)
  })

  it('a longer name is cut to 80 with …, never dropped', async () => {
    const res = await post(aMassage({ emailOffer: { name: 'x'.repeat(85), code: 'M7K2QX' } }), theSitesOwnCredential)
    expect(res.status).toBe(200)
    expect(notes()[0]).toBe(`Reservado en línea | Oferta email: ${'x'.repeat(79)}… (M7K2QX)`)
  })

  it("a | in the name is written / (the note's separator)", async () => {
    await post(aMassage({ emailOffer: { name: 'Masaje | Facial', code: 'M7K2QX' } }), theSitesOwnCredential)
    expect(notes()[0]).toBe('Reservado en línea | Oferta email: Masaje / Facial (M7K2QX)')
  })

  describe('a booking for two', () => {
    const LAURA = { Id: 55, FirstName: 'Laura', LastName: 'Gómez' }
    const ANA = { Id: 66, FirstName: 'Ana', LastName: 'Ríos' }
    const booked = (Id: number, Staff: { Id: number; FirstName: string; LastName: string }) =>
      ({ success: true, appointments: [{ Id, StaffId: Staff.Id, Staff }] })
    const forTwo = (over: Record<string, unknown> = {}) => ({
      clientId: 222,
      locationId: 1,
      locationName: 'Mimosa Costa del Este',
      startDateTime: '2030-01-10T10:00:00',
      services: [{ sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 }],
      staffRequested: false,
      totalDuration: 60,
      couples: {
        companionName: 'María',
        companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
      },
      emailOffer: OFFER,
      ...over,
    })

    beforeEach(() => {
      qualifiedStaff.getQualifiedStaff.mockReset().mockResolvedValue([
        { id: 55, name: 'Laura Gómez', imageUrl: null },
        { id: 66, name: 'Ana Ríos', imageUrl: null },
      ])
      vi.stubGlobal('fetch', async () =>
        new Response(JSON.stringify({ availableDates: [{ date: '2030-01-10', slots: [{ time: '10:00', availableStaffIds: [55, 66] }] }] })))
      mindbody.addMultipleAppointments.mockReset()
    })

    it("only the booker's note carries it, never the companion's", async () => {
      mindbody.addMultipleAppointments.mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, ANA))

      const res = await post(forTwo({ giftCode: 'mo000024' }), theSitesOwnCredential)

      expect(res.status).toBe(200)
      expect(notes()).toEqual([
        'Reservado en línea | Gift card: MO000024 | Oferta email: 90 al precio de 60 (M7K2QX) | Cita en pareja con María',
        'Reservado en línea | Gift card: MO000024 | Acompañante: María · cita en pareja de Mariela',
      ])
      expect(written()).not.toContain('María')
    })

    it("with add-ons: the booker's treatment and add-on carry it, neither of the companion's", async () => {
      mindbody.addMultipleAppointments
        .mockResolvedValueOnce(booked(7001, LAURA)).mockResolvedValueOnce(booked(7002, LAURA))
        .mockResolvedValueOnce(booked(7003, ANA)).mockResolvedValueOnce(booked(7004, ANA))

      const res = await post(forTwo({
        services: [
          { sessionTypeId: 11, name: 'Mimosa Relax - 60 min', duration: 60 },
          { sessionTypeId: 31, name: 'Exfoliación de pies', duration: 15 },
        ],
        totalDuration: 75,
        couples: {
          companionName: 'María',
          companionService: { sessionTypeId: 22, name: 'Piedras Calientes - 60 min', duration: 60 },
          companionAddon: { sessionTypeId: 32, name: 'Exfoliación de manos', duration: 15 },
        },
      }), theSitesOwnCredential)

      expect(res.status).toBe(200)
      const [mine, mineAddon, theirs, theirAddon] = notes()
      expect(mine).toContain('Oferta email: 90 al precio de 60 (M7K2QX)')
      expect(mineAddon).toContain('Oferta email: 90 al precio de 60 (M7K2QX)')
      expect(theirs).not.toContain('Oferta email')
      expect(theirAddon).not.toContain('Oferta email')
    })
  })
})

// A link-only promotion is booked only by the reserve route, with its own
// email's code. A browser names a promotion by its title alone and can carry
// no checked code: such a title books nothing (C1, final review).
describe('POST /api/mindbody/book, a link-only promotion named by a browser', () => {
  const theSitesOwnCredential = { Authorization: 'Bearer s3cret' }
  const aPromotion = (promotionName: string) => ({
    clientId: 222,
    locationId: 1,
    locationName: 'Mimosa Costa del Este',
    services: [{ sessionTypeId: 11, duration: 60, name: 'Masaje Relajante' }],
    staffId: 55,
    staffRequested: false,
    startDateTime: '2030-01-10T10:00:00',
    promotionName,
    promoServiceIds: [11],
  })
  const notes = () =>
    mindbody.addMultipleAppointments.mock.calls.flatMap(([list]) => (list as Array<{ Notes: string }>).map((a) => a.Notes))

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    mindbody.getClientWithCustomFields.mockImplementation(async (id: string) => ({ ...CLIENT, Id: id, UniqueId: Number(id) }))
    mindbody.addMultipleAppointments.mockResolvedValue({ success: true, appointments: [{ Id: 7001 }] })
    mindbody.getSessionTypes.mockResolvedValue([])
    wati.sendBookingConfirmation.mockResolvedValue({ result: true })
    world.tables.promotions = [
      { id: 'p1', title_es: 'Primera visita Arrocha', title_en: 'Arrocha first visit', hidden: true },
      { id: 'p2', title_es: 'Dos x uno', title_en: 'Two for one', hidden: false },
    ]
  })

  it('a browser naming a link-only promotion: 409 needs_link, nothing asked of Mindbody, nothing booked', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(aPromotion('Primera visita Arrocha'))

    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({
      offerRefusal: 'needs_link',
      error: 'Esta promoción solo se reserva desde el enlace de su correo, con su código.',
    })
    expect(mindbody.getClientWithCustomFields).not.toHaveBeenCalled()
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })

  it('a browser naming a listed promotion books it as before', async () => {
    signIn({ linkedClientId: 111 })

    const res = await post(aPromotion('Dos x uno'))

    expect(res.status).toBe(200)
    expect(notes()).toEqual(['Reservado en línea | Promo: Dos x uno'])
  })

  it("the site's own call (the reserve route checked the code) books the link-only promotion", async () => {
    const res = await post(aPromotion('Primera visita Arrocha'), theSitesOwnCredential)

    expect(res.status).toBe(200)
    expect(notes()).toEqual(['Reservado en línea | Promo: Primera visita Arrocha'])
  })

  it('when the promotions cannot be read: 500, nothing booked', async () => {
    signIn({ linkedClientId: 111 })
    // The promotions read fails; the session's profile read still answers.
    world.unreadableTables = ['promotions']

    const res = await post(aPromotion('Dos x uno'))

    expect(res.status).toBe(500)
    expect(mindbody.addMultipleAppointments).not.toHaveBeenCalled()
  })
})
