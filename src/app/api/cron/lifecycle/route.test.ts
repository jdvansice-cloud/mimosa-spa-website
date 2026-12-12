import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeOptions, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutColumns, withoutTable } from '@/lib/testing/missingColumn'
import { captureLog } from '@/lib/testing/writtenLog'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'
import { isHoldout } from '@/lib/mailer/audience'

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
// What the database double is given and wrapped in (a table or column the database does not have yet).
const db = vi.hoisted(() => ({ options: {} as unknown, wrap: (c: unknown) => c }))
const wati = vi.hoisted(() => ({
  sendWelcome: vi.fn(),
  sendFirstVisitThanks: vi.fn(),
  sendBirthday: vi.fn(),
  isWatiConfigured: vi.fn(),
}))
const email = vi.hoisted(() => ({ sendEmail: vi.fn(), isEmailConfigured: vi.fn() }))
const mindbody = vi.hoisted(() => ({ getClients: vi.fn(), getClientVisits: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => db.wrap(fakeSupabase(tables.current as FakeTables, db.options as FakeOptions)),
}))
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
  vi.stubEnv('MAILER_SECRET', '')
  db.options = {}
  db.wrap = (c) => c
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

// ---------------------------------------------------------------------------
// The mailer (offer emails). The sync keeps Mindbody's "send promotional
// emails" flag, and its turning to "no" is recorded once as the address's
// answer. The birthday email gives way to the planner's birthday gift for a
// client who said yes; any client who said no gets no lifecycle email; and
// each lifecycle email carries the "Darme de baja" footer and headers once
// MAILER_SECRET is set. Before the mailer's migration all of it is inert.
// ---------------------------------------------------------------------------

const OFFER = { offerName: 'Facial express', shortText: '', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: null }
const mailerSettings = (birthday: FakeRow = {}, global: FakeRow = {}) => [
  { key: 'birthday', value: { enabled: true, offer: OFFER, ...birthday } },
  { key: 'second_visit', value: { enabled: false, offer: OFFER } },
  { key: 'winback', value: { enabled: false, offer: OFFER } },
  { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: null, ...global } },
]
const yes = (address: string) => ({ id: `c-${address}`, email: address, status: 'yes', source: 'signin', at: '2026-12-01T10:00:00Z' })
const no = (address: string) => ({ id: `n-${address}`, email: address, status: 'no', source: 'unsubscribe', at: '2026-12-02T10:00:00Z' })
/** A client id from `from` up whose birthday comparison-group draw is `holdout`. */
const birthdayId = (holdout: boolean, from = 3100): string => {
  for (let n = from; ; n++) if (isHoldout(String(n), 'birthday') === holdout) return String(n)
}
const emailCalls = () => email.sendEmail.mock.calls.map((c) => c[0] as { to: string; html: string; headers?: Record<string, string> })

/** A Mindbody client as /client/clients answers, last changed long ago (no welcome due). */
const mbClient = (id: string, over: Record<string, unknown> = {}) => ({
  Id: id,
  FirstName: 'Ana',
  LastName: 'Pérez',
  Email: `client${id}@example.com`,
  MobilePhone: null,
  BirthDate: null,
  CreationDate: '2025-01-01T00:00:00',
  ...over,
})
const storedClient = (id: string, over: FakeRow = {}) => ({
  id,
  first_name: 'Ana',
  email: `client${id}@example.com`,
  phone: null,
  creation_date: daysAgo(400),
  birth_md: null,
  birth_date: null,
  ...over,
})
const syncs = (clients: unknown[]) =>
  mindbody.getClients.mockResolvedValueOnce({ clients, pagination: { TotalResults: clients.length } })
const consents = () => tables.current.email_consents ?? []
const stored = (id: string) => tables.current.mb_clients.find((c) => c.id === id)

