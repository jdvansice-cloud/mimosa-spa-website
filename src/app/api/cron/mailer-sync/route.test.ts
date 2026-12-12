import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutColumns, withoutTable } from '@/lib/testing/missingColumn'
import { captureLog } from '@/lib/testing/writtenLog'
import { subscriberHash } from '@/lib/mailer/mailchimp'

// The nightly sync between the site's consent log and the owner's Mailchimp
// audience, and a "no" written back to Mindbody. The real route, with the
// database, Mailchimp (fetch) and Mindbody replaced.

const tables = vi.hoisted(() => ({ current: {} as Record<string, Array<Record<string, unknown>>> }))
const db = vi.hoisted(() => ({
  writes: [] as string[],
  failWrite: null as null | ((table: string) => boolean),
  wrap: (c: unknown) => c,
  createClient: vi.fn(),
}))
const mb = vi.hoisted(() => ({ updateClient: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: db.createClient }))
vi.mock('@/lib/booking/mindbody', () => ({ updateClient: mb.updateClient }))

import { GET } from './route'

const run = (auth = 'Bearer cron-secret') =>
  GET(new NextRequest('https://mimosa.example/api/cron/mailer-sync', { headers: { authorization: auth } }))

// 07:00 UTC = 2:00 on Saturday 12 December 2026 in Panama.
const NOW = '2026-12-12T07:00:00Z'
const CURSOR = '2026-12-11T07:00:00.000Z'
const SINCE_CURSOR = '2026-12-11T15:00:00Z' // after the cursor
const BEFORE_CURSOR = '2026-12-10T15:00:00Z'

// ---------- the owner's Mailchimp audience ----------

interface Member {
  email: string
  status: string
  last_changed: string
  timestamp_opt: string
  timestamp_signup: string
  /** Set by Mailchimp's own sign-up form (the person's IP); empty for an import or a hand-add. */
  ip_signup: string
  ip_opt: string
  fname: string
  tags: string[]
}
let audience: Map<string, Member>
/** What was asked of Mailchimp, one line per call: `list unsubscribed`, `get ana@x.com`, `put ana@x.com`… */
let mcCalls: string[]
/** The bodies of the writes, in order. */
let mcWrites: Array<{ op: string; email: string; body: unknown }>
let mcFail: (op: string, email: string | null) => { status: number; title?: string; detail?: string } | null

const inAudience = (email: string, status = 'subscribed', over: Partial<Member> = {}) => {
  audience.set(email, {
    email,
    status,
    last_changed: '2026-12-11T12:00:00+00:00',
    timestamp_opt: '2026-12-11T12:00:00+00:00',
    timestamp_signup: '',
    ip_signup: '',
    ip_opt: '',
    fname: '',
    tags: [],
    ...over,
  })
}

const json = (status: number, body: unknown) =>
  status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Every address the test world knows, by its Mailchimp hash. */
function addressOf(hash: string): string | null {
  const all = [
    ...audience.keys(),
    ...Object.values(tables.current).flatMap((rows) => rows.map((r) => r.email)),
  ]
    .filter((e): e is string => typeof e === 'string')
    .map((e) => e.trim().toLowerCase())
  return all.find((e) => subscriberHash(e) === hash) ?? null
}

