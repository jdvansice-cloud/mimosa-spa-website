import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'

const state = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, fail: false }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => fakeSupabase(state.tables as FakeTables, { writeFails: () => state.fail }),
}))

import { POST } from './route'

const key = Buffer.from('route-test-key-material')
const secret = `whsec_${key.toString('base64')}`

function send(payload: unknown, opts: { raw?: string; ts?: number; badSig?: boolean; noHeaders?: boolean } = {}) {
  const body = opts.raw ?? JSON.stringify(payload)
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000))
  const sig = crypto.createHmac('sha256', key).update(`msg_1.${ts}.${body}`).digest('base64')
  const headers: Record<string, string> = opts.noHeaders
    ? {}
    : { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': `v1,${opts.badSig ? 'AAAA' : sig}` }
  return POST(new NextRequest('https://mimosa.example/api/mailer/resend-webhook', { method: 'POST', body, headers }))
}

const event = (type: string, data: Record<string, unknown> = {}) => ({
  type,
  created_at: '2026-12-12T15:00:00.000Z',
  data: { email_id: 're_1', to: ['Ana@Gmail.com'], ...data },
})

describe('POST /api/mailer/resend-webhook', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', secret)
    state.fail = false
    state.tables = { email_consents: [], email_events: [] }
  })
  afterEach(() => vi.unstubAllEnvs())

  it('401 and nothing written when the secret is unset', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '')
    expect((await send(event('email.complained'))).status).toBe(401)
    expect(state.tables.email_consents).toHaveLength(0)
    expect(state.tables.email_events).toHaveLength(0)
  })

  it('401 for a bad signature, missing headers or a stale timestamp', async () => {
    expect((await send(event('email.complained'), { badSig: true })).status).toBe(401)
    expect((await send(event('email.complained'), { noHeaders: true })).status).toBe(401)
    expect((await send(event('email.complained'), { ts: Math.floor(Date.now() / 1000) - 400 })).status).toBe(401)
    expect(state.tables.email_consents).toHaveLength(0)
    expect(state.tables.email_events).toHaveLength(0)
  })

  it('a complaint records a no/complaint and an event', async () => {
    expect((await send(event('email.complained'))).status).toBe(200)
    expect(state.tables.email_consents).toHaveLength(1)
    expect(state.tables.email_consents[0]).toMatchObject({ email: 'ana@gmail.com', status: 'no', source: 'complaint' })
    expect(state.tables.email_events[0]).toMatchObject({ resend_id: 're_1', type: 'complained', at: '2026-12-12T15:00:00.000Z' })
  })

  it('a permanent bounce records a no/bounce for every recipient and an event', async () => {
    const res = await send(event('email.bounced', { to: ['a@x.com', 'b@x.com'], bounce: { type: 'Permanent' } }))
    expect(res.status).toBe(200)
    expect(state.tables.email_consents.map((r) => [r.email, r.source])).toEqual([['a@x.com', 'bounce'], ['b@x.com', 'bounce']])
    expect(state.tables.email_events).toHaveLength(1)
    expect(state.tables.email_events[0]).toMatchObject({ type: 'bounced' })
  })

  it('a transient bounce records only the event', async () => {
    expect((await send(event('email.bounced', { bounce: { type: 'Transient' } }))).status).toBe(200)
    expect(state.tables.email_consents).toHaveLength(0)
    expect(state.tables.email_events).toHaveLength(1)
  })

  it('a click stores the event but never its link (a gift card or booking email\'s link can be a bearer link); delivered and opened store events', async () => {
    const giftLink = 'https://www.mimosaretreat.com/es/regalo/ver?serial=MO000024&token=abc123'
    await send(event('email.clicked', { click: { link: giftLink } }))
    await send(event('email.delivered'))
    await send(event('email.opened'))
    expect(state.tables.email_events.map((r) => [r.type, r.url ?? null])).toEqual([
      ['clicked', null],
      ['delivered', null],
      ['opened', null],
    ])
    expect(JSON.stringify(state.tables.email_events)).not.toContain('MO000024')
    expect(state.tables.email_consents).toHaveLength(0)
  })

  it('the same event delivered twice leaves one row and answers 200', async () => {
    expect((await send(event('email.delivered'))).status).toBe(200)
    expect((await send(event('email.delivered'))).status).toBe(200)
    expect(state.tables.email_events).toHaveLength(1)
  })

  it('an unknown type answers 200 and writes nothing', async () => {
    expect((await send(event('email.sent'))).status).toBe(200)
    expect(state.tables.email_events).toHaveLength(0)
    expect(state.tables.email_consents).toHaveLength(0)
  })

  it('400 for malformed JSON with a valid signature', async () => {
    expect((await send(null, { raw: '{not json' })).status).toBe(400)
  })

  it('500 when the database write fails, so Resend retries', async () => {
    state.fail = true
    expect((await send(event('email.delivered'))).status).toBe(500)
  })
})
