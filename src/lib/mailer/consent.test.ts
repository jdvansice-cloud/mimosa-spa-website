import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeRow, type FakeTables } from '@/lib/testing/fakeSupabase'
import { normalizeEmail, latestConsent, latestConsentRows, recordConsent, CONSENT_WORDING } from './consent'
import { IN_CHUNK } from './readAll'

describe('consent store', () => {
  it('normalizes case and spaces', () => {
    expect(normalizeEmail(' Ana@Gmail.com ')).toBe('ana@gmail.com')
    expect(normalizeEmail('no-at-sign')).toBeNull()
    expect(normalizeEmail('')).toBeNull()
    expect(normalizeEmail(null)).toBeNull()
  })
  it('the latest row per email wins', async () => {
    const db = fakeSupabase({ email_consents: [
      { email: 'ana@gmail.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
      { email: 'ana@gmail.com', status: 'no', at: '2026-12-05T10:00:00Z' },
      { email: 'leo@gmail.com', status: 'yes', at: '2026-12-02T10:00:00Z' } ] })
    const m = await latestConsent(db, ['ANA@gmail.com ', 'leo@gmail.com', 'new@x.com', 'bad'])
    expect(m.get('ana@gmail.com')).toBe('no')
    expect(m.get('leo@gmail.com')).toBe('yes')
    expect(m.has('new@x.com')).toBe(false)
    expect(m.size).toBe(2)
  })
  it('latestConsentRows answers the latest row\'s status, source and time', async () => {
    const db = fakeSupabase({ email_consents: [
      { email: 'ana@gmail.com', status: 'yes', source: 'mailchimp', at: '2026-12-01T10:00:00Z' },
      { email: 'ana@gmail.com', status: 'no', source: 'unsubscribe', at: '2026-12-05T10:00:00Z' },
      { email: 'leo@gmail.com', status: 'yes', source: 'signin', at: '2026-12-02T10:00:00Z' } ] })
    const m = await latestConsentRows(db, [' ANA@gmail.com', 'leo@gmail.com', 'new@x.com'])
    expect(Object.fromEntries(m)).toEqual({
      'ana@gmail.com': { status: 'no', source: 'unsubscribe', at: '2026-12-05T10:00:00Z' },
      'leo@gmail.com': { status: 'yes', source: 'signin', at: '2026-12-02T10:00:00Z' },
    })
  })
  it('reads more than 500 addresses in chunks', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ email: `u${i}@x.com`, status: 'yes', at: '2026-12-01T10:00:00Z' }))
    const m = await latestConsent(fakeSupabase({ email_consents: rows }), rows.map((r) => r.email))
    expect(m.size).toBe(1200)
  })
  it('reads 400 addresses in groups of at most IN_CHUNK: several short requests, never one long URL', async () => {
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, email: `u${i}@x.com`, status: 'yes', at: '2026-12-01T10:00:00Z' }))
    const base = fakeSupabase({ email_consents: rows })
    const sizes: number[] = []
    const db = {
      from: (table: string) => {
        const q = base.from(table) as unknown as Record<string, (...a: unknown[]) => unknown>
        const inner = q.in
        q.in = (col: unknown, values: unknown) => {
          sizes.push((values as unknown[]).length)
          return inner(col, values)
        }
        return q
      },
    } as unknown as SupabaseClient
    const m = await latestConsent(db, rows.map((r) => r.email))
    expect(m.size).toBe(400)
    expect(sizes.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(IN_CHUNK)
  })
  it('recordConsent stores the normalized address', async () => {
    const tables: FakeTables = { email_consents: [] }
    await recordConsent(fakeSupabase(tables), { email: ' Ana@Gmail.com ', clientId: '42', status: 'yes', source: 'signin', wording: CONSENT_WORDING.es })
    expect(tables.email_consents).toHaveLength(1)
    expect(tables.email_consents[0]).toMatchObject({ email: 'ana@gmail.com', client_id: '42', status: 'yes', source: 'signin', wording: CONSENT_WORDING.es })
  })
  it('recordConsent refuses an unusable address and writes nothing', async () => {
    const tables: FakeTables = { email_consents: [] }
    await expect(recordConsent(fakeSupabase(tables), { email: 'nope', clientId: null, status: 'no', source: 'admin' })).rejects.toThrow()
    expect(tables.email_consents).toHaveLength(0)
  })
  it('recordConsent throws when the database refuses', async () => {
    const db = fakeSupabase({ email_consents: [] }, { writeFails: () => true })
    await expect(recordConsent(db, { email: 'a@b.com', clientId: null, status: 'no', source: 'admin' })).rejects.toThrow()
  })
})