async function mailchimp(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  const method = init?.method ?? 'GET'
  const body = init?.body ? JSON.parse(String(init.body)) : undefined
  if (url.host !== 'us21.api.mailchimp.com') throw new Error(`unexpected fetch: ${url.host}`)
  const path = /^\/3\.0\/lists\/LIST1\/members(?:\/([0-9a-f]{32}))?(\/tags)?$/.exec(url.pathname)
  if (!path) throw new Error(`unexpected Mailchimp path: ${url.pathname}`)
  // Mailchimp's clock: a moment after the call (the run's start is the cursor).
  const now = new Date(Date.now() + 1000).toISOString()

  if (!path[1]) {
    const status = url.searchParams.get('status')!
    const op = `list ${status}`
    mcCalls.push(op)
    const failure = mcFail(op, null)
    if (failure) return json(failure.status, failure)
    const since = Date.parse(url.searchParams.get('since_last_changed')!)
    const offset = Number(url.searchParams.get('offset'))
    const count = Number(url.searchParams.get('count'))
    const matching = [...audience.values()]
      .filter((m) => m.status === status && Date.parse(m.last_changed) > since)
      .sort((a, b) => Date.parse(a.last_changed) - Date.parse(b.last_changed))
    return json(200, {
      total_items: matching.length,
      members: matching.slice(offset, offset + count).map((m) => ({
        email_address: m.email,
        status: m.status,
        last_changed: m.last_changed,
        timestamp_opt: m.timestamp_opt,
        timestamp_signup: m.timestamp_signup,
        ip_signup: m.ip_signup,
        ip_opt: m.ip_opt,
      })),
    })
  }

  const email = addressOf(path[1]) ?? `unknown:${path[1]}`
  const m = audience.get(email)
  const op = path[2] ? 'tags' : { GET: 'get', PUT: 'put', PATCH: 'patch' }[method]!
  mcCalls.push(`${op} ${email}`)
  if (op !== 'get') mcWrites.push({ op, email, body })
  const failure = mcFail(op, email)
  if (failure) return json(failure.status, failure)
  const asJson = (x: Member) => ({ status: x.status, merge_fields: { FNAME: x.fname }, tags: x.tags.map((name, id) => ({ id, name })) })

  if (op === 'get') return m ? json(200, asJson(m)) : json(404, { title: 'Resource Not Found' })
  if (op === 'put') {
    if (m) {
      if (body.merge_fields?.FNAME) m.fname = body.merge_fields.FNAME
      m.last_changed = now
      return json(200, asJson(m))
    }
    inAudience(email, body.status_if_new, { fname: body.merge_fields?.FNAME ?? '', last_changed: now, timestamp_opt: now })
    return json(200, asJson(audience.get(email)!))
  }
  if (!m) return json(404, { title: 'Resource Not Found' })
  m.last_changed = now
  if (op === 'patch') {
    m.status = body.status
    return json(200, asJson(m))
  }
  for (const t of body.tags as Array<{ name: string; status: string }>) {
    if (t.status === 'active' && !m.tags.includes(t.name)) m.tags.push(t.name)
    if (t.status === 'inactive') m.tags = m.tags.filter((x) => x !== t.name)
  }
  return json(204, null)
}

// ---------- the site's tables ----------

const settings = (global: FakeRow = {}) => [
  { key: 'global', value: { paused: false, pausedReason: null, winbackCatchupUntil: null, mailchimpSyncedAt: CURSOR, resumedAt: null, ...global } },
]
const client = (id: string, email: string | null, over: FakeRow = {}) => ({
  id,
  first_name: 'Mariela',
  email,
  creation_date: '2025-03-01T10:00:00',
  promo_email_ok: null,
  ...over,
})
let consentId = 0
const consent = (email: string, status: 'yes' | 'no', source: string, at: string) => ({
  id: `c${++consentId}`,
  email,
  client_id: null,
  status,
  source,
  wording: null,
  at,
})

const world = (t: FakeTables) => {
  tables.current = {
    mailer_settings: settings(),
    email_consents: [],
    email_offers: [],
    email_offer_uses: [],
    mb_clients: [],
    mb_appointments: [],
    ...t,
  }
}

const consents = () => tables.current.email_consents
const written = () => consents().filter((r) => !String(r.id).startsWith('c'))
const cursor = () => (tables.current.mailer_settings.find((r) => r.key === 'global')?.value as FakeRow).mailchimpSyncedAt
const flagOf = (id: string) => tables.current.mb_clients.find((r) => r.id === id)?.promo_email_ok
const mindbodyUpdates = () => mb.updateClient.mock.calls.map(([data]) => data)

