import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutTable } from '@/lib/testing/missingColumn'
import { captureLog } from '@/lib/testing/writtenLog'

// The owner's mailer page and its API: switch the offer flows on and off, set
// each flow's gift, send a test to yourself, pause and resume, look up or set
// a person's consent, create the Arrocha code, and see the results. The real
// route, with the database, the session and the email sender replaced.

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  wrap: (c: unknown) => c,
}))
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase: fake } = await import('@/lib/testing/fakeSupabase')
  return { createClient: () => state.wrap(fake(state.tables)) }
})
// An admin unless a test says otherwise.
const admin = vi.hoisted(() => ({ requireAdmin: vi.fn(async (): Promise<Response | null> => null) }))
vi.mock('@/lib/auth/require-admin', () => admin)
// The signed-in admin, as the session cookie gives it (auth.getUser() and the
// profile): a full admin unless a test makes it a branch desk.
const session = vi.hoisted(() => ({
  ctx: null as { userId: string; email: string | null; locationConfigId: string | null } | null,
}))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => session.ctx }))
const email = vi.hoisted(() => ({ sendEmail: vi.fn(), sendEmailBatch: vi.fn(), isEmailConfigured: vi.fn() }))
vi.mock('@/lib/email/resend', () => email)

import { GET, POST, PUT } from './route'

const URL_ = 'https://mimosa.example/api/admin/mailer'
const get = () => GET()
const post = (body: unknown) => POST(new NextRequest(URL_, { method: 'POST', body: JSON.stringify(body) }))
const put = (body: unknown) => PUT(new NextRequest(URL_, { method: 'PUT', body: JSON.stringify(body) }))

// 15:00 UTC = 10:00 on Saturday 12 December 2026 in Panama.
const NOW = '2026-12-12T15:00:00.000Z'

const OFFER = { offerName: 'Facial express', shortText: 'Un facial de regalo.', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: 418 }

const seedSettings = (global: FakeRow = {}): FakeRow[] => [
  { key: 'birthday', value: { enabled: false, offer: { ...OFFER } } },
  { key: 'second_visit', value: { enabled: false, offer: { ...OFFER, offerName: '' } } },
  { key: 'winback', value: { enabled: false, offer: { ...OFFER } } },
  { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: null, resumedAt: null, ...global } },
]
const stored = (key: string) => state.tables.mailer_settings.find((r) => r.key === key)?.value as Record<string, unknown>

