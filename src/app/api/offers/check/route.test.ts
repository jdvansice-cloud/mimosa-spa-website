import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow } from '@/lib/testing/fakeSupabase'
import { captureLog } from '@/lib/testing/writtenLog'

// The real route and the real offer check, against a stand-in session, offer
// tables and Mindbody visits.
const session = vi.hoisted(() => ({ sessionClientId: vi.fn() }))
vi.mock('@/lib/portal/ownClient', () => session)

const store = vi.hoisted(() => ({ db: null as unknown as SupabaseClient }))
vi.mock('@/lib/orders/pipeline', () => ({ ordersAdminClient: () => store.db }))

const mb = vi.hoisted(() => ({ getClientVisits: vi.fn() }))
vi.mock('@/lib/booking/mindbody', () => ({ getClientVisits: (...a: unknown[]) => mb.getClientVisits(...a) }))

import { GET } from './route'

const offer = (over: FakeRow = {}): FakeRow => ({
  code: 'M7K2QX',
  kind: 'campaign',
  flow: null,
  offer_name: '90 al precio de 60',
  weekdays: [1, 2, 3, 4],
  valid_until: '2099-12-31',
  first_visit_only: false,
  promotion_id: null,
  client_id: null,
  active: true,
  ...over,
})

const THURSDAY = '2026-12-17'
const FRIDAY = '2026-12-18'
let caller = 0
const ask = (query: string) =>
  GET(new NextRequest(`https://mimosa.example/api/offers/check?${query}`, { headers: { 'x-forwarded-for': `192.0.2.${++caller % 250}` } }))

let written: () => string
beforeEach(() => {
  written = captureLog()
  session.sessionClientId.mockReset().mockResolvedValue(100012345)
  store.db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [] })
  mb.getClientVisits.mockReset().mockResolvedValue({ visits: [], pagination: { TotalResults: 0 } })
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/offers/check', () => {
  it('401 for a visitor who is not signed in, asking nothing else', async () => {
    session.sessionClientId.mockResolvedValue(null)
    const res = await ask(`code=M7K2QX&date=${THURSDAY}`)
    expect(res.status).toBe(401)
    expect(mb.getClientVisits).not.toHaveBeenCalled()
  })

  it('500 when the session link cannot be read', async () => {
    session.sessionClientId.mockRejectedValue(new Error('db down'))
    expect((await ask(`code=M7K2QX&date=${THURSDAY}`)).status).toBe(500)
  })

  it.each([
    ['no code', `date=${THURSDAY}`],
    ['no date', 'code=M7K2QX'],
    ['a code too short', `code=abc&date=${THURSDAY}`],
    ['a code with other characters', `code=${encodeURIComponent('<x>y')}&date=${THURSDAY}`],
    ['a date that is not YYYY-MM-DD', 'code=M7K2QX&date=17-12-2026'],
    ['a date with a time', 'code=M7K2QX&date=2026-12-17T10:00'],
    ['a date that does not exist', 'code=M7K2QX&date=2026-02-30'],
  ])('400 for %s', async (_what, query) => {
    const res = await ask(query)
    expect(res.status).toBe(400)
    expect(mb.getClientVisits).not.toHaveBeenCalled()
  })

  it('a Thursday on a Mon–Thu offer: ok, with its name (the code read in any case)', async () => {
    const res = await ask(`code=m7k2qx&date=${THURSDAY}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, code: 'M7K2QX', offerName: '90 al precio de 60', promotionId: null })
  })

  it('a Friday on a Mon–Thu offer: the weekday refusal, with the days', async () => {
    const res = await ask(`code=M7K2QX&date=${FRIDAY}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: false, reason: 'weekday', weekdays: [1, 2, 3, 4] })
  })

  it('checks for the signed-in client: a code they already used is refused', async () => {
    store.db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [{ code: 'M7K2QX', client_id: '100012345' }] })
    expect(await (await ask(`code=M7K2QX&date=${THURSDAY}`)).json()).toEqual({ ok: false, reason: 'used' })
  })

  it('a first-visit offer asks Mindbody for the visits before that day', async () => {
    store.db = fakeSupabase({ email_offers: [offer({ first_visit_only: true })], email_offer_uses: [] })
    mb.getClientVisits.mockResolvedValue({ visits: [{ AppointmentStatus: 'Completed', SignedIn: true }], pagination: { TotalResults: 1 } })
    expect(await (await ask(`code=M7K2QX&date=${THURSDAY}`)).json()).toEqual({ ok: false, reason: 'not_first_visit' })
    expect(mb.getClientVisits.mock.calls[0][0]).toMatchObject({ clientId: '100012345', endDate: '2026-12-16' })
  })

  it('500 with an error when the offers cannot be read, logging the client id and code only', async () => {
    store.db = fakeSupabase({ email_offers: [offer()], email_offer_uses: [] }, { readFails: () => true })
    const res = await ask(`code=M7K2QX&date=${THURSDAY}`)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(written()).toContain('100012345')
    expect(written()).toContain('M7K2QX')
  })

  it('500 when Mindbody cannot say whether it is a first visit', async () => {
    store.db = fakeSupabase({ email_offers: [offer({ first_visit_only: true })], email_offer_uses: [] })
    mb.getClientVisits.mockRejectedValue(new Error('Mindbody API error: 503'))
    expect((await ask(`code=M7K2QX&date=${THURSDAY}`)).status).toBe(500)
  })
})
