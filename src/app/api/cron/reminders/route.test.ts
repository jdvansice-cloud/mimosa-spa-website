import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'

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
})
