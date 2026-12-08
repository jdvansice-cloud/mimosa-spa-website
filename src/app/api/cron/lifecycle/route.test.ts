import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

// The daily welcome, first-visit thanks and birthday greeting, by WhatsApp
// and by email. The real route, with the database, Mindbody, the WhatsApp
// sender and the email sender replaced.
//
// The desks type 6000-0000 for a client with no phone, and some numbers are
// saved with a digit missing. Neither can receive a WhatsApp: such a client
// is a client with no phone. The sender used to be asked anyway, and each
// refusal was written to the log as an error (about 30 a day, nearly all
// welcomes of clients typed at a desk with a name and nothing else).

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const wati = vi.hoisted(() => ({
  sendWelcome: vi.fn(),
  sendFirstVisitThanks: vi.fn(),
  sendBirthday: vi.fn(),
  isWatiConfigured: vi.fn(),
}))
const email = vi.hoisted(() => ({ sendEmail: vi.fn(), isEmailConfigured: vi.fn() }))
const mindbody = vi.hoisted(() => ({ getClients: vi.fn(), getClientVisits: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fakeSupabase(tables.current as FakeTables) }))
vi.mock('@/lib/booking/wati', () => wati)
vi.mock('@/lib/email/resend', () => email)
vi.mock('@/lib/booking/mindbody', () => mindbody)

import { GET } from './route'

const run = () =>
  GET(new NextRequest('https://mimosa.example/api/cron/lifecycle', { headers: { authorization: 'Bearer cron-secret' } }))

const NO_PHONE_NUMBER = '60000000' // what the desks type for a client with no phone
const DIGIT_MISSING = '6612454'
const COMPLETE = '66124546'

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
/** Today in Panama as the month and day the table keeps for birthdays (1210 = 10 December). */
const todayInPanama = () => {
  const panama = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Panama' }))
  return (panama.getMonth() + 1) * 100 + panama.getDate()
}

/** A client created yesterday: due a welcome. */
const newClient = (id: string, phone: string | null, emailAddress: string | null) => ({
  id,
  first_name: 'Mariela',
  email: emailAddress,
  phone,
  creation_date: daysAgo(1),
  birth_md: null,
  birth_date: null,
})
/** A client of long standing whose birthday is today. */
const birthdayClient = (id: string, phone: string | null, emailAddress: string | null) => ({
  id,
  first_name: 'Mariela',
  email: emailAddress,
  phone,
  creation_date: daysAgo(200),
  birth_md: todayInPanama(),
  birth_date: '1990-01-01',
})
/** A visit completed yesterday by a client with no earlier visit. */
const firstVisit = (clientId: string, phone: string | null, emailAddress: string | null) => ({
  id: `booking-${clientId}`,
  status: 'completed',
  mindbody_client_id: clientId,
  client_name: 'Mariela Quintero',
  client_email: emailAddress,
  client_phone: phone,
  location_id: 1,
  appointment_start: daysAgo(1),
})