/**
 * PostgREST with its "Max rows" set to `cap`: whatever range is asked for, at
 * most `cap` rows come back. Rows are in the order asked for, or in stored
 * order when none is. A page read (range) must be ordered with the unique `id`
 * last, or paging is not deterministic and the double refuses it. `failOn`
 * makes that request (1 = the first) answer with an error.
 */
function cappedConsents(rows: FakeRow[], cap: number, failOn?: number): { db: SupabaseClient; requests: () => number } {
  let requests = 0
  const db = {
    from: () => {
      let list = rows
      const orders: Array<{ col: string; asc: boolean }> = []
      let range: [number, number] | null = null
      const q = {
        select: () => q,
        in: (col: string, values: unknown[]) => ((list = list.filter((r) => values.includes(r[col]))), q),
        order: (col: string, o?: { ascending?: boolean }) => (orders.push({ col, asc: o?.ascending !== false }), q),
        range: (from: number, to: number) => ((range = [from, to]), q),
        then: <T>(resolve: (v: { data: FakeRow[] | null; error: { message: string } | null }) => T, reject?: (e: unknown) => T) => {
          requests++
          if (requests === failOn) return Promise.resolve({ data: null, error: { message: 'statement timeout' } }).then(resolve, reject)
          if (range && orders[orders.length - 1]?.col !== 'id') throw new Error('cappedConsents: a page read needs an order ending on id')
          const sorted = [...list].sort((a, b) => {
            for (const o of orders) {
              const c = String(a[o.col]).localeCompare(String(b[o.col]))
              if (c) return o.asc ? c : -c
            }
            return 0
          })
          const [from, to] = range ?? [0, Infinity]
          return Promise.resolve({ data: sorted.slice(from, Math.min(to + 1, from + cap)), error: null }).then(resolve, reject)
        },
      }
      return q
    },
  } as unknown as SupabaseClient
  return { db, requests: () => requests }
}

describe('latestConsent past the server\'s row cap', () => {
  it('an unsubscribe stored after several yeses still wins when each answer holds 3 rows', async () => {
    const { db } = cappedConsents(
      [
        { id: 'c1', email: 'ana@gmail.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
        { id: 'c2', email: 'ana@gmail.com', status: 'yes', at: '2026-12-02T10:00:00Z' },
        { id: 'c3', email: 'ana@gmail.com', status: 'yes', at: '2026-12-03T10:00:00Z' },
        { id: 'c4', email: 'leo@gmail.com', status: 'yes', at: '2026-12-04T10:00:00Z' },
        { id: 'c5', email: 'ana@gmail.com', status: 'no', at: '2026-12-10T10:00:00Z' },
      ],
      3
    )
    const m = await latestConsent(db, ['ana@gmail.com', 'leo@gmail.com'])
    expect(m.get('ana@gmail.com')).toBe('no')
    expect(m.get('leo@gmail.com')).toBe('yes')
  })

  it('reads every page: an address whose rows all sit past the first page is still found', async () => {
    const { db } = cappedConsents(
      [
        { id: 'a1', email: 'aaa@x.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
        { id: 'a2', email: 'aaa@x.com', status: 'yes', at: '2026-12-02T10:00:00Z' },
        { id: 'a3', email: 'aaa@x.com', status: 'yes', at: '2026-12-03T10:00:00Z' },
        { id: 'b1', email: 'bea@x.com', status: 'yes', at: '2026-12-01T10:00:00Z' },
        { id: 'b2', email: 'bea@x.com', status: 'no', at: '2026-12-09T10:00:00Z' },
        { id: 'z1', email: 'zoe@x.com', status: 'yes', at: '2026-12-05T10:00:00Z' },
      ],
      3
    )
    const m = await latestConsent(db, ['aaa@x.com', 'bea@x.com', 'zoe@x.com'])
    expect(Object.fromEntries(m)).toEqual({ 'aaa@x.com': 'yes', 'bea@x.com': 'no', 'zoe@x.com': 'yes' })
  })

  it('throws when a later page fails, rather than answering from the first page', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, email: 'ana@gmail.com', status: 'yes', at: `2026-12-0${i + 1}T10:00:00Z` }))
    const { db } = cappedConsents(rows, 3, 2)
    await expect(latestConsent(db, ['ana@gmail.com'])).rejects.toThrow(/latestConsent/)
  })
})
