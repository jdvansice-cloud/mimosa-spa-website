import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutTable } from '@/lib/testing/missingColumn'
import { captureLog } from '@/lib/testing/writtenLog'

// The offer email sender: every 10 minutes, 9:00–19:00 Panama, it takes the
// queued rows that are due, checks each person's consent again, renders the
// flow's email and sends them through Resend in batches of 100. The real
// route, with the database and the email sender replaced.

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
// Every read the route makes is noted by table; writes can be refused once an email has gone.
const db = vi.hoisted(() => ({
  reads: [] as string[],
  failWritesAfterSending: false,
  createClient: vi.fn(),
}))
const email = vi.hoisted(() => ({ sendEmailBatch: vi.fn(), isEmailConfigured: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: db.createClient }))
vi.mock('@/lib/email/resend', () => email)

import { GET } from './route'

const run = (auth = 'Bearer cron-secret') =>
  GET(new NextRequest('https://mimosa.example/api/cron/mailer-send', { headers: { authorization: auth } }))

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

const OFFER = {
  offerName: 'Facial express',
  shortText: 'Un facial de regalo en tu próxima visita.',
  validDays: 30,
  weekdays: [1, 2, 3, 4],
  serviceId: 418,
}
const settings = (enabled: Partial<Record<'birthday' | 'second_visit' | 'winback', boolean>> = {}, global: FakeRow = {}) => [
  { key: 'birthday', value: { enabled: enabled.birthday ?? true, offer: OFFER } },
  { key: 'second_visit', value: { enabled: enabled.second_visit ?? true, offer: OFFER } },
  { key: 'winback', value: { enabled: enabled.winback ?? true, offer: OFFER } },
  { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: '2026-12-26', mailchimpSyncedAt: null, ...global } },
]

/** A queued birthday email for client 1000 + n, due a minute ago, with its offer, its client and a yes. */
const person = (n: number, over: FakeRow = {}) => {
  const row = {
    id: `send-${n}`,
    email: `client${n}@example.com`,
    client_id: String(1000 + n),
    flow: 'birthday',
    step: 1,
    period: '2026',
    offer_code: `CODE${n}`,
    holdout: false,
    status: 'queued',
    skip_reason: null,
    resend_id: null,
    scheduled_for: minutesAgo(1),
    sent_at: null,
    ...over,
  }
  return {
    send: row,
    offer: {
      code: row.offer_code,
      kind: 'personal',
      flow: row.flow,
      offer_name: 'Facial express de cumpleaños',
      weekdays: [1, 2, 3, 4],
      valid_until: '2027-01-11',
      active: true,
      client_id: row.client_id,
    },
    client: { id: row.client_id, first_name: 'Mariela' },
    consent: { email: row.email, status: 'yes', source: 'signin', at: '2026-12-01T10:00:00Z' },
  }
}

const world = (people: Array<ReturnType<typeof person>>, extra: FakeTables = {}) => {
  tables.current = {
    mailer_settings: settings(),
    email_sends: people.map((p) => p.send),
    email_offers: people.map((p) => p.offer),
    mb_clients: people.map((p) => p.client),
    email_consents: people.map((p) => p.consent),
    email_events: [],
    ...extra,
  }
}

const sendRow = (id: string) => tables.current.email_sends.find((r) => r.id === id)!
const batchItems = () =>
  email.sendEmailBatch.mock.calls.flatMap(
    (c) => c[0] as Array<{ to: string; subject: string; html: string; headers?: Record<string, string> }>
  )

let log: () => string
let nextId = 0