const ledger = () => tables.current.lifecycle_notifications

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  tables.current = {
    mb_clients: [],
    bookings: [],
    lifecycle_notifications: [],
    // The copy of Mindbody's clients is complete: nothing more to bring.
    lifecycle_state: [{ key: 'client_backfill', value: { done: true } }],
  }
  mindbody.getClients.mockReset().mockResolvedValue({ clients: [], pagination: { TotalResults: 0 } })
  mindbody.getClientVisits.mockReset().mockResolvedValue({ visits: [], pagination: { TotalResults: 0 } })
  // The sender refuses a number that cannot receive, as the real one does.
  const send = async (d: { clientPhone: string }) =>
    isSendableWhatsAppNumber(d.clientPhone) ? { result: true } : { result: false, error: 'placeholder phone' }
  wati.sendWelcome.mockReset().mockImplementation(send)
  wati.sendFirstVisitThanks.mockReset().mockImplementation(send)
  wati.sendBirthday.mockReset().mockImplementation(send)
  wati.isWatiConfigured.mockReset().mockReturnValue(true)
  email.sendEmail.mockReset().mockResolvedValue({ ok: true })
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  captureLog()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/lifecycle, the welcome', () => {
  it('goes by WhatsApp and by email to a new client with a complete number and an email', async () => {
    tables.current.mb_clients = [newClient('1001', COMPLETE, 'mariela@example.com')]

    const res = await run()

    expect(await res.json()).toMatchObject({ welcomesSent: 1 })
    expect(wati.sendWelcome).toHaveBeenCalledWith({ clientName: 'Mariela', clientPhone: '50766124546' })
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'mariela@example.com', kind: 'relation' }))
    expect(ledger()).toEqual([expect.objectContaining({ client_key: '1001', kind: 'welcome', channel_wa: true, channel_email: true })])
    expect(console.error).not.toHaveBeenCalled()
  })

  it.each([
    ['the desks\' "no phone" number', NO_PHONE_NUMBER],
    ['a number with a digit missing', DIGIT_MISSING],
    ['a number of the United States written without its country code', '3055550142'],
  ])('goes by email alone to a new client saved with %s, without asking WhatsApp and without an error in the log', async (_what, phone) => {
    tables.current.mb_clients = [newClient('1002', phone, 'mariela@example.com')]

    const res = await run()

    expect(await res.json()).toMatchObject({ welcomesSent: 1 })
    expect(wati.sendWelcome).not.toHaveBeenCalled()
    expect(email.sendEmail).toHaveBeenCalledTimes(1)
    expect(ledger()).toEqual([expect.objectContaining({ client_key: '1002', kind: 'welcome', channel_wa: false, channel_email: true })])
    expect(console.error).not.toHaveBeenCalled()
  })

  it('leaves alone a new client with that number and no email: nothing is sent, nothing is marked, nothing is logged as an error', async () => {
    tables.current.mb_clients = [newClient('1003', NO_PHONE_NUMBER, null)]

    const res = await run()

    expect(await res.json()).toMatchObject({ welcomesSent: 0 })
    expect(wati.sendWelcome).not.toHaveBeenCalled()
    expect(email.sendEmail).not.toHaveBeenCalled()
    // Like a client with no phone at all: not marked as welcomed, so a number
    // corrected at the desk within the three days still gets its welcome.
    expect(ledger()).toEqual([])
    expect(console.error).not.toHaveBeenCalled()
  })

  it('still writes an error when WhatsApp refuses a complete number', async () => {
    tables.current.mb_clients = [newClient('1004', COMPLETE, null)]
    wati.sendWelcome.mockResolvedValue({ result: false, error: 'HTTP 500: the template was refused' })

    const res = await run()

    expect(await res.json()).toMatchObject({ welcomesSent: 0 })
    expect(console.error).toHaveBeenCalledWith('Welcome WA failed for 1004:', expect.stringContaining('the template was refused'))
  })
})

describe('GET /api/cron/lifecycle, the thanks for a first visit', () => {
  it('goes by email alone to a client saved with the "no phone" number, without asking WhatsApp and without an error in the log', async () => {
    tables.current.bookings = [firstVisit('2001', `507${NO_PHONE_NUMBER}`, 'mariela@example.com')]

    const res = await run()

    expect(await res.json()).toMatchObject({ firstVisitsSent: 1 })
    expect(wati.sendFirstVisitThanks).not.toHaveBeenCalled()
    expect(email.sendEmail).toHaveBeenCalledTimes(1)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('goes by WhatsApp to a complete number', async () => {
    tables.current.bookings = [firstVisit('2002', `507${COMPLETE}`, null)]

    const res = await run()

    expect(await res.json()).toMatchObject({ firstVisitsSent: 1 })
    expect(wati.sendFirstVisitThanks).toHaveBeenCalledWith(expect.objectContaining({ clientName: 'Mariela', clientPhone: '50766124546' }))
  })
})

describe('GET /api/cron/lifecycle, the birthday greeting', () => {
  it('leaves alone a client saved with the "no phone" number and no email: nothing is sent, marked or logged as an error', async () => {
    tables.current.mb_clients = [birthdayClient('3001', NO_PHONE_NUMBER, null)]

    const res = await run()

    expect(await res.json()).toMatchObject({ birthdaysSent: 0 })
    expect(wati.sendBirthday).not.toHaveBeenCalled()
    expect(ledger()).toEqual([])
    expect(console.error).not.toHaveBeenCalled()
  })

  it('goes by WhatsApp to a complete number', async () => {
    tables.current.mb_clients = [birthdayClient('3002', COMPLETE, null)]

    const res = await run()

    expect(await res.json()).toMatchObject({ birthdaysSent: 1 })
    expect(wati.sendBirthday).toHaveBeenCalledWith({ clientName: 'Mariela', clientPhone: '50766124546' })
  })
})
