import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The bag's checkout has its own switch (checkout_settings.checkout_enabled):
// with it off, POST /api/checkout refuses every payment. Pages that advertise
// buying online ask this reader first. "Off" is its safe answer, and an
// unanswered read must not be kept by Next's data cache as if it were the switch.

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  down: false,
  unreachable: false,
  blank: false,
  reads: [] as string[],
}))

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('@/lib/testing/fakeSupabase')
  const blankClient = () => {
    const answer = { data: null, error: null }
    const q = { from: () => q, select: () => q, eq: () => q, single: async () => answer }
    return q
  }
  return {
    createClient: () => {
      if (db.unreachable) throw new TypeError('fetch failed')
      if (db.blank) return blankClient()
      return fakeSupabase(db.tables, {
        readFails: (table) => {
          db.reads.push(table)
          return db.down
        },
      })
    },
  }
})
// A cache that keeps what the reader returned, as Next's does.
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { isCheckoutEnabled } from './checkoutEnabled'

const failedReads: Array<[string, { fail: () => void; recover: () => void }]> = [
  ['the database answers with an error', { fail: () => (db.down = true), recover: () => (db.down = false) }],
  ['the read throws', { fail: () => (db.unreachable = true), recover: () => (db.unreachable = false) }],
  ['the answer has neither a row nor an error', { fail: () => (db.blank = true), recover: () => (db.blank = false) }],
]

beforeEach(() => {
  forgetKeptAnswers()
  db.tables = { checkout_settings: [{ id: 1, checkout_enabled: true, services_enabled: false }] }
  db.down = false
  db.unreachable = false
  db.blank = false
  db.reads = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('isCheckoutEnabled', () => {
  it('is on when the switch is on, and asks the database once while the answer is kept', async () => {
    expect(await isCheckoutEnabled()).toBe(true)
    expect(await isCheckoutEnabled()).toBe(true)
    expect(db.reads).toEqual(['checkout_settings'])
  })

  it('is off when the switch is off', async () => {
    db.tables.checkout_settings[0].checkout_enabled = false
    expect(await isCheckoutEnabled()).toBe(false)
  })

  it('is off when the switch was never set', async () => {
    db.tables.checkout_settings = []
    expect(await isCheckoutEnabled()).toBe(false)
    db.tables.checkout_settings = [{ id: 1, checkout_enabled: null }]
    forgetKeptAnswers()
    expect(await isCheckoutEnabled()).toBe(false)
  })

  it.each(failedReads)('counts as off when %s, and does not keep that answer', async (_name, { fail, recover }) => {
    fail()
    expect(await isCheckoutEnabled()).toBe(false)
    recover()
    expect(await isCheckoutEnabled()).toBe(true)
  })
})
