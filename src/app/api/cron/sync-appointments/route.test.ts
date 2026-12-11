import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

// The notices the appointment sync sends when the desk cancels, books or
// moves an appointment in Mindbody: by WhatsApp or, with no phone, by email.
// The real route, with the database, Mindbody, the WhatsApp sender and the
// email sender replaced.
//
// The desks type 6000-0000 for a client with no phone, and some numbers are
// saved with a digit missing. Neither can receive a WhatsApp: such a client
// is a client with no phone. The sender used to be asked anyway, and its
// refusal was written to the log (as an error for a cancellation or a change).

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const wati = vi.hoisted(() => ({
  sendBookingCancellation: vi.fn(),
  sendBookingConfirmation: vi.fn(),
  sendBookingChange: vi.fn(),
  isWatiConfigured: vi.fn(),
}))
const email = vi.hoisted(() => ({ sendEmail: vi.fn(), isEmailConfigured: vi.fn() }))
const mindbody = vi.hoisted(() => ({
  getLocations: vi.fn(),
  getStaffAppointments: vi.fn(),
  getClientWithCustomFields: vi.fn(),
  getSessionTypes: vi.fn(),
}))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(tables.current as FakeTables) }))
vi.mock('@/lib/booking/wati', () => wati)
vi.mock('@/lib/email/resend', () => email)
vi.mock('@/lib/booking/mindbody', () => mindbody)

import { GET } from './route'

const sync = () =>
  GET(new NextRequest('https://mimosa.example/api/cron/sync-appointments', { headers: { authorization: 'Bearer cron-secret' } }))

const NO_PHONE_NUMBER = '50760000000' // 6000-0000, what the desks type for a client with no phone
const COMPLETE = '50766124546'
const HOUR = 60 * 60 * 1000

/**
 * "Now" for the whole file, read once. Reading the clock on every call let two
 * appointments meant for the same time land a second apart when the clock
 * ticked between them (a pair then looked unmoved, an expected time missed by 1 s).
 * Every time here is hours or days away, so the sync's own clock reading a few
 * seconds later changes nothing.
 */
const NOW = Date.now()
/** A moment some hours from now, as the bookings table keeps it. */
const inHours = (h: number) => new Date(NOW + h * HOUR).toISOString()
/** The same moment as Mindbody writes it: the spa's clock, with no offset. */
const mindbodyTime = (h: number) => new Date(NOW + h * HOUR - 5 * HOUR).toISOString().slice(0, 19)

/** A confirmed booking three days from now, known to the site. */
const booking = (appointmentId: number, phone: string | null, emailAddress: string | null = 'mariela@example.com') => ({
  id: `booking-${appointmentId}`,
  status: 'confirmed',
  client_name: 'Mariela Quintero',
  client_phone: phone,
  client_email: emailAddress,
  location_id: 1,
  location_name: 'Mimosa Costa del Este',
  appointment_start: inHours(72),
  mindbody_appointment_ids: [appointmentId],
  services: [{ sessionTypeId: 77, name: 'Masaje relajante', duration: 60 }],
  therapist_name: null,
  staff_requested: false,
  is_couples: false,
  confirmation_number: `WEB-${appointmentId}`,
})
/** An appointment as Mindbody lists it. */
const appointment = (id: number, startsInHours: number, clientId = '100200') => ({
  Id: id,
  StartDateTime: mindbodyTime(startsInHours),
  EndDateTime: mindbodyTime(startsInHours + 1),
  Duration: 60,
  Status: 'Booked',
  LocationId: 1,
  SessionTypeId: 77,
  StaffId: 5,
  Staff: { Id: 5, FirstName: 'Ana', LastName: 'Reyes' },
  ClientId: clientId,
})
/** An old booking the sync once took from Mindbody: with one on record, new desk bookings are announced. */
const EARLIER_DESK_BOOKING = {
  id: 'booking-earlier',
  status: 'completed',
  confirmation_number: 'MB-1',
  appointment_start: inHours(-24 * 30),
  mindbody_appointment_ids: [1],
}
const mindbodyLists = (appointments: Array<Record<string, unknown>>) =>
  mindbody.getStaffAppointments.mockResolvedValue({ appointments, pagination: { TotalResults: appointments.length } })
