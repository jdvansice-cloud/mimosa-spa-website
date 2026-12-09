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
vi.mock('@/lib/email/resend', () => ({ isEmailConfigured: () => false, sendEmail: vi.fn() }))

const replacement = vi.hoisted(() => ({ rescheduleTarget: vi.fn() }))
vi.mock('@/lib/booking/rescheduleTarget', () => replacement)

vi.mock('@/lib/supabase/server', async () => (await import('@/lib/testing/portalWorld')).supabaseServerModule)
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/portalWorld')).supabaseModule)

import { POST } from './route'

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