beforeEach(() => {
  // 16:00 UTC = 11:00 in Panama, inside the sending hours (9:00–18:59).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-12T16:00:00Z'))
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('MAILER_SECRET', 'mailer-secret')
  tables.current = {}
  db.reads = []
  db.failWritesAfterSending = false
  db.createClient.mockReset().mockImplementation(() =>
    fakeSupabase(tables.current as FakeTables, {
      readFails: (table) => {
        db.reads.push(table)
        return false
      },
      writeFails: () => db.failWritesAfterSending && email.sendEmailBatch.mock.calls.length > 0,
    })
  )
  nextId = 0
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  email.sendEmailBatch
    .mockReset()
    .mockImplementation(async (items: unknown[]) => ({ ok: true, ids: items.map(() => `re_${++nextId}`) }))
  log = captureLog()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/mailer-send, before anything is read', () => {
  it('refuses a call without the cron secret', async () => {
    world([person(1)])
    const res = await run('Bearer wrong')
    expect(res.status).toBe(401)
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
  })

  it('without MAILER_SECRET it leaves every row queued and never opens the database', async () => {
    vi.stubEnv('MAILER_SECRET', '')
    world([person(1)])
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not configured' })
    expect(db.createClient).not.toHaveBeenCalled()
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
  })

  it.each([
    ['13:59 UTC, 8:59 in Panama', '2026-12-12T13:59:00Z'],
    ['00:00 UTC, 19:00 in Panama', '2026-12-13T00:00:00Z'],
  ])('at %s it sends nothing and never opens the database', async (_when, at) => {
    vi.setSystemTime(new Date(at))
    world([person(1)])
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'outside hours' })
    expect(db.createClient).not.toHaveBeenCalled()
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
  })

  it.each([
    ['14:00 UTC, 9:00 in Panama', '2026-12-12T14:00:00Z'],
    ['23:59 UTC, 18:59 in Panama', '2026-12-12T23:59:00Z'],
  ])('at %s it sends', async (_when, at) => {
    vi.setSystemTime(new Date(at))
    world([person(1)])
    const res = await run()
    expect(await res.json()).toMatchObject({ sent: 1 })
    expect(sendRow('send-1').status).toBe('sent')
  })

  it('without the email key it leaves every row queued and never opens the database', async () => {
    email.isEmailConfigured.mockReturnValue(false)
    world([person(1)])
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not configured' })
    expect(db.createClient).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
  })
})

describe('GET /api/cron/mailer-send, before the mailer\'s migration', () => {
  it('answers 200 not migrated, sends nothing and logs no error', async () => {
    world([person(1)])
    const MAILER_TABLES = ['mailer_settings', 'email_sends', 'email_events', 'email_consents', 'email_offers', 'email_offer_uses']
    db.createClient.mockImplementation(() =>
      MAILER_TABLES.reduce((client, t) => withoutTable(client, t), fakeSupabase(tables.current as FakeTables))
    )

    const res = await run()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not migrated' })
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(vi.mocked(console.error)).not.toHaveBeenCalled()
  })

  it.each(['email_events', 'email_sends', 'email_consents', 'email_offers'])('a table read later (%s) that is not there yet is not migrated too, never a failure', async (missing) => {
    world([person(1)])
    db.createClient.mockImplementation(() => withoutTable(fakeSupabase(tables.current as FakeTables), missing))

    const res = await run()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not migrated' })
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(vi.mocked(console.error)).not.toHaveBeenCalled()
  })
})

describe('GET /api/cron/mailer-send, the safety pause', () => {
  it('when paused, reads nothing but the settings and sends nothing', async () => {
    world([person(1)])
    tables.current.mailer_settings = settings({}, { paused: true, pausedReason: 'rebotes' })
    const res = await run()
    expect(await res.json()).toEqual({ skipped: 'paused' })
    expect(db.reads.filter((t) => t !== 'mailer_settings')).toEqual([])
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
  })

  /** 1000 win-back emails sent 3 days ago, two of which drew a complaint (2 and 1 days ago), and one row due now. */
  const badWeek = (global: FakeRow) => {
    const sent = Array.from({ length: 1000 }, (_, i) => ({
      id: `old-${i}`,
      email: `old${i}@example.com`,
      client_id: String(5000 + i),
      flow: 'winback',
      step: 60,
      period: '0',
      status: 'sent',
      resend_id: `re_old_${i}`,
      scheduled_for: daysAgo(3),
      sent_at: daysAgo(3),
    }))
    const p = person(1)
    world([p], {
      email_events: [
        { resend_id: 're_old_1', type: 'complained', at: daysAgo(2) },
        { resend_id: 're_old_2', type: 'complained', at: daysAgo(1) },
      ],
    })
    tables.current.email_sends.push(...sent)
    tables.current.mailer_settings = settings({}, global)
  }

  it('two complaints in a thousand sent this week pause the sender, with the reason, and nothing goes', async () => {
    badWeek({ resumedAt: null })

    const res = await run()

    expect(await res.json()).toMatchObject({ skipped: 'paused' })
    const global = tables.current.mailer_settings.find((r) => r.key === 'global')!.value as Record<string, unknown>
    expect(global).toMatchObject({ paused: true, winbackCatchupUntil: '2026-12-26' })
    expect(String(global.pausedReason)).toMatch(/queja/i)
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
  })

  it('after the owner resumes, the complaints from before do not pause it again', async () => {
    badWeek({ resumedAt: hoursAgo(1) })

    const res = await run()

    expect(await res.json()).toMatchObject({ sent: 1 })
    const global = tables.current.mailer_settings.find((r) => r.key === 'global')!.value as Record<string, unknown>
    expect(global).toMatchObject({ paused: false, pausedReason: null })
    expect(sendRow('send-1').status).toBe('sent')
  })
})