const denied = (status: number) => new Response(JSON.stringify({ error: 'No autorizado' }), { status })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  state.wrap = (c) => c
  state.tables = {
    mailer_settings: seedSettings(),
    email_sends: [],
    email_events: [],
    email_offers: [],
    email_offer_uses: [],
    email_consents: [],
    mb_appointments: [],
    treatment_settings: [],
  } satisfies FakeTables
  admin.requireAdmin.mockReset().mockImplementation(async () => null)
  session.ctx = { userId: 'u1', email: ' Owner@Mimosa.Example ', locationConfigId: null }
  email.sendEmail.mockReset().mockResolvedValue({ ok: true, id: 'resend-test-1' })
  email.isEmailConfigured.mockReset().mockReturnValue(true)
  vi.stubEnv('MAILER_SECRET', 'test-secret')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('who may use it', () => {
  it('refuses every request from someone who is not an admin, and writes nothing', async () => {
    const before = JSON.stringify(state.tables)
    admin.requireAdmin.mockImplementation(async () => denied(401))
    expect((await get()).status).toBe(401)
    expect((await put({ flow: 'birthday', enabled: true, offer: OFFER })).status).toBe(401)
    admin.requireAdmin.mockImplementation(async () => denied(403))
    expect((await post({ action: 'set_no', email: 'ana@example.com' })).status).toBe(403)
    expect((await post({ action: 'pause' })).status).toBe(403)
    expect((await post({ action: 'campaign_code', code: 'ARROCHA', offerName: 'X', weekdays: [1], validUntil: '2027-01-31', promotionId: null })).status).toBe(403)
    expect((await post({ action: 'test', flow: 'birthday' })).status).toBe(403)
    expect(JSON.stringify(state.tables)).toBe(before)
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('refuses when who is signed in cannot be told (no admin context): it fails closed', async () => {
    const before = JSON.stringify(state.tables)
    session.ctx = null
    expect((await get()).status).toBe(403)
    expect((await put({ flow: 'birthday', enabled: true, offer: OFFER })).status).toBe(403)
    expect((await post({ action: 'pause' })).status).toBe(403)
    expect((await post({ action: 'set_no', email: 'ana@example.com' })).status).toBe(403)
    expect((await post({ action: 'campaign_code', code: 'ARROCHA', offerName: 'X', weekdays: [1], validUntil: '2027-01-31', promotionId: null })).status).toBe(403)
    expect((await post({ action: 'test', flow: 'birthday' })).status).toBe(403)
    expect(JSON.stringify(state.tables)).toBe(before)
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('refuses a branch desk (an admin locked to one spa\'s gift cards): the page is the owner\'s', async () => {
    const before = JSON.stringify(state.tables)
    session.ctx = { userId: 'u2', email: 'desk@mimosa.example', locationConfigId: 'cfg-cde' }
    expect((await get()).status).toBe(403)
    expect((await put({ flow: 'birthday', enabled: true, offer: OFFER })).status).toBe(403)
    expect((await post({ action: 'pause' })).status).toBe(403)
    expect((await post({ action: 'set_no', email: 'ana@example.com' })).status).toBe(403)
    expect((await post({ action: 'test', flow: 'birthday' })).status).toBe(403)
    expect(JSON.stringify(state.tables)).toBe(before)
    expect(email.sendEmail).not.toHaveBeenCalled()
  })
})

describe('before the migration', () => {
  beforeEach(() => {
    state.wrap = (c) => withoutTable(c as SupabaseClient, 'mailer_settings')
  })

  it('GET answers that the tables are not there yet', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ migrated: false })
  })

  it('PUT and POST refuse with 409 and say why', async () => {
    const changed = await put({ flow: 'birthday', enabled: false, offer: OFFER })
    expect(changed.status).toBe(409)
    expect((await changed.json()).error).toMatch(/migración/)
    for (const body of [{ action: 'pause' }, { action: 'set_no', email: 'ana@example.com' }, { action: 'test', flow: 'birthday' }]) {
      const res = await post(body)
      expect(res.status).toBe(409)
    }
    expect(email.sendEmail).not.toHaveBeenCalled()
  })
})

describe('PUT: a flow on or off, and its gift', () => {
  it('saves the flow and its offer, the weekdays in order and once each', async () => {
    const res = await put({ flow: 'birthday', enabled: true, offer: { ...OFFER, offerName: '  Facial express ', weekdays: [4, 1, 1, 2] } })
    expect(res.status).toBe(200)
    expect(stored('birthday')).toEqual({ enabled: true, offer: { ...OFFER, weekdays: [1, 2, 4] } })
  })

  it('the first time win-back is switched on, the catch-up runs for 14 days from today; switching it on again leaves that date', async () => {
    expect((await put({ flow: 'winback', enabled: true, offer: OFFER })).status).toBe(200)
    expect(stored('global').winbackCatchupUntil).toBe('2026-12-26')

    vi.setSystemTime(new Date('2026-12-20T15:00:00Z'))
    expect((await put({ flow: 'winback', enabled: false, offer: OFFER })).status).toBe(200)
    expect((await put({ flow: 'winback', enabled: true, offer: OFFER })).status).toBe(200)
    expect(stored('global').winbackCatchupUntil).toBe('2026-12-26')
  })

  it('switching on another flow does not start the win-back catch-up', async () => {
    await put({ flow: 'birthday', enabled: true, offer: OFFER })
    expect(stored('global').winbackCatchupUntil).toBeNull()
  })

  it('refuses to switch on a flow with no gift named, and saves nothing', async () => {
    const res = await put({ flow: 'second_visit', enabled: true, offer: { ...OFFER, offerName: '   ' } })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Falta el nombre del regalo')
    expect(stored('second_visit').enabled).toBe(false)
  })

  it('saves a flow switched off with no gift named yet', async () => {
    const res = await put({ flow: 'second_visit', enabled: false, offer: { ...OFFER, offerName: '' } })
    expect(res.status).toBe(200)
  })

  it.each([
    ['an unknown flow', { flow: 'newsletter' }],
    ['enabled that is not true or false', { enabled: 'sí' }],
    ['no offer', { offer: null }],
    ['a gift name over 80 characters', { offer: { ...OFFER, offerName: 'x'.repeat(81) } }],
    ['a short text over 200 characters', { offer: { ...OFFER, shortText: 'x'.repeat(201) } }],
    ['0 days', { offer: { ...OFFER, validDays: 0 } }],
    ['91 days', { offer: { ...OFFER, validDays: 91 } }],
    ['days that are not whole', { offer: { ...OFFER, validDays: 7.5 } }],
    ['no weekday', { offer: { ...OFFER, weekdays: [] } }],
    ['a weekday 7', { offer: { ...OFFER, weekdays: [1, 7] } }],
    ['a weekday that is not a number', { offer: { ...OFFER, weekdays: ['lunes'] } }],
    ['a treatment id 0', { offer: { ...OFFER, serviceId: 0 } }],
    ['a treatment id that is text', { offer: { ...OFFER, serviceId: '418' } }],
  ])('refuses %s and saves nothing', async (_what, change) => {
    const before = JSON.stringify(state.tables.mailer_settings)
    const res = await put({ flow: 'birthday', enabled: true, offer: OFFER, ...change })
    expect(res.status).toBe(400)
    expect(typeof (await res.json()).error).toBe('string')
    expect(JSON.stringify(state.tables.mailer_settings)).toBe(before)
  })

  it('takes a flow with no treatment (null)', async () => {
    expect((await put({ flow: 'birthday', enabled: false, offer: { ...OFFER, serviceId: null } })).status).toBe(200)
    expect((stored('birthday').offer as Record<string, unknown>).serviceId).toBeNull()
  })
})

describe('POST pause and resume', () => {
  it('pause stops every offer email and gives a reason with no address in it', async () => {
    const res = await post({ action: 'pause' })
    expect(res.status).toBe(200)
    expect(stored('global').paused).toBe(true)
    expect(String(stored('global').pausedReason)).not.toMatch(/@/)
    expect(String(stored('global').pausedReason).length).toBeGreaterThan(0)
  })

  it('resume clears the pause and its reason, and the safety counts start now', async () => {
    state.tables.mailer_settings = seedSettings({ paused: true, pausedReason: '3 rebotes', winbackCatchupUntil: '2026-12-20' })
    const res = await post({ action: 'resume' })
    expect(res.status).toBe(200)
    expect(stored('global')).toMatchObject({ paused: false, pausedReason: null, resumedAt: NOW, winbackCatchupUntil: '2026-12-20' })
  })
})

describe('POST lookup and set_no', () => {
  it('set_no writes a "no" from the admin for the address, lowercased and trimmed', async () => {
    const res = await post({ action: 'set_no', email: '  Ana@Gmail.com ' })
    expect(res.status).toBe(200)
    expect(state.tables.email_consents).toHaveLength(1)
    expect(state.tables.email_consents[0]).toMatchObject({ email: 'ana@gmail.com', status: 'no', source: 'admin' })
  })

  it('lookup gives only the address\'s latest answer, its source and date', async () => {
    state.tables.email_consents = [
      { id: 'k1', email: 'ana@gmail.com', status: 'yes', source: 'signin', at: '2026-12-01T10:00:00Z' },
      { id: 'k2', email: 'ana@gmail.com', status: 'no', source: 'unsubscribe', at: '2026-12-05T10:00:00Z' },
      { id: 'k3', email: 'otra@gmail.com', status: 'yes', source: 'portal', at: '2026-12-06T10:00:00Z' },
    ]
    const res = await post({ action: 'lookup', email: ' ANA@gmail.com' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ found: true, status: 'no', source: 'unsubscribe', at: '2026-12-05T10:00:00Z' })

    const none = await post({ action: 'lookup', email: 'nadie@gmail.com' })
    expect(await none.json()).toEqual({ found: false })
  })

  it.each(['set_no', 'lookup'])('%s refuses an address that is not one, and writes nothing', async (action) => {
    for (const bad of ['', 'ana', 'ana @gmail.com', null]) {
      const res = await post({ action, email: bad })
      expect(res.status).toBe(400)
    }
    expect(state.tables.email_consents).toEqual([])
  })
})

describe('POST test: the flow\'s email, sent to the signed-in admin', () => {
  it('sends the flow\'s email with the code PRUEBA, "[Prueba]" before the subject, to the admin\'s own address only, and writes no send row', async () => {
    const log = captureLog()
    const res = await post({ action: 'test', flow: 'birthday', email: 'someone-else@example.com' })

    expect(res.status).toBe(200)
    expect(email.sendEmail).toHaveBeenCalledTimes(1)
    const sent = email.sendEmail.mock.calls[0][0]
    expect(sent.to).toBe('owner@mimosa.example')
    expect(sent.kind).toBe('offer')
    expect(sent.subject).toMatch(/^\[Prueba\] ¡Feliz cumpleaños! Tienes un regalo en Mimosa/)
    expect(sent.html).toContain('PRUEBA')
    expect(sent.html).toContain('Facial express')
    expect(sent.html).toContain('Darme de baja')
    expect(sent.html).toContain('oferta=PRUEBA')
    expect(sent.headers['List-Unsubscribe']).toMatch(/^<https:\/\/www\.mimosaretreat\.com\/api\/mailer\/unsubscribe\?t=/)
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(state.tables.email_sends).toEqual([])
    expect(state.tables.email_offers).toEqual([])
    expect(log()).not.toMatch(/@/)
  })

  it('sends the win-back email as the sender would at its first mark', async () => {
    await post({ action: 'test', flow: 'winback' })
    expect(email.sendEmail.mock.calls[0][0].subject).toBe('[Prueba] Te extrañamos en Mimosa')
  })

  it('refuses when the flow has no gift named', async () => {
    const res = await post({ action: 'test', flow: 'second_visit' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Falta el nombre del regalo')
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('refuses, in plain Spanish, without MAILER_SECRET or without the Resend key', async () => {
    vi.stubEnv('MAILER_SECRET', '')
    const noSecret = await post({ action: 'test', flow: 'birthday' })
    expect(noSecret.status).toBe(400)
    expect((await noSecret.json()).error).toMatch(/MAILER_SECRET/)

    vi.stubEnv('MAILER_SECRET', 'test-secret')
    email.isEmailConfigured.mockReturnValue(false)
    const noKey = await post({ action: 'test', flow: 'birthday' })
    expect(noKey.status).toBe(400)
    expect((await noKey.json()).error).toMatch(/Resend/)
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('refuses an unknown flow, and a signed-in user with no address', async () => {
    expect((await post({ action: 'test', flow: 'newsletter' })).status).toBe(400)
    session.ctx = { userId: 'u1', email: null, locationConfigId: null }
    expect((await post({ action: 'test', flow: 'birthday' })).status).toBe(400)
    expect(email.sendEmail).not.toHaveBeenCalled()
  })

  it('says so when Resend does not take it', async () => {
    captureLog()
    email.sendEmail.mockResolvedValue({ ok: false, error: 'owner@mimosa.example is not allowed' })
    const res = await post({ action: 'test', flow: 'birthday' })
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/@/)
  })
})

describe('POST campaign_code: the Arrocha code', () => {
  const code = (over: FakeRow = {}) =>
    post({
      action: 'campaign_code',
      code: ' arrocha-26 ',
      offerName: 'Masaje de bienvenida',
      weekdays: [4, 1, 2, 3],
      validUntil: '2027-03-31',
      promotionId: '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
      ...over,
    })

  it('creates a shared first-visit code, uppercased', async () => {
    const res = await code()
    expect(res.status).toBe(200)
    expect(state.tables.email_offers).toEqual([
      expect.objectContaining({
        code: 'ARROCHA-26',
        kind: 'campaign',
        flow: null,
        offer_name: 'Masaje de bienvenida',
        weekdays: [1, 2, 3, 4],
        valid_until: '2027-03-31',
        first_visit_only: true,
        promotion_id: '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
        client_id: null,
        active: true,
      }),
    ])
  })

  it('takes a code with no promotion', async () => {
    expect((await code({ promotionId: null })).status).toBe(200)
    expect(state.tables.email_offers[0].promotion_id).toBeNull()
  })

  it('refuses a code that already exists (409) and changes nothing', async () => {
    state.tables.email_offers = [{ code: 'ARROCHA-26', kind: 'personal', offer_name: 'Otro', valid_until: '2027-01-01', active: true }]
    const res = await code()
    expect(res.status).toBe(409)
    expect(state.tables.email_offers).toEqual([{ code: 'ARROCHA-26', kind: 'personal', offer_name: 'Otro', valid_until: '2027-01-01', active: true }])
  })

  it.each([
    ['a code of 3 characters', { code: 'ABC' }],
    ['a code of 21 characters', { code: 'A'.repeat(21) }],
    ['a code with a space inside', { code: 'ARRO CHA' }],
    ['a code with an accent', { code: 'MIMOSAÑ' }],
    ['no code', { code: null }],
    ['no offer name', { offerName: '  ' }],
    ['an offer name over 80 characters', { offerName: 'x'.repeat(81) }],
    ['no weekday', { weekdays: [] }],
    ['a weekday 9', { weekdays: [9] }],
    ['a last day in the past', { validUntil: '2026-12-11' }],
    ['a last day that is not a date', { validUntil: '31/03/2027' }],
    ['a promotion id that is not one', { promotionId: '42' }],
  ])('refuses %s and creates nothing', async (_what, change) => {
    const res = await code(change)
    expect(res.status).toBe(400)
    expect(state.tables.email_offers).toEqual([])
  })

  it('takes today as the last day', async () => {
    expect((await code({ validUntil: '2026-12-12' })).status).toBe(200)
  })
})

describe('POST with an unknown action', () => {
  it('answers 400', async () => {
    expect((await post({ action: 'delete_everything' })).status).toBe(400)
  })
})

describe('GET: the page\'s numbers', () => {
  it('gives the settings, today\'s queue with a claimed row as "possibly sent", and the results without it', async () => {
    state.tables.email_sends = [
      { id: 's1', email: 'a@x.com', client_id: '1', flow: 'birthday', step: 1, status: 'sent', skip_reason: null, offer_code: 'C1', resend_id: 'r1', scheduled_for: '2026-12-12T14:00:00.000Z', sent_at: '2026-12-12T14:05:00.000Z', created_at: '2026-12-12T07:00:00.000Z' },
      { id: 's2', email: 'b@x.com', client_id: '2', flow: 'birthday', step: 1, status: 'failed', skip_reason: 'sending', offer_code: 'C2', resend_id: null, scheduled_for: '2026-12-12T14:00:00.000Z', sent_at: null, created_at: '2026-12-12T07:00:00.000Z' },
      { id: 's3', email: 'c@x.com', client_id: '3', flow: 'birthday', step: 1, status: 'queued', skip_reason: null, offer_code: 'C3', resend_id: null, scheduled_for: '2026-12-12T16:00:00.000Z', sent_at: null, created_at: '2026-12-12T07:00:00.000Z' },
      { id: 's4', email: 'd@x.com', client_id: '4', flow: 'birthday', step: 1, status: 'holdout', skip_reason: null, offer_code: null, resend_id: null, scheduled_for: '2026-12-12T14:00:00.000Z', sent_at: null, created_at: '2026-12-12T07:00:00.000Z' },
      // Yesterday's row: in the results, not in today's queue.
      { id: 's5', email: 'e@x.com', client_id: '5', flow: 'winback', step: 60, status: 'sent', skip_reason: null, offer_code: 'C5', resend_id: 'r5', scheduled_for: '2026-12-11T14:00:00.000Z', sent_at: '2026-12-11T14:05:00.000Z', created_at: '2026-12-11T07:00:00.000Z' },
      // 40 days ago: in neither.
      { id: 's6', email: 'f@x.com', client_id: '6', flow: 'winback', step: 60, status: 'sent', skip_reason: null, offer_code: 'C6', resend_id: 'r6', scheduled_for: '2026-11-02T14:00:00.000Z', sent_at: '2026-11-02T14:05:00.000Z', created_at: '2026-11-02T07:00:00.000Z' },
    ]
    state.tables.email_events = [
      { id: 'e1', resend_id: 'r1', type: 'opened', at: '2026-12-12T14:30:00.000Z' },
      { id: 'e2', resend_id: 'r5', type: 'clicked', at: '2026-12-11T16:00:00.000Z' },
    ]
    state.tables.email_offer_uses = [{ code: 'C5', client_id: '5', used_at: '2026-12-11T18:00:00.000Z' }]
    state.tables.mb_appointments = [{ id: 1, client_id: '5', start_datetime: '2026-12-14T10:00:00', status: 'Booked' }]

    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.migrated).toBe(true)
    expect(body.settings.flows.birthday).toEqual({ flow: 'birthday', enabled: false, offer: OFFER })
    expect(body.settings.global.paused).toBe(false)
    expect(body.today.date).toBe('2026-12-12')
    expect(body.today.counts.birthday).toEqual({ queued: 1, sent: 1, maybeSent: 1, failed: 0, skipped: 0, holdout: 1 })
    expect(body.today.counts.winback.sent).toBe(0)

    const birthday7 = body.results.days7.find((r: { flow: string }) => r.flow === 'birthday')
    expect(birthday7).toMatchObject({ sent: 1, opened: 1, holdout: 1 })
    const winback7 = body.results.days7.find((r: { flow: string }) => r.flow === 'winback')
    expect(winback7).toMatchObject({ sent: 1, clicked: 1, booked: 1, visited30: 0 })
    const winback30 = body.results.days30.find((r: { flow: string }) => r.flow === 'winback')
    expect(winback30.sent).toBe(1)
    expect(body.configured).toEqual({ mailerSecret: true, resend: true })
  })

  it('counts the yeses by source, the noes, and the Arrocha code with its uses, visits and Mailchimp sign-ups', async () => {
    state.tables.email_consents = [
      { id: 'k1', email: 'a@x.com', status: 'yes', source: 'signin', at: '2026-12-11T10:00:00Z' },
      { id: 'k2', email: 'b@x.com', status: 'yes', source: 'signin', at: '2026-11-01T10:00:00Z' },
      { id: 'k3', email: 'c@x.com', status: 'yes', source: 'mailchimp', at: '2026-12-10T10:00:00Z' },
      { id: 'k4', email: 'd@x.com', status: 'yes', source: 'mailchimp', at: '2026-11-20T10:00:00Z' },
      { id: 'k5', email: 'e@x.com', status: 'yes', source: 'mailchimp', at: '2026-10-01T10:00:00Z' },
      { id: 'k6', email: 'a@x.com', status: 'no', source: 'unsubscribe', at: '2026-12-11T12:00:00Z' },
    ]
    state.tables.email_offers = [
      { code: 'ARROCHA', kind: 'campaign', flow: null, offer_name: 'Masaje de bienvenida', weekdays: [1, 2, 3, 4], valid_until: '2027-03-31', first_visit_only: true, promotion_id: null, client_id: null, active: true, created_at: '2026-12-01T10:00:00Z' },
      { code: 'M7K2QX', kind: 'personal', flow: 'birthday', offer_name: 'Facial', weekdays: [1], valid_until: '2027-01-01', first_visit_only: false, promotion_id: null, client_id: '9', active: true, created_at: '2026-12-01T10:00:00Z' },
    ]
    state.tables.email_offer_uses = [
      { code: 'ARROCHA', client_id: '21', used_at: '2026-12-05T15:00:00Z' },
      { code: 'ARROCHA', client_id: '22', used_at: '2026-12-06T15:00:00Z' },
      { code: 'M7K2QX', client_id: '9', used_at: '2026-12-06T15:00:00Z' },
    ]
    state.tables.mb_appointments = [
      { id: 10, client_id: '21', start_datetime: '2026-12-08T10:00:00', status: 'Completed' },
      { id: 11, client_id: '22', start_datetime: '2026-12-09T10:00:00', status: 'NoShow' },
    ]

    const body = await (await get()).json()

    expect(body.consent.yes.signin).toEqual({ total: 2, days7: 1 })
    expect(body.consent.yes.mailchimp).toEqual({ total: 3, days7: 1 })
    expect(body.consent.yes.portal).toEqual({ total: 0, days7: 0 })
    expect(body.consent.no).toBe(1)
    expect(body.arrocha.campaigns).toEqual([
      expect.objectContaining({ code: 'ARROCHA', offerName: 'Masaje de bienvenida', uses: 2, visited30: 1, active: true }),
    ])
    expect(body.arrocha.mailchimpSignups).toEqual({ days7: 1, days30: 2 })
  })

  it('still gives the settings, the pause and the treatments when a numbers read fails: that section is null, never zeros, and the rest stand', async () => {
    const log = captureLog()
    state.wrap = (c) => {
      const client = c as SupabaseClient
      return { ...client, from: (t: string) => (t === 'email_events' ? fakeSupabase({}, { readFails: () => true }).from(t) : client.from(t)) }
    }
    state.tables.mailer_settings = seedSettings({ paused: true, pausedReason: '3 rebotes' })
    state.tables.treatment_settings = [{ mindbody_service_id: 418, service_name: 'Facial express', is_visible: true }]
    state.tables.email_sends = [
      { id: 's1', email: 'a@x.com', client_id: '1', flow: 'birthday', step: 1, status: 'sent', skip_reason: null, offer_code: 'C1', resend_id: 'r1', scheduled_for: NOW, sent_at: NOW, created_at: NOW },
    ]

    const res = await get()

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.migrated).toBe(true)
    expect(body.settings.global).toMatchObject({ paused: true, pausedReason: '3 rebotes' })
    expect(body.settings.flows.birthday.offer).toEqual(OFFER)
    expect(body.treatments).toEqual([{ id: 418, name: 'Facial express' }])
    expect(body.configured).toEqual({ mailerSecret: true, resend: true })
    expect(body.statsError).toBe(true)
    expect(body.results).toBeNull()
    // The sections that do not read the events still come back.
    expect(body.today.counts.birthday.sent).toBe(1)
    expect(body.consent).not.toBeNull()
    expect(body.arrocha).not.toBeNull()
    expect(log()).toMatch(/results/)
    expect(log()).not.toMatch(/@/)
  })

  it('says no section failed when every read answered', async () => {
    const body = await (await get()).json()
    expect(body.statsError).toBe(false)
    expect(body.results).not.toBeNull()
  })

  it('answers 500 when the settings themselves cannot be read', async () => {
    captureLog()
    state.wrap = (c) => {
      const client = c as SupabaseClient
      return { ...client, from: (t: string) => (t === 'mailer_settings' ? fakeSupabase({}, { readFails: () => true }).from(t) : client.from(t)) }
    }
    const res = await get()
    expect(res.status).toBe(500)
    expect((await res.json()).settings).toBeUndefined()
  })
})