const clientInMindbody = (phone: string | null, emailAddress: string | null) =>
  mindbody.getClientWithCustomFields.mockResolvedValue({
    Id: '100200',
    FirstName: 'Mariela',
    LastName: 'Quintero',
    MobilePhone: phone,
    Email: emailAddress,
  })

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  tables.current = { bookings: [] }
  mindbody.getLocations.mockReset().mockResolvedValue([{ Id: 1, Name: 'Mimosa Costa del Este' }])
  mindbody.getStaffAppointments.mockReset()
  mindbodyLists([])
  mindbody.getClientWithCustomFields.mockReset()
  mindbody.getSessionTypes.mockReset().mockResolvedValue([{ Id: 77, Name: 'Masaje relajante', ProgramId: 1 }])
  // The sender refuses a number that cannot receive, as the real one does.
  const send = async (d: { clientPhone: string }) =>
    isSendableWhatsAppNumber(d.clientPhone) ? { result: true } : { result: false, error: 'placeholder phone' }
  wati.sendBookingCancellation.mockReset().mockImplementation(send)
  wati.sendBookingConfirmation.mockReset().mockImplementation(send)
  wati.sendBookingChange.mockReset().mockImplementation(send)
  wati.isWatiConfigured.mockReset().mockReturnValue(true)
  email.sendEmail.mockReset().mockResolvedValue({ ok: true })
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  captureLog()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/sync-appointments, an appointment the desk cancelled', () => {
  it('tells a client with a complete number by WhatsApp', async () => {
    tables.current.bookings = [booking(9001, COMPLETE)]

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 1 })
    expect(wati.sendBookingCancellation).toHaveBeenCalledWith(expect.objectContaining({ clientPhone: COMPLETE }))
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('tells a client saved with the "no phone" number by email, without asking WhatsApp and without an error in the log', async () => {
    tables.current.bookings = [booking(9001, NO_PHONE_NUMBER)]

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 1 })
    expect(tables.current.bookings[0].status).toBe('cancelled')
    expect(wati.sendBookingCancellation).not.toHaveBeenCalled()
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela@example.com', kind: 'booking' }))
    expect(console.error).not.toHaveBeenCalled()
  })

  it('writes no error for such a client with no email either: there is nobody to tell', async () => {
    tables.current.bookings = [booking(9001, NO_PHONE_NUMBER, null)]

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 0 })
    expect(wati.sendBookingCancellation).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('GET /api/cron/sync-appointments, an appointment the desk booked', () => {
  beforeEach(() => {
    tables.current.bookings = [EARLIER_DESK_BOOKING]
    mindbodyLists([appointment(9100, 72)])
  })

  it('confirms it by WhatsApp to a client with a complete number', async () => {
    clientInMindbody('6612-4546', 'mariela@example.com')

    const res = await sync()

    expect(await res.json()).toMatchObject({ ingested: 1, staffConfirmationsSent: 1 })
    expect(wati.sendBookingConfirmation).toHaveBeenCalledWith(expect.objectContaining({ clientPhone: COMPLETE }))
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('confirms it by email to a client saved with the "no phone" number, without asking WhatsApp', async () => {
    clientInMindbody('6000-0000', 'mariela@example.com')

    const res = await sync()

    expect(await res.json()).toMatchObject({ ingested: 1, staffConfirmationsSent: 1 })
    expect(wati.sendBookingConfirmation).not.toHaveBeenCalled()
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela@example.com', kind: 'booking' }))
    expect(console.error).not.toHaveBeenCalled()
    // The booking keeps the number as Mindbody has it.
    expect(tables.current.bookings[1]).toMatchObject({ confirmation_number: 'MB-9100', client_phone: NO_PHONE_NUMBER, whatsapp_sent: false })
  })
})

describe('GET /api/cron/sync-appointments, an appointment the desk moved', () => {
  beforeEach(() => {
    // The same appointment, two hours later in Mindbody than on record.
    mindbodyLists([appointment(9200, 74)])
  })

  it('tells a client with a complete number by WhatsApp', async () => {
    tables.current.bookings = [booking(9200, COMPLETE)]

    const res = await sync()

    expect(await res.json()).toMatchObject({ rescheduled: 1, changeNoticesSent: 1 })
    expect(wati.sendBookingChange).toHaveBeenCalledWith(expect.objectContaining({ clientPhone: COMPLETE }))
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('tells a client saved with the "no phone" number by email, without asking WhatsApp and without an error in the log', async () => {
    tables.current.bookings = [booking(9200, NO_PHONE_NUMBER)]

    const res = await sync()

    expect(await res.json()).toMatchObject({ rescheduled: 1, changeNoticesSent: 1 })
    expect(wati.sendBookingChange).not.toHaveBeenCalled()
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela@example.com', kind: 'booking' }))
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('GET /api/cron/sync-appointments, a booking for two the site made', () => {
  /** A pair the site made: two appointments, booker and companion. */
  const pair = (ids: [number, number], confirmation = 'MIM-PAIR1') => ({
    ...booking(ids[0], COMPLETE),
    id: 'booking-pair',
    confirmation_number: confirmation,
    is_couples: true,
    mindbody_appointment_ids: ids,
    services: [
      { sessionTypeId: 77, name: 'Masaje relajante', duration: 60, seat: 'booker', therapistName: 'Ana' },
      { sessionTypeId: 77, name: 'Masaje relajante', duration: 60, seat: 'companion', therapistName: 'Eva' },
    ],
  })

  it('is not cancelled while the second appointment is still in Mindbody', async () => {
    tables.current.bookings = [pair([9301, 9302])]
    mindbodyLists([appointment(9302, 72)])

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 0, cancellationNoticesSent: 0 })
    expect(tables.current.bookings[0].status).toBe('confirmed')
    expect(wati.sendBookingCancellation).not.toHaveBeenCalled()
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('is cancelled, with one notice, when both appointments are gone', async () => {
    tables.current.bookings = [pair([9301, 9302])]

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 1 })
    expect(tables.current.bookings[0].status).toBe('cancelled')
    expect(wati.sendBookingCancellation).toHaveBeenCalledTimes(1)
  })

  it('is not cancelled while the first appointment is still in Mindbody and the second is gone', async () => {
    tables.current.bookings = [pair([9301, 9302])]
    mindbodyLists([appointment(9301, 72)])

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 0, cancellationNoticesSent: 0 })
    expect(tables.current.bookings[0].status).toBe('confirmed')
    expect(wati.sendBookingCancellation).not.toHaveBeenCalled()
  })

  it('is left as it was, with no message, when only the booker\'s appointment was moved', async () => {
    tables.current.bookings = [pair([9301, 9302])]
    const before = { ...tables.current.bookings[0] }
    mindbodyLists([appointment(9301, 74), appointment(9302, 72)])

    const res = await sync()

    expect(await res.json()).toMatchObject({ rescheduled: 0, changeNoticesSent: 0 })
    expect(tables.current.bookings[0]).toEqual(before)
    expect(wati.sendBookingChange).not.toHaveBeenCalled()
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('is updated, with one change message, when both appointments moved to the same new time', async () => {
    tables.current.bookings = [pair([9301, 9302])]
    mindbodyLists([appointment(9301, 74), appointment(9302, 74)])

    const res = await sync()

    expect(await res.json()).toMatchObject({ rescheduled: 1, changeNoticesSent: 1 })
    expect(wati.sendBookingChange).toHaveBeenCalledTimes(1)
    expect(new Date(tables.current.bookings[0].appointment_start as string).getTime()).toBe(
      new Date(`${mindbodyTime(74)}-05:00`).getTime()
    )
  })

  it('an MB- couples row whose first appointment is gone is cancelled as before', async () => {
    tables.current.bookings = [pair([9301, 9302], 'MB-9301')]
    mindbodyLists([appointment(9302, 72)])

    const res = await sync()

    expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 1 })
    expect(tables.current.bookings[0].status).toBe('cancelled')
    expect(wati.sendBookingCancellation).toHaveBeenCalledTimes(1)
  })

  describe('with add-ons (four appointments)', () => {
    const chain = (ids: [number, number, number, number]) => ({
      ...booking(ids[0], COMPLETE),
      id: 'booking-pair4',
      confirmation_number: 'MIM-PAIR4',
      is_couples: true,
      mindbody_appointment_ids: ids,
      services: [
        { sessionTypeId: 77, name: 'Masaje relajante', duration: 60, seat: 'booker', therapistName: 'Ana' },
        { sessionTypeId: 88, name: 'Reflexología', duration: 15, seat: 'booker', therapistName: 'Ana', isAddon: true },
        { sessionTypeId: 77, name: 'Masaje relajante', duration: 60, seat: 'companion', therapistName: 'Eva' },
        { sessionTypeId: 88, name: 'Exfoliación', duration: 15, seat: 'companion', therapistName: 'Eva', isAddon: true },
      ],
    })

    it('is not cancelled while only the booker\'s add-on is in Mindbody', async () => {
      tables.current.bookings = [chain([9401, 9402, 9403, 9404])]
      mindbodyLists([appointment(9402, 73)])

      const res = await sync()

      expect(await res.json()).toMatchObject({ upcomingCancelled: 0, cancellationNoticesSent: 0 })
      expect(tables.current.bookings[0].status).toBe('confirmed')
      expect(wati.sendBookingCancellation).not.toHaveBeenCalled()
    })

    it('is cancelled once when none of the four is in Mindbody', async () => {
      tables.current.bookings = [chain([9401, 9402, 9403, 9404])]

      const res = await sync()

      expect(await res.json()).toMatchObject({ upcomingCancelled: 1, cancellationNoticesSent: 1 })
      expect(tables.current.bookings[0].status).toBe('cancelled')
      expect(wati.sendBookingCancellation).toHaveBeenCalledTimes(1)
    })

    it('is rescheduled when both treatments and both add-ons moved: one notice naming both chains, length 75', async () => {
      tables.current.bookings = [chain([9401, 9402, 9403, 9404])]
      mindbodyLists([appointment(9401, 74), appointment(9402, 75), appointment(9403, 74), appointment(9404, 75)])

      const res = await sync()

      expect(await res.json()).toMatchObject({ rescheduled: 1, changeNoticesSent: 1 })
      expect(new Date(tables.current.bookings[0].appointment_start as string).getTime()).toBe(
        new Date(`${mindbodyTime(74)}-05:00`).getTime()
      )
      expect(wati.sendBookingChange).toHaveBeenCalledTimes(1)
      expect(wati.sendBookingChange).toHaveBeenCalledWith(
        expect.objectContaining({
          services: ['💑 Cita en pareja: Masaje relajante + Reflexología / Masaje relajante + Exfoliación'],
          totalDuration: 75,
        })
      )
    })
  })
})