let log: () => string

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('MAILCHIMP_API_KEY', 'abc123-us21')
  vi.stubEnv('MAILCHIMP_LIST_ID', 'LIST1')
  tables.current = {}
  consentId = 0
  audience = new Map()
  mcCalls = []
  mcWrites = []
  mcFail = () => null
  db.writes = []
  db.failWrite = null
  db.wrap = (c) => c
  db.createClient.mockReset().mockImplementation(() =>
    db.wrap(
      fakeSupabase(tables.current as FakeTables, {
        defaults: { email_consents: () => ({ at: new Date().toISOString() }) },
        writeFails: (table, { kind }) => {
          db.writes.push(`${kind}:${table}`)
          return db.failWrite?.(table) ?? false
        },
      })
    )
  )
  mb.updateClient.mockReset().mockResolvedValue({ Id: 'x' })
  vi.stubGlobal('fetch', vi.fn(mailchimp))
  log = captureLog()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('GET /api/cron/mailer-sync, before anything is synced', () => {
  it('refuses a call without the cron secret', async () => {
    world({})
    const res = await run('Bearer wrong')
    expect(res.status).toBe(401)
    expect(db.createClient).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([['MAILCHIMP_API_KEY'], ['MAILCHIMP_LIST_ID']])('without %s it answers "not configured" and reads nothing', async (name) => {
    vi.stubEnv(name, '')
    world({ email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)] })
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not configured' })
    expect(db.createClient).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it.each([
    ['the settings table', (c: SupabaseClient) => withoutTable(c, 'mailer_settings')],
    ['the consent table', (c: SupabaseClient) => withoutTable(c, 'email_consents')],
    ['the offer uses table', (c: SupabaseClient) => withoutTable(c, 'email_offer_uses')],
    ['the promotional-email flag of mb_clients', (c: SupabaseClient) => withoutColumns(c, 'mb_clients', ['promo_email_ok'])],
  ])('without %s it answers "not migrated", asks Mailchimp nothing and writes nothing', async (_what, wrap) => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    inAudience('leo@gmail.com', 'unsubscribed')
    db.wrap = (c) => wrap(c as SupabaseClient)
    const res = await run()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ skipped: 'not migrated' })
    expect(fetch).not.toHaveBeenCalled()
    expect(mb.updateClient).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
  })
})