describe('GET /api/cron/lifecycle, the client sync and Mindbody\'s promotional-email flag', () => {
  it('a flag turned from yes to no records one "no" for the address, from Mindbody', async () => {
    tables.current.mb_clients = [storedClient('5001', { promo_email_ok: true, email: 'ana@example.com' })]
    tables.current.email_consents = []
    syncs([mbClient('5001', { Email: ' Ana@Example.com ', SendPromotionalEmails: false })])

    const res = await run()

    expect(await res.json()).toMatchObject({ syncedClients: 1 })
    expect(stored('5001')).toMatchObject({ promo_email_ok: false })
    expect(consents()).toEqual([
      expect.objectContaining({ email: 'ana@example.com', client_id: '5001', status: 'no', source: 'mindbody_no' }),
    ])
  })

  // Unticked is Mindbody's default here (98% of client records, every new
  // one): only a box seen ticked and then unticked is the client's "no".
  it.each([
    ['a client new to the copy', undefined],
    ['a client whose flag was not known', null],
  ])('%s whose flag is unticked: the flag is stored, no "no" is recorded', async (_who, before) => {
    tables.current.mb_clients = before === undefined ? [] : [storedClient('5002', { promo_email_ok: before })]
    tables.current.email_consents = []
    syncs([mbClient('5002', { SendPromotionalEmails: false })])

    await run()

    expect(stored('5002')).toMatchObject({ promo_email_ok: false })
    expect(consents()).toEqual([])
  })

  it('a new client with the box unticked and no answer recorded still gets the welcome email', async () => {
    vi.stubEnv('MAILER_SECRET', 'mailer-secret')
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.email_consents = []
    syncs([mbClient('5011', { FirstName: 'Lucía', CreationDate: daysAgo(1), SendPromotionalEmails: false })])

    const res = await run()

    expect(await res.json()).toMatchObject({ syncedClients: 1, welcomesSent: 1 })
    expect(consents()).toEqual([])
    expect(emailCalls()).toEqual([expect.objectContaining({ to: 'client5011@example.com', kind: 'relation' })])
    expect(emailCalls()[0].html).toContain('Lucía')
  })

  it.each([
    ['no stays no', false, false],
    ['yes stays yes', true, true],
    ['not known turns yes', null, true],
  ])('%s: nothing is recorded', async (_what, before, after) => {
    tables.current.mb_clients = [storedClient('5003', { promo_email_ok: before })]
    tables.current.email_consents = []
    syncs([mbClient('5003', { SendPromotionalEmails: after })])

    await run()

    expect(stored('5003')).toMatchObject({ promo_email_ok: after })
    expect(consents()).toEqual([])
  })

  it('a client Mindbody sends without the flag keeps the flag stored', async () => {
    tables.current.mb_clients = [storedClient('5004', { promo_email_ok: false })]
    tables.current.email_consents = []
    syncs([mbClient('5004', { FirstName: 'Anabel' })])

    await run()

    expect(stored('5004')).toMatchObject({ first_name: 'Anabel', promo_email_ok: false })
    expect(consents()).toEqual([])
  })

  it('a "no" that cannot be recorded leaves the flag as it was, so the next run records it', async () => {
    tables.current.mb_clients = [storedClient('5005', { promo_email_ok: true })]
    tables.current.email_consents = []
    db.options = { writeFails: (table: string) => table === 'email_consents' }
    syncs([mbClient('5005', { FirstName: 'Anabel', SendPromotionalEmails: false })])

    await run()

    expect(stored('5005')).toMatchObject({ first_name: 'Anabel', promo_email_ok: true })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('5005'))
    expect(String((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls)).not.toMatch(/@/)
  })

  it('before the migration (no promo_email_ok column) every client is still written, without the flag, and no "no" is recorded', async () => {
    tables.current.mb_clients = [storedClient('5006', { first_name: 'Old' })]
    tables.current.email_consents = []
    db.wrap = (c) => withoutPromoColumn(c as SupabaseClient)
    syncs([
      mbClient('5006', { FirstName: 'New', SendPromotionalEmails: false }),
      mbClient('5007', { SendPromotionalEmails: false }),
      mbClient('5008', { SendPromotionalEmails: true }),
    ])

    const res = await run()

    expect(await res.json()).toMatchObject({ syncedClients: 3 })
    expect(tables.current.mb_clients.map((c) => c.id).sort()).toEqual(['5006', '5007', '5008'])
    expect(stored('5006')).toMatchObject({ first_name: 'New' })
    expect(tables.current.mb_clients.some((c) => 'promo_email_ok' in c)).toBe(false)
    expect(consents()).toEqual([])
  })

  it('a write refused for the missing column is made once more without it: every client is kept', async () => {
    tables.current.mb_clients = [storedClient('5009', { first_name: 'Old' })]
    tables.current.email_consents = []
    db.wrap = (c) => withoutPromoColumn(c as SupabaseClient, { reads: true })
    syncs([mbClient('5009', { FirstName: 'New', SendPromotionalEmails: true }), mbClient('5010', { SendPromotionalEmails: true })])

    const res = await run()

    expect(await res.json()).toMatchObject({ syncedClients: 2 })
    expect(stored('5009')).toMatchObject({ first_name: 'New' })
    expect(stored('5010')).toMatchObject({ first_name: 'Ana' })
    expect(console.error).not.toHaveBeenCalled()
  })
})

