import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

// The reminder of tomorrow's appointment, by WhatsApp or, with no phone, by
// email. The real route, with the database, the WhatsApp sender, the email
// sender and Mindbody replaced. The log names a reminder by its booking and
// its appointment: the client's phone and email go to the senders alone.

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const wati = vi.hoisted(() => ({ sendBookingReminder: vi.fn() }))
const email = vi.hoisted(() => ({ sendEmail: vi.fn(), isEmailConfigured: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(tables.current as FakeTables) }))
vi.mock('@/lib/booking/wati', () => wati)
vi.mock('@/lib/email/resend', () => email)
vi.mock('@/lib/booking/mindbody', () => ({ getStaffAppointments: vi.fn() }))

import { getStaffAppointments } from '@/lib/booking/mindbody'
import { GET } from './route'

const BOOKING = {
  client_name: 'Mariela Quintero',
  client_phone: '50766124546',
  client_email: 'mariela.quintero@example.com',
  location_id: 1,
  location_name: 'Mimosa Costa del Este',
  appointment_start: '2030-01-10T10:00:00',
  reminder_sent: false,
  mindbody_appointment_ids: [555001],
  services: [],
  is_couples: false,
}

/** The reminder of one booking, asked for by its id (the manual run, which skips the time window). */
const remind = (bookingId: string) =>
  GET(
    new NextRequest(`https://mimosa.example/api/cron/reminders?bookingId=${bookingId}`, {
      headers: { authorization: 'Bearer cron-secret' },
    })
  )

let written: () => string
const expectNothingPersonal = () => {
  for (const piece of ['Mariela', 'Quintero', 'mariela.quintero', 'example.com', '66124546']) {
    expect(written()).not.toContain(piece)
  }
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  tables.current = {
    bookings: [
      { id: 'booking-with-phone', ...BOOKING },
      { id: 'booking-without-phone', ...BOOKING, client_phone: null },
    ],
  }
  wati.sendBookingReminder.mockReset().mockResolvedValue({ result: true })
  email.sendEmail.mockReset().mockResolvedValue({ ok: true })
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  written = captureLog()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/reminders', () => {
  it('sends the WhatsApp reminder to the phone, and logs the booking and the appointment without the phone', async () => {
    const res = await remind('booking-with-phone')

    expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
    expect(wati.sendBookingReminder).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: 'Mariela Quintero', clientPhone: '50766124546', appointmentId: '555001' })
    )
    expect(tables.current.bookings[0].reminder_sent).toBe(true)
    expect(written()).toContain('Reminder sent for booking booking-with-phone (apptId: 555001)')
    expectNothingPersonal()
  })

  it('sends the reminder by email to a client with no phone, and logs the booking without the address', async () => {
    const res = await remind('booking-without-phone')

    expect(await res.json()).toEqual({ sent: 0, emailed: 1, failed: 0, cancelled: 0 })
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela.quintero@example.com', kind: 'booking' }))
    expect(tables.current.bookings[1].reminder_sent).toBe(true)
    expect(written()).toContain('Reminder EMAIL sent for booking booking-without-phone')
    expectNothingPersonal()
  })

  // The desks type 6000-0000 for a client with no phone, and some numbers are
  // saved with a digit missing. Neither can receive a WhatsApp: such a client
  // is a client with no phone. The sender used to be asked anyway, and its
  // refusal was written to the log as an error at every run of the job.
  describe('for a client whose number cannot receive WhatsApp', () => {
    beforeEach(() => {
      // The sender refuses these numbers, as the real one does.
      wati.sendBookingReminder.mockImplementation(async (d: { clientPhone: string }) =>
        isSendableWhatsAppNumber(d.clientPhone) ? { result: true } : { result: false, error: 'placeholder phone' }
      )
    })

    it.each([
      ['the desks\' "no phone" number', '50760000000'],
      ['a number with a digit missing', '5076612454'],
    ])('sends the reminder by email for %s, without asking WhatsApp and without an error in the log', async (_what, phone) => {
      tables.current.bookings = [{ id: 'booking-no-number', ...BOOKING, client_phone: phone }]

      const res = await remind('booking-no-number')

      expect(await res.json()).toEqual({ sent: 0, emailed: 1, failed: 0, cancelled: 0 })
      expect(wati.sendBookingReminder).not.toHaveBeenCalled()
      expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela.quintero@example.com', kind: 'booking' }))
      expect(tables.current.bookings[0].reminder_sent).toBe(true)
      expect(console.error).not.toHaveBeenCalled()
      expect(written()).not.toContain(phone)
    })

    it('counts the reminder as not sent when there is no email either, and writes no error', async () => {
      tables.current.bookings = [{ id: 'booking-no-number', ...BOOKING, client_phone: '50760000000', client_email: null }]

      const res = await remind('booking-no-number')

      expect(await res.json()).toEqual({ sent: 0, emailed: 0, failed: 1, cancelled: 0 })
      expect(wati.sendBookingReminder).not.toHaveBeenCalled()
      expect(email.sendEmail).not.toHaveBeenCalled()
      expect(tables.current.bookings[0].reminder_sent).toBe(false)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('still sends the WhatsApp to a complete number', async () => {
      const res = await remind('booking-with-phone')

      expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
      expect(wati.sendBookingReminder).toHaveBeenCalledTimes(1)
    })
  })
})