describe('Mailchimp → the site', () => {
  it('a Mailchimp unsubscribe yields a "no" row and a Mindbody update for the matching client', async () => {
    world({ mb_clients: [client('2001', 'ana@gmail.com', { promo_email_ok: true }), client('2002', 'leo@gmail.com')] })
    inAudience('ana@gmail.com', 'unsubscribed')
    const res = await run()
    expect(res.status).toBe(200)
    expect(written()).toEqual([expect.objectContaining({ email: 'ana@gmail.com', status: 'no', source: 'mailchimp', client_id: null })])
    expect(mindbodyUpdates()).toEqual([{ Id: '2001', SendPromotionalEmails: false }])
    expect(flagOf('2001')).toBe(false)
    expect(flagOf('2002')).toBeNull()
    // Mailchimp already has it: nothing is sent back.
    expect(mcWrites).toEqual([])
  })

  it('a cleaned (bounced) address yields a "no" row too', async () => {
    world({})
    inAudience('ana@gmail.com', 'cleaned')
    await run()
    expect(written()).toEqual([expect.objectContaining({ email: 'ana@gmail.com', status: 'no', source: 'mailchimp' })])
  })

  it('an unsubscribe for an address on two client records updates both in Mindbody; the stored address may be mixed-case', async () => {
    world({
      mb_clients: [
        client('2001', 'ana@gmail.com'),
        client('2002', ' Ana@Gmail.COM '),
        client('2003', 'juana@gmail.com'),
        client('2004', 'ana@gmail.com.pa'),
      ],
    })
    inAudience('ana@gmail.com', 'unsubscribed')
    await run()
    expect(mindbodyUpdates()).toEqual([
      { Id: '2001', SendPromotionalEmails: false },
      { Id: '2002', SendPromotionalEmails: false },
    ])
    expect([flagOf('2001'), flagOf('2002'), flagOf('2003'), flagOf('2004')]).toEqual([false, false, null, null])
  })

  it('an unsubscribe for an address whose latest answer is already "no" writes nothing', async () => {
    world({ email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', BEFORE_CURSOR)], mb_clients: [client('2001', 'ana@gmail.com')] })
    inAudience('ana@gmail.com', 'unsubscribed')
    await run()
    expect(written()).toEqual([])
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it('a Mailchimp subscriber with no answer on the site yields a "yes" row', async () => {
    world({})
    inAudience('leo@gmail.com', 'subscribed')
    await run()
    expect(written()).toEqual([expect.objectContaining({ email: 'leo@gmail.com', status: 'yes', source: 'mailchimp' })])
  })

  it('a Mailchimp subscriber whose latest answer on the site is already "yes" writes nothing (no echo)', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'yes', 'signin', BEFORE_CURSOR)] })
    inAudience('leo@gmail.com', 'subscribed')
    await run()
    expect(written()).toEqual([])
  })

  // A "no" from before the cursor: handled on an earlier night, and Mailchimp
  // did not have the address then (the unsubscribe found nobody).
  const OLD_NO = '2026-12-05T10:00:00Z'
  const patchedUnsubscribed = (email: string) =>
    mcWrites.some((w) => w.op === 'patch' && w.email === email && (w.body as { status?: string }).status === 'unsubscribed')

  it('an import (no sign-up form, no opt-in time) changed after the site\'s "no" writes nothing, and the member is unsubscribed', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', OLD_NO)], mb_clients: [client('2002', 'leo@gmail.com')] })
    inAudience('leo@gmail.com', 'subscribed', { timestamp_opt: '', timestamp_signup: '', last_changed: '2026-12-11T12:00:00+00:00' })
    const res = await run()
    expect(res.status).toBe(200)
    expect(written()).toEqual([])
    expect(patchedUnsubscribed('leo@gmail.com')).toBe(true)
    expect(audience.get('leo@gmail.com')!.status).toBe('unsubscribed')
    // An old "no": Mindbody had it written on its own night.
    expect(mb.updateClient).not.toHaveBeenCalled()
    expect((await res.json()).steps['mailchimp-yes']).toMatchObject({ keptNo: 1 })
  })

  it('an import or hand-add with an opt-in time after the site\'s "no" but no sign-up form writes nothing, and the member is unsubscribed', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', OLD_NO)] })
    inAudience('leo@gmail.com', 'subscribed', { timestamp_opt: '2026-12-11T12:00:00+00:00', last_changed: '2026-12-11T12:00:00+00:00' })
    await run()
    expect(written()).toEqual([])
    expect(patchedUnsubscribed('leo@gmail.com')).toBe(true)
  })

  it.each([
    ['the opt-in IP', { ip_opt: '190.140.1.2' }],
    ['the sign-up IP', { ip_signup: '190.140.1.2', timestamp_opt: '', timestamp_signup: '2026-12-11T12:00:00+00:00' }],
  ])('a sign-up through Mailchimp\'s form (%s) after the site\'s "no" is a "yes"', async (_what, over) => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', OLD_NO)] })
    inAudience('leo@gmail.com', 'subscribed', { timestamp_opt: '2026-12-11T12:00:00+00:00', ...over })
    await run()
    expect(written()).toEqual([expect.objectContaining({ email: 'leo@gmail.com', status: 'yes', source: 'mailchimp' })])
    expect(patchedUnsubscribed('leo@gmail.com')).toBe(false)
  })

  it('a sign-up through the form from before the site\'s "no" writes nothing, even when a tag changed it since', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', OLD_NO)] })
    inAudience('leo@gmail.com', 'subscribed', {
      ip_opt: '190.140.1.2',
      timestamp_opt: '2026-11-01T09:00:00+00:00',
      last_changed: '2026-12-11T20:00:00+00:00',
    })
    await run()
    expect(written()).toEqual([])
    expect(patchedUnsubscribed('leo@gmail.com')).toBe(true)
  })

  it('a form sign-up with no opt-in time is never overturned by its last change', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', OLD_NO)] })
    inAudience('leo@gmail.com', 'subscribed', { ip_opt: '190.140.1.2', timestamp_opt: '', timestamp_signup: '', last_changed: '2026-12-11T20:00:00+00:00' })
    await run()
    expect(written()).toEqual([])
    expect(patchedUnsubscribed('leo@gmail.com')).toBe(true)
  })

  it('a subscriber on the site\'s "no" given since the cursor is unsubscribed once', async () => {
    world({ email_consents: [consent('leo@gmail.com', 'no', 'unsubscribe', '2026-12-11T10:00:00Z')] })
    inAudience('leo@gmail.com', 'subscribed', { timestamp_opt: '2026-12-11T09:00:00+00:00', last_changed: '2026-12-11T09:00:00+00:00' })
    await run()
    expect(written()).toEqual([])
    expect(mcWrites.filter((w) => w.op === 'patch')).toHaveLength(1)
  })
})