/**
 * mb_clients before the mailer's migration: a read naming promo_email_ok
 * answers 42703, and a write carrying it PGRST204 (and is not stored), as
 * PostgREST answers. With `reads: true` only the write is refused (the
 * column is there but PostgREST's schema cache does not know it yet).
 */
function withoutPromoColumn(client: SupabaseClient, { reads = false } = {}): SupabaseClient {
  const base = reads ? client : withoutColumns(client, 'mb_clients', ['promo_email_ok'])
  const refused = { data: null, error: { code: 'PGRST204', message: "Could not find the 'promo_email_ok' column of 'mb_clients' in the schema cache" } }
  return {
    ...base,
    from: (name: string) => {
      const q = base.from(name) as unknown as Record<string, (...a: unknown[]) => unknown>
      if (name !== 'mb_clients') return q
      return {
        ...q,
        upsert: (rows: FakeRow | FakeRow[], opts?: unknown) =>
          (Array.isArray(rows) ? rows : [rows]).some((r) => 'promo_email_ok' in r)
            ? { select: () => Promise.resolve(refused), then: (r: (v: unknown) => unknown) => Promise.resolve(refused).then(r) }
            : q.upsert(rows, opts),
      }
    },
  } as unknown as SupabaseClient
}

describe('GET /api/cron/lifecycle, the birthday email and the birthday gift', () => {
  beforeEach(() => vi.stubEnv('MAILER_SECRET', 'mailer-secret'))

  it('with the birthday gift on, a client who said yes gets no birthday email from here (the gift goes instead); the WhatsApp greeting still goes', async () => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [birthdayClient(id, COMPLETE, `client${id}@example.com`)]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    const res = await run()

    expect(await res.json()).toMatchObject({ birthdaysSent: 1 })
    expect(wati.sendBirthday).toHaveBeenCalledWith({ clientName: 'Mariela', clientPhone: '50766124546' })
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('a client in the comparison group gets the plain birthday email, with the footer and the unsubscribe headers', async () => {
    const id = birthdayId(true)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [birthdayClient(id, null, `client${id}@example.com`)]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    expect(emailCalls()).toHaveLength(1)
    const [mail] = emailCalls()
    expect(mail.to).toBe(`client${id}@example.com`)
    expect(mail.html).toContain('¡Feliz cumpleaños, Mariela!')
    expect(mail.html).toContain('Darme de baja')
    expect(mail.html).toContain('Recibes este correo porque eres cliente de Mimosa Spa Retreat.')
    expect(mail.headers).toMatchObject({
      'List-Unsubscribe': expect.stringMatching(/^<https:\/\/www\.mimosaretreat\.com\/api\/mailer\/unsubscribe\?t=/),
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
  })

  it.each([
    ['the birthday gift is off', mailerSettings({ enabled: false }), {}],
    ['the gift has no offer named (the planner plans nothing)', mailerSettings({ offer: { ...OFFER, offerName: '' } }), {}],
    ['the offer emails are paused', mailerSettings({}, { paused: true }), {}],
  ])('when %s, a client who said yes still gets the plain birthday email', async (_when, settingsRows, over) => {
    const id = birthdayId(false)
    tables.current.mailer_settings = settingsRows
    tables.current.mb_clients = [{ ...birthdayClient(id, null, `client${id}@example.com`), ...over }]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    expect(emailCalls()).toEqual([expect.objectContaining({ to: `client${id}@example.com` })])
  })

  it('Mindbody\'s box unticked does not change it: a client who said yes is handed over to the gift; the WhatsApp greeting goes', async () => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [{ ...birthdayClient(id, COMPLETE, `client${id}@example.com`), promo_email_ok: false }]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(wati.sendBirthday).toHaveBeenCalledWith({ clientName: 'Mariela', clientPhone: '50766124546' })
  })

  // A filler birth date (isFillerBirthDate) gets no gift from the planner, so
  // the plain greeting is not handed over: exactly what such a client gets
  // today, never nothing and never both.
  const md = () => {
    const n = todayInPanama()
    return `${String(Math.floor(n / 100)).padStart(2, '0')}-${String(n % 100).padStart(2, '0')}`
  }
  it.each([
    ['the year 2000 on the record\'s creation day', () => ({ birth_date: `2000-${md()}`, creation_date: `2015-${md()}T10:00:00` })],
    ['a birth year within 3 years of the record\'s creation', () => ({ birth_date: `2023-${md()}`, creation_date: '2024-02-01T10:00:00' })],
  ])('a filler birth date (%s): the plain birthday email still goes, with the WhatsApp greeting', async (_what, dates) => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [{ ...birthdayClient(id, COMPLETE, `client${id}@example.com`), ...dates() }]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    expect(emailCalls()).toEqual([expect.objectContaining({ to: `client${id}@example.com` })])
    expect(emailCalls()[0].html).toContain('¡Feliz cumpleaños, Mariela!')
    expect(wati.sendBirthday).toHaveBeenCalledWith({ clientName: 'Mariela', clientPhone: '50766124546' })
  })

  it('the creation month and day in another year is a real birth date: handed over to the gift', async () => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [{ ...birthdayClient(id, null, `client${id}@example.com`), birth_date: `1990-${md()}`, creation_date: `2015-${md()}T10:00:00` }]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('a client with no answer recorded gets the plain birthday email', async () => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [birthdayClient(id, null, `client${id}@example.com`)]
    tables.current.email_consents = []

    await run()

    expect(emailCalls()).toHaveLength(1)
  })
})

describe('GET /api/cron/lifecycle, a client who said no', () => {
  beforeEach(() => vi.stubEnv('MAILER_SECRET', 'mailer-secret'))

  it('gets no welcome, thanks or birthday email; the WhatsApp messages still go', async () => {
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.mb_clients = [
      newClient('1101', COMPLETE, 'welcome@example.com'),
      birthdayClient('3101', COMPLETE, ' Birthday@Example.com '),
    ]
    tables.current.bookings = [firstVisit('2101', `507${COMPLETE}`, 'thanks@example.com')]
    tables.current.email_consents = [no('welcome@example.com'), no('birthday@example.com'), no('thanks@example.com')]

    const res = await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ welcomesSent: 1, firstVisitsSent: 1, birthdaysSent: 1 })
    expect(wati.sendWelcome).toHaveBeenCalled()
    expect(wati.sendFirstVisitThanks).toHaveBeenCalled()
    expect(wati.sendBirthday).toHaveBeenCalled()
  })

  it('with no phone either, is left alone and not marked as done', async () => {
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.mb_clients = [newClient('1102', null, 'welcome@example.com')]
    tables.current.email_consents = [no('welcome@example.com')]

    const res = await run()

    expect(await res.json()).toMatchObject({ welcomesSent: 0 })
    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(ledger()).toEqual([])
  })
})