// The normal run (no booking asked for): the appointments of tomorrow are
// checked against Mindbody first.
describe('GET /api/cron/reminders, the run that checks Mindbody', () => {
  const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const run = () =>
    GET(new NextRequest('https://mimosa.example/api/cron/reminders', { headers: { authorization: 'Bearer cron-secret' } }))
  const mindbodyHas = (...ids: number[]) =>
    vi.mocked(getStaffAppointments).mockResolvedValue({
      appointments: ids.map((Id) => ({ Id })),
      pagination: { TotalResults: ids.length },
    } as never)
  const pair = (confirmation = 'MIM-PAIR1') => ({
    id: 'booking-pair',
    ...BOOKING,
    appointment_start: tomorrow(),
    confirmation_number: confirmation,
    is_couples: true,
    status: 'confirmed',
    mindbody_appointment_ids: [777001, 777002],
    services: [
      { name: 'Masaje relajante', seat: 'booker', therapistName: 'Ana' },
      { name: 'Masaje relajante', seat: 'companion', therapistName: 'Eva' },
    ],
  })

  it('reminds a pair whose first appointment is gone, with the link of the second', async () => {
    tables.current.bookings = [pair()]
    mindbodyHas(777002)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
    expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '777002' }))
  })

  it('reminds a pair whose two appointments are both there, with the link of the first', async () => {
    tables.current.bookings = [pair()]
    mindbodyHas(777001, 777002)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
    expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '777001' }))
  })

  it('reminds a pair whose second appointment is gone, with the link of the first', async () => {
    tables.current.bookings = [pair()]
    mindbodyHas(777001)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
    expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '777001' }))
  })

  it('marks a pair cancelled and sends nothing when both appointments are gone', async () => {
    tables.current.bookings = [pair()]
    mindbodyHas(123)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 0, emailed: 0, failed: 0, cancelled: 1 })
    expect(tables.current.bookings[0].status).toBe('cancelled')
    expect(wati.sendBookingReminder).not.toHaveBeenCalled()
  })

  it('treats an MB- couples row as before: first appointment gone means cancelled', async () => {
    tables.current.bookings = [pair('MB-777001')]
    mindbodyHas(777002)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 0, emailed: 0, failed: 0, cancelled: 1 })
    expect(wati.sendBookingReminder).not.toHaveBeenCalled()
  })

  it('reminds a single booking with its one appointment, as before', async () => {
    tables.current.bookings = [{ id: 'booking-single', ...BOOKING, appointment_start: tomorrow(), status: 'confirmed' }]
    mindbodyHas(555001)

    const res = await run()

    expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
    expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '555001' }))
  })

  describe('a pair with add-ons (four appointments)', () => {
    const chain = () => ({
      ...pair(),
      mindbody_appointment_ids: [777001, 777002, 777003, 777004],
      services: [
        { name: 'Masaje relajante', seat: 'booker', therapistName: 'Ana' },
        { name: 'Reflexología', seat: 'booker', therapistName: 'Ana', isAddon: true },
        { name: 'Masaje relajante', seat: 'companion', therapistName: 'Eva' },
        { name: 'Exfoliación', seat: 'companion', therapistName: 'Eva', isAddon: true },
      ],
    })

    it('is not cancelled while only an add-on is there, and its link is the first treatment', async () => {
      tables.current.bookings = [chain()]
      mindbodyHas(777004)

      const res = await run()

      expect(await res.json()).toEqual({ sent: 1, emailed: 0, failed: 0, cancelled: 0 })
      expect(tables.current.bookings[0].status).toBe('confirmed')
      expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '777001' }))
    })

    it('links the second treatment when the booker\'s are gone', async () => {
      tables.current.bookings = [chain()]
      mindbodyHas(777003, 777004)

      await run()

      expect(wati.sendBookingReminder).toHaveBeenCalledWith(expect.objectContaining({ appointmentId: '777003' }))
    })

    it('is cancelled when none of the four is there', async () => {
      tables.current.bookings = [chain()]
      mindbodyHas(123)

      const res = await run()

      expect(await res.json()).toEqual({ sent: 0, emailed: 0, failed: 0, cancelled: 1 })
    })
  })
})