describe('the site → Mailchimp and Mindbody', () => {
  it('a site "no" from an unsubscribe unsubscribes the member in Mailchimp and writes the "no" to Mindbody', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: [client('2001', 'Ana@Gmail.com')],
    })
    inAudience('ana@gmail.com', 'subscribed', { timestamp_opt: '2026-10-01T10:00:00+00:00', last_changed: '2026-10-01T10:00:00+00:00' })
    const res = await run()
    expect(res.status).toBe(200)
    expect(mcWrites).toEqual([{ op: 'patch', email: 'ana@gmail.com', body: { status: 'unsubscribed' } }])
    expect(audience.get('ana@gmail.com')!.status).toBe('unsubscribed')
    expect(mindbodyUpdates()).toEqual([{ Id: '2001', SendPromotionalEmails: false }])
    expect(flagOf('2001')).toBe(false)
    expect(written()).toEqual([])
  })

  it('a site "no" from Mindbody (mindbody_no) unsubscribes in Mailchimp but is not written back to Mindbody', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'mindbody_no', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com', { promo_email_ok: false })],
    })
    inAudience('ana@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(mcWrites).toEqual([{ op: 'patch', email: 'ana@gmail.com', body: { status: 'unsubscribed' } }])
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it('a site "no" for an address Mailchimp does not have still goes to Mindbody', async () => {
    world({ email_consents: [consent('ana@gmail.com', 'no', 'bounce', SINCE_CURSOR)], mb_clients: [client('2001', 'ana@gmail.com')] })
    const res = await run()
    expect(res.status).toBe(200)
    expect(mcCalls).toContain('patch ana@gmail.com')
    expect(mindbodyUpdates()).toEqual([{ Id: '2001', SendPromotionalEmails: false }])
  })

  it('a site "no" from before the cursor was handled on an earlier night: nothing is sent', async () => {
    world({ email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', BEFORE_CURSOR)], mb_clients: [client('2001', 'ana@gmail.com')] })
    await run()
    expect(mcWrites).toEqual([])
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it('a site "no" followed by a newer "yes": the latest answer wins, nothing is unsubscribed', async () => {
    world({
      email_consents: [
        consent('ana@gmail.com', 'no', 'unsubscribe', '2026-12-11T10:00:00Z'),
        consent('ana@gmail.com', 'yes', 'portal', '2026-12-11T18:00:00Z'),
      ],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    inAudience('ana@gmail.com', 'subscribed', { fname: 'Mariela', tags: ['cliente'], last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(mcWrites.filter((w) => w.op === 'patch')).toEqual([])
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it('a site "no" for a placeholder address is never written to the Mindbody records that share it', async () => {
    world({
      email_consents: [consent('editar.correo@hotmail.com', 'no', 'admin', SINCE_CURSOR)],
      mb_clients: [client('2001', 'editar.correo@hotmail.com'), client('2002', 'Editar.Correo@hotmail.com')],
    })
    await run()
    expect(mb.updateClient).not.toHaveBeenCalled()
  })

  it('a site "no" for an address on more than 10 client records (a shared one) is not written to Mindbody', async () => {
    world({
      email_consents: [consent('familia@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: Array.from({ length: 11 }, (_, i) => client(String(3000 + i), 'familia@gmail.com')),
    })
    const res = await run()
    expect(res.status).toBe(200)
    expect(mb.updateClient).not.toHaveBeenCalled()
    expect(mcCalls).toContain('patch familia@gmail.com')
    expect((await res.json()).steps['site-no']).toMatchObject({ tooManyRecords: 1, mindbodyClients: 0 })
    const text = log()
    expect(text).toMatch(/11 client records/)
    // Up to 10 client ids, and never the address.
    for (let i = 0; i < 10; i++) expect(text).toContain(String(3000 + i))
    expect(text).not.toContain('3010')
    expect(text).not.toMatch(/@/)
  })

  it('a site "yes" adds the client to Mailchimp with the first name and the tag cliente', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'yes', 'signin', SINCE_CURSOR), consent('nuevo@gmail.com', 'yes', 'desk_qr', SINCE_CURSOR)],
      mb_clients: [client('2001', ' ANA@gmail.com', { first_name: ' Ana ' })],
    })
    const res = await run()
    expect(res.status).toBe(200)
    const writesFor = (email: string) => mcWrites.filter((w) => w.email === email).map(({ op, body }) => ({ op, body }))
    expect(writesFor('ana@gmail.com')).toEqual([
      { op: 'put', body: { email_address: 'ana@gmail.com', status_if_new: 'subscribed', merge_fields: { FNAME: 'Ana' } } },
      { op: 'tags', body: { tags: [{ name: 'cliente', status: 'active' }] } },
    ])
    expect(writesFor('nuevo@gmail.com')).toEqual([{ op: 'put', body: { email_address: 'nuevo@gmail.com', status_if_new: 'subscribed' } }])
    expect(mcWrites).toHaveLength(3)
    expect(audience.get('ana@gmail.com')).toMatchObject({ status: 'subscribed', fname: 'Ana', tags: ['cliente'] })
    expect(audience.get('nuevo@gmail.com')).toMatchObject({ status: 'subscribed', tags: [] })
    expect(written()).toEqual([])
  })

  it.each([['unsubscribed'], ['cleaned'], ['pending'], ['archived']])(
    'a site "yes" for a member who is %s in Mailchimp leaves that member alone',
    async (status) => {
      world({
        email_consents: [consent('ana@gmail.com', 'yes', 'signin', SINCE_CURSOR)],
        mb_clients: [client('2001', 'ana@gmail.com')],
      })
      // Changed before the cursor: not read back as a Mailchimp "no" tonight.
      inAudience('ana@gmail.com', status, { last_changed: '2026-10-01T10:00:00+00:00' })
      await run()
      expect(mcWrites).toEqual([])
      expect(audience.get('ana@gmail.com')!.status).toBe(status)
    }
  )

  it('a site "yes" for a subscribed member who already has the name and the tag writes nothing', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'yes', 'signin', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    inAudience('ana@gmail.com', 'subscribed', { fname: 'Anita', tags: ['cliente'], last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(mcCalls).toContain('get ana@gmail.com')
    expect(mcWrites).toEqual([])
    // The member's own first name is kept.
    expect(audience.get('ana@gmail.com')!.fname).toBe('Anita')
  })

  it('the next night, the "yes" pushed the night before comes back as a Mailchimp subscriber and writes no row', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'yes', 'signin', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    expect((await run()).status).toBe(200)
    expect(audience.get('ana@gmail.com')!.status).toBe('subscribed')
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')

    vi.setSystemTime(new Date('2026-12-13T07:00:00Z'))
    mcCalls = []
    mcWrites = []
    expect((await run()).status).toBe(200)
    expect(mcCalls).toContain('list subscribed')
    expect(written()).toEqual([])
    expect(mcWrites).toEqual([])
  })
})

describe('booked and cliente tags', () => {
  const offers = [
    { code: 'ARROCHA', kind: 'campaign', offer_name: 'Primera visita', client_id: null },
    { code: 'K7M2PQ', kind: 'personal', offer_name: 'Facial express', client_id: '2002' },
  ]

  it('a campaign code used since the cursor tags the member "booked"; a personal code tags nothing', async () => {
    world({
      email_offers: offers,
      email_offer_uses: [
        { code: 'ARROCHA', client_id: '2001', appointment_id: 1, used_at: SINCE_CURSOR },
        { code: 'K7M2PQ', client_id: '2002', appointment_id: 2, used_at: SINCE_CURSOR },
      ],
      mb_clients: [client('2001', 'Ana@gmail.com'), client('2002', 'leo@gmail.com')],
    })
    inAudience('ana@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    inAudience('leo@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    const res = await run()
    expect(res.status).toBe(200)
    expect(mcWrites).toEqual([{ op: 'tags', email: 'ana@gmail.com', body: { tags: [{ name: 'booked', status: 'active' }] } }])
  })

  it('a client created since the cursor whose address came from Mailchimp is tagged "booked"; one who said yes only on the site is not', async () => {
    world({
      email_consents: [
        consent('ana@gmail.com', 'yes', 'mailchimp', '2026-12-05T10:00:00Z'),
        consent('leo@gmail.com', 'yes', 'signin', '2026-12-05T10:00:00Z'),
      ],
      mb_clients: [
        client('2001', 'ana@gmail.com', { creation_date: '2026-12-11T14:00:00' }),
        client('2002', 'leo@gmail.com', { creation_date: '2026-12-11T14:00:00' }),
      ],
    })
    inAudience('ana@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    inAudience('leo@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(mcWrites).toEqual([{ op: 'tags', email: 'ana@gmail.com', body: { tags: [{ name: 'booked', status: 'active' }] } }])
  })

  it('a completed visit since the cursor tags a member from Mailchimp "booked" and "cliente"; a visit still booked does not', async () => {
    world({
      email_consents: [
        consent('ana@gmail.com', 'yes', 'mailchimp', '2026-11-20T10:00:00Z'),
        consent('leo@gmail.com', 'yes', 'mailchimp', '2026-11-20T10:00:00Z'),
      ],
      mb_clients: [client('2001', 'ana@gmail.com'), client('2002', 'leo@gmail.com')],
      mb_appointments: [
        { id: 1, client_id: '2001', start_datetime: '2026-12-11T10:00:00', status: 'Completed' },
        { id: 2, client_id: '2002', start_datetime: '2026-12-14T10:00:00', status: 'Booked' },
      ],
    })
    inAudience('ana@gmail.com', 'subscribed', { tags: ['booked'], last_changed: '2026-10-01T10:00:00+00:00' })
    inAudience('leo@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(mcWrites).toEqual([{ op: 'tags', email: 'ana@gmail.com', body: { tags: [{ name: 'cliente', status: 'active' }] } }])
    expect(audience.get('ana@gmail.com')!.tags).toEqual(['booked', 'cliente'])
  })

  it('a completed visit by a client who used the campaign code before the cursor tags "cliente"', async () => {
    world({
      email_offers: offers,
      email_offer_uses: [{ code: 'ARROCHA', client_id: '2001', appointment_id: 1, used_at: '2026-11-25T10:00:00Z' }],
      mb_clients: [client('2001', 'ana@gmail.com')],
      mb_appointments: [{ id: 1, client_id: '2001', start_datetime: '2026-12-11T10:00:00', status: 'Arrived' }],
    })
    inAudience('ana@gmail.com', 'subscribed', { tags: ['booked'], last_changed: '2026-10-01T10:00:00+00:00' })
    await run()
    expect(audience.get('ana@gmail.com')!.tags).toEqual(['booked', 'cliente'])
  })

  it('an address Mailchimp does not have is left alone, and the night still completes', async () => {
    world({
      email_offers: offers,
      email_offer_uses: [{ code: 'ARROCHA', client_id: '2001', appointment_id: 1, used_at: SINCE_CURSOR }],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    const res = await run()
    expect(res.status).toBe(200)
    expect(mcCalls).toContain('get ana@gmail.com')
    expect(mcWrites).toEqual([])
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')
  })
})

describe('the cursor and failures', () => {
  it('reads Mailchimp from an hour before the saved cursor and moves the cursor to the run\'s start', async () => {
    world({})
    const since: string[] = []
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const asked = new URL(String(input)).searchParams.get('since_last_changed')
      if (asked) since.push(asked)
      return mailchimp(input as string, init)
    })
    const res = await run()
    expect(res.status).toBe(200)
    // Every Mailchimp change list (unsubscribed, cleaned, subscribed) overlaps the last run by an hour.
    expect(since).toEqual(['2026-12-11T06:00:00+00:00', '2026-12-11T06:00:00+00:00', '2026-12-11T06:00:00+00:00'])
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')
    expect(mcCalls).toEqual(['list unsubscribed', 'list cleaned', 'list subscribed'])
  })

  it('an unsubscribe Mailchimp dated just before the cursor (recorded there late) is still read and kept as a "no"', async () => {
    world({ email_consents: [consent('ana@gmail.com', 'yes', 'signin', BEFORE_CURSOR)] })
    inAudience('ana@gmail.com', 'unsubscribed', { last_changed: '2026-12-11T06:40:00+00:00' })
    const res = await run()
    expect(res.status).toBe(200)
    expect(consents()).toContainEqual(expect.objectContaining({ email: 'ana@gmail.com', status: 'no', source: 'mailchimp' }))
  })

  it('the first run reads the last 30 days', async () => {
    world({
      mailer_settings: settings({ mailchimpSyncedAt: null }),
      email_consents: [
        consent('ana@gmail.com', 'no', 'unsubscribe', '2026-11-22T10:00:00Z'),
        consent('leo@gmail.com', 'no', 'unsubscribe', '2026-11-02T10:00:00Z'),
      ],
      mb_clients: [client('2001', 'ana@gmail.com'), client('2002', 'leo@gmail.com')],
    })
    let since: string | null = null
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      since ??= new URL(String(input)).searchParams.get('since_last_changed')
      return mailchimp(input as string, init)
    })
    await run()
    expect(since).toBe('2026-11-12T06:00:00+00:00')
    expect(mindbodyUpdates()).toEqual([{ Id: '2001', SendPromotionalEmails: false }])
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')
  })

  it('a step that fails keeps the old cursor and answers 500 naming the step; the other steps still run', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    inAudience('ana@gmail.com', 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    mcFail = (op) => (op === 'list unsubscribed' ? { status: 503, title: 'Service Unavailable' } : null)
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ error: 'sync failed', failed: ['mailchimp-no'] })
    expect(cursor()).toBe(CURSOR)
    // The site's "no" still went out.
    expect(audience.get('ana@gmail.com')!.status).toBe('unsubscribed')
    expect(mindbodyUpdates()).toEqual([{ Id: '2001', SendPromotionalEmails: false }])
    expect(log()).toMatch(/mailchimp-no/)
  })

  it('Mindbody not answering keeps the cursor (500, site-no); the next night repeats the write', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    mb.updateClient.mockRejectedValueOnce(new Error('fetch failed'))
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ failed: ['site-no'] })
    expect(cursor()).toBe(CURSOR)
    expect(flagOf('2001')).toBeNull()

    expect((await run()).status).toBe(200)
    expect(mindbodyUpdates()).toEqual([
      { Id: '2001', SendPromotionalEmails: false },
      { Id: '2001', SendPromotionalEmails: false },
    ])
    expect(flagOf('2001')).toBe(false)
  })

  it('Mindbody failing for one address (a 500) does not stop the others; the run answers 500 and keeps the cursor', async () => {
    // The failing address is read first, and there are more addresses than calls at a time.
    const others = Array.from({ length: 9 }, (_, i) => `otra${i}@gmail.com`)
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR), ...others.map((a) => consent(a, 'no', 'unsubscribe', SINCE_CURSOR))],
      mb_clients: [
        client('2001', 'ana@gmail.com'),
        client('2009', 'ana@gmail.com'),
        ...others.map((a, i) => client(String(2100 + i), a)),
      ],
    })
    for (const a of ['ana@gmail.com', ...others]) inAudience(a, 'subscribed', { last_changed: '2026-10-01T10:00:00+00:00' })
    mb.updateClient.mockImplementation(async (data: { Id: string }) => {
      if (data.Id === '2001') throw new Error('Mindbody API error: 500 - Internal Server Error')
      return { Id: data.Id }
    })
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ failed: ['site-no'] })
    expect(cursor()).toBe(CURSOR)
    for (const a of ['ana@gmail.com', ...others]) expect(audience.get(a)!.status).toBe('unsubscribed')
    // Every other client record got the "no", the failing address's second record included.
    expect(flagOf('2001')).toBeNull()
    expect(flagOf('2009')).toBe(false)
    for (let i = 0; i < 9; i++) expect(flagOf(String(2100 + i))).toBe(false)
  })

  it('Mindbody refusing one client (a 4xx) is logged by id and the rest go on; the cursor moves', async () => {
    world({
      email_consents: [consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR)],
      mb_clients: [client('2001', 'ana@gmail.com'), client('2002', 'ana@gmail.com')],
    })
    mb.updateClient.mockImplementation(async (data: { Id: string }) => {
      if (data.Id === '2001') throw new Error('Mindbody API error: 400 - {"Error":{"Message":"Client ana@gmail.com is merged"}}')
      return { Id: data.Id }
    })
    const res = await run()
    expect(res.status).toBe(200)
    expect([flagOf('2001'), flagOf('2002')]).toEqual([null, false])
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')
    expect(log()).toMatch(/2001/)
  })

  it('Mailchimp refusing one member (a 400) is counted and the rest go on; the cursor moves', async () => {
    world({
      email_consents: [consent('fake@example.com', 'yes', 'signin', SINCE_CURSOR), consent('ana@gmail.com', 'yes', 'signin', SINCE_CURSOR)],
    })
    mcFail = (op, email) =>
      op === 'put' && email === 'fake@example.com'
        ? { status: 400, title: 'Invalid Resource', detail: 'fake@example.com looks fake or invalid, please enter a real email address.' }
        : null
    const res = await run()
    expect(res.status).toBe(200)
    expect(audience.has('ana@gmail.com')).toBe(true)
    expect(cursor()).toBe('2026-12-12T07:00:00.000Z')
    expect(log()).toMatch(/Invalid Resource/)
  })

  it('the cursor write failing answers 500', async () => {
    world({})
    db.failWrite = (table) => table === 'mailer_settings'
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ failed: ['cursor'] })
    expect(cursor()).toBe(CURSOR)
  })

  it('the log names clients by id and counts, never an address or its hash', async () => {
    world({
      email_consents: [
        consent('ana@gmail.com', 'no', 'unsubscribe', SINCE_CURSOR),
        consent('fake@example.com', 'yes', 'signin', SINCE_CURSOR),
      ],
      mb_clients: [client('2001', 'ana@gmail.com')],
    })
    inAudience('leo@gmail.com', 'unsubscribed')
    mcFail = (op, email) =>
      op === 'put' || op === 'list subscribed'
        ? { status: op === 'put' ? 400 : 500, title: 'Boom', detail: `${email ?? 'leo@gmail.com'} could not be read` }
        : null
    mb.updateClient.mockRejectedValue(new Error('Mindbody API error: 500 - ana@gmail.com'))
    const res = await run()
    expect(res.status).toBe(500)
    const text = log()
    expect(text).not.toMatch(/@/)
    for (const address of ['ana@gmail.com', 'fake@example.com', 'leo@gmail.com']) expect(text).not.toContain(subscriberHash(address))
  })
})