describe('GET /api/cron/mailer-send, sending', () => {
  it('sends a due row with its offer, the unsubscribe headers, and records the Resend id', async () => {
    world([person(1)])

    const res = await run()

    expect(await res.json()).toMatchObject({ sent: 1, failed: 0, skipped: 0 })
    expect(email.sendEmailBatch).toHaveBeenCalledTimes(1)
    const [item] = batchItems()
    expect(item.to).toBe('client1@example.com')
    expect(item.subject).toContain('Mariela')
    expect(item.html).toContain('oferta=CODE1')
    expect(item.html).toContain('utm_campaign=birthday-1')
    expect(item.html).toContain('serviceId=418')
    expect(item.html).toContain('Facial express de cumpleaños') // the name kept with the code
    expect(item.html).toContain(OFFER.shortText) // the flow's current text
    expect(item.html).toContain('11 de enero de 2027')
    expect(item.html).toContain('Darme de baja')
    expect(item.html).toContain('https://www.mimosaretreat.com/es/baja?t=')
    expect(item.headers).toEqual({
      'List-Unsubscribe': expect.stringMatching(/^<https:\/\/www\.mimosaretreat\.com\/api\/mailer\/unsubscribe\?t=.+>$/),
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    })
    expect(sendRow('send-1')).toMatchObject({ status: 'sent', resend_id: 're_1', skip_reason: null })
    expect(Date.parse(String(sendRow('send-1').sent_at))).toBeGreaterThan(Date.now() - 60_000)
  })

  it('renders each flow and step: day 28 of the second visit and the 120-day win-back', async () => {
    world([
      person(1, { flow: 'second_visit', step: 2, period: '0' }),
      person(2, { flow: 'winback', step: 120, period: '0' }),
    ])
    await run()
    const [second, winback] = batchItems()
    expect(second.html).toContain('utm_campaign=second_visit-2')
    expect(winback.html).toContain('utm_campaign=winback-120')
    expect(second.subject).not.toBe(winback.subject)
  })

  it('150 due rows go in two batches, 100 and 50, and all are recorded as sent', async () => {
    world(Array.from({ length: 150 }, (_, i) => person(i + 1)))

    const res = await run()

    expect(email.sendEmailBatch).toHaveBeenCalledTimes(2)
    expect(email.sendEmailBatch.mock.calls[0][0]).toHaveLength(100)
    expect(email.sendEmailBatch.mock.calls[1][0]).toHaveLength(50)
    expect(await res.json()).toMatchObject({ sent: 150, failed: 0, skipped: 0 })
    expect(tables.current.email_sends.every((r) => r.status === 'sent' && typeof r.resend_id === 'string')).toBe(true)
    expect(new Set(tables.current.email_sends.map((r) => r.resend_id)).size).toBe(150)
  })

  it('takes at most 500 rows in one run', async () => {
    world(Array.from({ length: 520 }, (_, i) => person(i + 1)))
    await run()
    expect(batchItems()).toHaveLength(500)
    expect(tables.current.email_sends.filter((r) => r.status === 'queued')).toHaveLength(20)
  })

  it('leaves rows not yet due, and rows that are not queued, alone', async () => {
    const later = person(1, { scheduled_for: new Date(Date.now() + 3_600_000).toISOString() })
    const done = person(2, { status: 'sent', resend_id: 're_before' })
    world([later, done])
    await run()
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1').status).toBe('queued')
    expect(sendRow('send-2')).toMatchObject({ status: 'sent', resend_id: 're_before' })
  })

  it('a null id in the batch answer means not sent: that row is failed, the others sent', async () => {
    world([person(1), person(2), person(3)])
    email.sendEmailBatch.mockResolvedValueOnce({ ok: true, ids: ['re_a', null, 're_c'] })

    const res = await run()

    expect(await res.json()).toMatchObject({ sent: 2, failed: 1 })
    expect(sendRow('send-1')).toMatchObject({ status: 'sent', resend_id: 're_a' })
    expect(sendRow('send-2')).toMatchObject({ status: 'failed', skip_reason: 'no_id', resend_id: null, sent_at: null })
    expect(sendRow('send-3')).toMatchObject({ status: 'sent', resend_id: 're_c' })
  })

  it('a refused batch marks its rows failed with the error', async () => {
    world([person(1), person(2)])
    email.sendEmailBatch.mockResolvedValueOnce({ ok: false, ids: [null, null], error: 'HTTP 500' })

    const res = await run()

    expect(await res.json()).toMatchObject({ sent: 0, failed: 2 })
    expect(sendRow('send-1')).toMatchObject({ status: 'failed', skip_reason: 'HTTP 500' })
    expect(sendRow('send-2')).toMatchObject({ status: 'failed', skip_reason: 'HTTP 500' })
  })

  it('a row whose result could not be written is never sent a second time', async () => {
    world([person(1)])
    db.failWritesAfterSending = true // the email goes; writing its result is refused

    await run()
    await run()

    expect(email.sendEmailBatch).toHaveBeenCalledTimes(1)
    expect(sendRow('send-1').status).not.toBe('queued')
  })

  it('a missing first name reads naturally', async () => {
    const p = person(1)
    world([p])
    tables.current.mb_clients = []
    await run()
    const [item] = batchItems()
    expect(item.subject).not.toMatch(/undefined|null/)
    expect(item.html).not.toMatch(/undefined|null/)
    expect(sendRow('send-1').status).toBe('sent')
  })

  it('writes no address or name to the log', async () => {
    world([person(1), person(2, { email: 'mariela.q@example.com' })])
    email.sendEmailBatch.mockResolvedValueOnce({ ok: false, ids: [null, null], error: 'Invalid `to` field: mariela.q@example.com' })
    await run()
    expect(log()).not.toMatch(/@/)
    expect(log()).not.toContain('Mariela')
  })
})