describe('GET /api/cron/lifecycle, the unsubscribe footer', () => {
  it('with MAILER_SECRET set, the welcome and the thanks carry the footer and the headers', async () => {
    vi.stubEnv('MAILER_SECRET', 'mailer-secret')
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.mb_clients = [newClient('1201', null, 'welcome@example.com')]
    tables.current.bookings = [firstVisit('2201', null, 'thanks@example.com')]

    await run()

    expect(emailCalls()).toHaveLength(2)
    for (const mail of emailCalls()) {
      expect(mail.html).toContain('Darme de baja')
      expect(mail.html).toContain('porque eres cliente de Mimosa Spa Retreat')
      expect(mail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    }
  })

  it('without MAILER_SECRET every email goes exactly as before: no footer, no headers, and the birthday email is not handed over', async () => {
    const id = birthdayId(false)
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [newClient('1202', null, 'welcome@example.com'), birthdayClient(id, null, `client${id}@example.com`)]
    tables.current.email_consents = [yes(`client${id}@example.com`)]

    await run()

    const { welcomeEmail, birthdayEmail } = await import('@/lib/email/templates/lifecycle')
    expect(email.sendEmail.mock.calls.map((c) => c[0])).toEqual([
      { to: 'welcome@example.com', kind: 'relation', ...welcomeEmail({ clientName: 'Mariela' }) },
      { to: `client${id}@example.com`, kind: 'relation', ...birthdayEmail({ clientName: 'Mariela' }) },
    ])
  })
})

describe('GET /api/cron/lifecycle, before the mailer\'s migration', () => {
  it('with no mailer_settings or email_consents table (and MAILER_SECRET set), every email goes exactly as before', async () => {
    vi.stubEnv('MAILER_SECRET', 'mailer-secret')
    const id = birthdayId(false)
    db.wrap = (c) => withoutTable(withoutTable(c as SupabaseClient, 'mailer_settings'), 'email_consents')
    tables.current.mb_clients = [newClient('1301', null, 'welcome@example.com'), birthdayClient(id, null, `client${id}@example.com`)]
    tables.current.bookings = [firstVisit('2301', null, 'thanks@example.com')]

    const res = await run()

    const { welcomeEmail, firstVisitEmail, birthdayEmail } = await import('@/lib/email/templates/lifecycle')
    expect(email.sendEmail.mock.calls.map((c) => c[0])).toEqual([
      { to: 'welcome@example.com', kind: 'relation', ...welcomeEmail({ clientName: 'Mariela' }) },
      { to: 'thanks@example.com', kind: 'relation', ...firstVisitEmail({ clientName: 'Mariela', locationId: 1 }) },
      { to: `client${id}@example.com`, kind: 'relation', ...birthdayEmail({ clientName: 'Mariela' }) },
    ])
    expect(await res.json()).toMatchObject({ welcomesSent: 1, firstVisitsSent: 1, birthdaysSent: 1 })
  })

  it('with the consent table alone not there yet (its migration half run), the emails go as before', async () => {
    vi.stubEnv('MAILER_SECRET', 'mailer-secret')
    db.wrap = (c) => withoutTable(c as SupabaseClient, 'email_consents')
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.mb_clients = [newClient('1302', null, 'welcome@example.com')]

    const res = await run()

    expect(emailCalls()).toEqual([expect.objectContaining({ to: 'welcome@example.com' })])
    expect(await res.json()).toMatchObject({ welcomesSent: 1 })
  })
})

// Resend's refusal can quote an address (its test mode names the account's):
// the log names the client by Mindbody id only.
describe('GET /api/cron/lifecycle, an email Resend refuses', () => {
  it('logs the welcome, thanks and birthday failures by client id, with any address in Resend\'s answer masked', async () => {
    const written = captureLog()
    email.sendEmail.mockResolvedValue({ ok: false, error: 'You can only send testing emails to your own email address (owner@mimosa.example).' })
    const id = birthdayId(true)
    tables.current.mb_clients = [newClient('1501', null, 'welcome@example.com'), birthdayClient(id, null, 'birthday@example.com')]
    tables.current.bookings = [firstVisit('2501', null, 'thanks@example.com')]

    await run()

    expect(email.sendEmail).toHaveBeenCalledTimes(3)
    const log = written()
    expect(log).toContain('Welcome email failed for 1501')
    expect(log).toContain('First-visit email failed for 2501')
    expect(log).toContain(`Birthday email failed for ${id}`)
    expect(log).toContain('[address]')
    expect(log).not.toMatch(/@/)
  })
})

// After the migration only "not migrated" means "as before": a consent read
// that fails for any other reason must never let an email reach someone who
// said no, so that run sends no welcome, thanks or birthday email (M2).
describe('GET /api/cron/lifecycle, when the answers cannot be read', () => {
  beforeEach(() => vi.stubEnv('MAILER_SECRET', 'mailer-secret'))

  const everyone = () => {
    tables.current.mb_clients = [
      newClient('1401', COMPLETE, 'welcome@example.com'),
      birthdayClient(birthdayId(false), COMPLETE, 'birthday@example.com'),
    ]
    tables.current.bookings = [firstVisit('2401', `507${COMPLETE}`, 'thanks@example.com')]
    tables.current.email_consents = [no('welcome@example.com'), no('thanks@example.com'), no('birthday@example.com')]
  }

  it('a consent read that fails: no welcome, thanks or birthday email this run; the WhatsApp messages still go; no address in the log', async () => {
    db.options = { readFails: (table: string) => table === 'email_consents' }
    tables.current.mailer_settings = mailerSettings()
    everyone()

    const res = await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(wati.sendWelcome).toHaveBeenCalled()
    expect(wati.sendFirstVisitThanks).toHaveBeenCalled()
    expect(wati.sendBirthday).toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ welcomesSent: 1, firstVisitsSent: 1, birthdaysSent: 1 })
    const errors = vi.mocked(console.error).mock.calls.map((c) => c.join(' '))
    expect(errors.some((line) => line.includes('could not read consent'))).toBe(true)
    expect(errors.join('\n')).not.toMatch(/@/)
  })

  it('a client with no phone is left for the next run, not marked as done', async () => {
    db.options = { readFails: (table: string) => table === 'email_consents' }
    tables.current.mailer_settings = mailerSettings({ enabled: false })
    tables.current.mb_clients = [newClient('1402', null, 'welcome@example.com')]

    const res = await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ welcomesSent: 0 })
    expect(ledger()).toEqual([])
  })

  it('the settings and the answers both unreadable: no email either', async () => {
    db.options = { readFails: (table: string) => table === 'email_consents' || table === 'mailer_settings' }
    tables.current.mailer_settings = mailerSettings()
    everyone()

    await run()

    expect(email.sendEmail).not.toHaveBeenCalled()
    expect(wati.sendWelcome).toHaveBeenCalled()
  })

  it('the settings unreadable but the answers read: a "no" is kept, the others get their email', async () => {
    db.options = { readFails: (table: string) => table === 'mailer_settings' }
    tables.current.mailer_settings = mailerSettings()
    tables.current.mb_clients = [newClient('1403', null, 'welcome@example.com')]
    tables.current.bookings = [firstVisit('2403', null, 'thanks@example.com')]
    tables.current.email_consents = [no('welcome@example.com')]

    await run()

    expect(emailCalls()).toEqual([expect.objectContaining({ to: 'thanks@example.com' })])
  })
})