describe('GET /api/cron/mailer-send, rows that are not sent', () => {
  it('a row due more than 48 hours ago is skipped as stale and never sent; one due 47 hours ago goes', async () => {
    world([person(1, { scheduled_for: hoursAgo(49) }), person(2, { scheduled_for: hoursAgo(47) })])

    const res = await run()

    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'stale', resend_id: null, sent_at: null })
    expect(sendRow('send-2').status).toBe('sent')
    expect(batchItems().map((i) => i.to)).toEqual(['client2@example.com'])
    expect(await res.json()).toMatchObject({ sent: 1, skipped: 1, skippedBy: { stale: 1 } })
  })

  it('a stale row is decided before any consent is read', async () => {
    world([person(1, { scheduled_for: hoursAgo(49) })])
    await run()
    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'stale' })
    expect(db.reads).not.toContain('email_consents')
    expect(email.sendEmailBatch).not.toHaveBeenCalled()
  })

  it('a client who said no after the row was queued is skipped with no_consent and not sent', async () => {
    const p = person(1)
    world([p, person(2)])
    tables.current.email_consents.push({ email: p.send.email, status: 'no', source: 'unsubscribe', at: '2026-12-12T10:00:00Z' })

    const res = await run()

    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'no_consent', resend_id: null })
    expect(batchItems().map((i) => i.to)).toEqual(['client2@example.com'])
    expect(await res.json()).toMatchObject({ sent: 1, skipped: 1 })
  })

  it('no consent row at all, a placeholder address and an unusable address are no_consent', async () => {
    const none = person(1)
    const placeholder = person(2, { email: 'editar.correo@hotmail.com' })
    const broken = person(3, { email: 'no-at-sign' })
    world([none, placeholder, broken])
    tables.current.email_consents = [placeholder.consent, broken.consent]

    await run()

    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    for (const id of ['send-1', 'send-2', 'send-3']) expect(sendRow(id)).toMatchObject({ status: 'skipped', skip_reason: 'no_consent' })
  })

  it('a row of a flow switched off since it was queued is skipped with flow_off', async () => {
    world([person(1, { flow: 'winback', step: 60, period: '0' }), person(2)])
    tables.current.mailer_settings = settings({ winback: false })

    await run()

    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'flow_off' })
    expect(sendRow('send-2').status).toBe('sent')
  })

  it('a row with no offer code, or a code with no offer, is skipped with no_offer', async () => {
    const noCode = person(1, { offer_code: null })
    const unknown = person(2)
    world([noCode, unknown])
    tables.current.email_offers = []

    await run()

    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'no_offer' })
    expect(sendRow('send-2')).toMatchObject({ status: 'skipped', skip_reason: 'no_offer' })
  })

  it('an offer switched off or already past its end date is no_offer', async () => {
    const inactive = person(1)
    const expired = person(2)
    world([inactive, expired])
    tables.current.email_offers = [
      { ...inactive.offer, active: false },
      { ...expired.offer, valid_until: '2026-01-01' },
    ]

    await run()

    expect(email.sendEmailBatch).not.toHaveBeenCalled()
    expect(sendRow('send-1')).toMatchObject({ status: 'skipped', skip_reason: 'no_offer' })
    expect(sendRow('send-2')).toMatchObject({ status: 'skipped', skip_reason: 'no_offer' })
  })
})
