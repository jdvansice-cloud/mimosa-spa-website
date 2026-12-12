import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { IN_CHUNK } from './readAll'
import { deliverabilityVerdict, deliverabilityCounts } from './deliverability'

/**
 * The fake database behind a PostgREST whose "Max rows" is `cap`: a range read
 * answers at most `cap` rows, and must be ordered with the unique `id` last
 * (otherwise paging is not deterministic and the double refuses it). `inSizes`
 * collects the length of every `.in()` list on `email_sends`.
 */
function capped(tables: FakeTables, cap: number) {
  const base = fakeSupabase(tables)
  const inSizes: number[] = []
  const db = {
    from: (table: string) => {
      const q = base.from(table) as unknown as Record<string, (...a: unknown[]) => unknown>
      const orders: string[] = []
      const { order, range } = q
      const inner = q.in
      q.order = (col: unknown, o?: unknown) => (orders.push(String(col)), order(col, o))
      q.range = (from: unknown, to: unknown) => {
        if (orders[orders.length - 1] !== 'id') throw new Error(`capped: a page read of ${table} needs an order ending on id`)
        return range(from, Math.min(Number(to), Number(from) + cap - 1))
      }
      q.in = (col: unknown, values: unknown) => {
        if (table === 'email_sends') inSizes.push((values as unknown[]).length)
        return inner(col, values)
      }
      return q
    },
  } as unknown as SupabaseClient
  return { db, inSizes }
}

// The safety pause (spec §12): over the last 7 days, complaints at 0.05% and
// at least 2 of them, or bounces at 3% with at least 50 sent, stop every
// offer email until the owner resumes.

describe('deliverabilityVerdict', () => {
  it('one complaint in a thousand is fine', () => {
    expect(deliverabilityVerdict({ sent: 1000, bounced: 10, complained: 1 }).ok).toBe(true)
  })
  it('two complaints in a thousand pause', () => {
    const v = deliverabilityVerdict({ sent: 1000, bounced: 10, complained: 2 })
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toMatch(/queja/i)
  })
  it('bounces below fifty sent never pause', () => {
    expect(deliverabilityVerdict({ sent: 40, bounced: 5, complained: 0 }).ok).toBe(true)
  })
  it('three bounces in a hundred pause', () => {
    const v = deliverabilityVerdict({ sent: 100, bounced: 3, complained: 0 })
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toMatch(/rebote/i)
  })
  it('nothing sent and nothing wrong is fine', () => {
    expect(deliverabilityVerdict({ sent: 0, bounced: 0, complained: 0 }).ok).toBe(true)
  })
})

describe('deliverabilityCounts', () => {
  const now = new Date('2026-12-12T16:00:00Z')
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString()

  it('counts offer emails sent in the last 7 days and their bounces and complaints', async () => {
    const db = fakeSupabase({
      email_sends: [
        { id: 's1', status: 'sent', sent_at: daysAgo(1), resend_id: 're_1' },
        { id: 's2', status: 'sent', sent_at: daysAgo(6), resend_id: 're_2' },
        { id: 's3', status: 'sent', sent_at: daysAgo(8), resend_id: 're_3' }, // too old
        { id: 's4', status: 'failed', sent_at: null, resend_id: null },
        { id: 's5', status: 'queued', sent_at: null, resend_id: null },
      ],
      email_events: [
        { resend_id: 're_1', type: 'bounced', at: daysAgo(1) },
        { resend_id: 're_1', type: 'delivered', at: daysAgo(1) },
        { resend_id: 're_2', type: 'complained', at: daysAgo(2) },
        { resend_id: 're_3', type: 'bounced', at: daysAgo(9) }, // too old
      ],
    })
    expect(await deliverabilityCounts(db, now)).toEqual({ sent: 2, bounced: 1, complained: 1 })
  })

  it('leaves out bounces and complaints of the site\'s other emails (receipts, bookings)', async () => {
    const db = fakeSupabase({
      email_sends: [{ id: 's1', status: 'sent', sent_at: daysAgo(1), resend_id: 're_offer' }],
      email_events: [
        { resend_id: 're_receipt', type: 'bounced', at: daysAgo(1) },
        { resend_id: 're_booking', type: 'complained', at: daysAgo(1) },
        { resend_id: 're_offer', type: 'bounced', at: daysAgo(1) },
      ],
    })
    expect(await deliverabilityCounts(db, now)).toEqual({ sent: 1, bounced: 1, complained: 0 })
  })

  it('counts an email once however many bounce events it has', async () => {
    const db = fakeSupabase({
      email_sends: [{ id: 's1', status: 'sent', sent_at: daysAgo(1), resend_id: 're_1' }],
      email_events: [
        { resend_id: 're_1', type: 'bounced', at: daysAgo(2) },
        { resend_id: 're_1', type: 'bounced', at: daysAgo(1) },
      ],
    })
    expect((await deliverabilityCounts(db, now)).bounced).toBe(1)
  })

  describe('after the owner resumes', () => {
    const hoursAgo = (n: number) => new Date(now.getTime() - n * 3_600_000).toISOString()
    const week = () =>
      fakeSupabase({
        email_sends: [
          { id: 's1', status: 'sent', sent_at: daysAgo(3), resend_id: 're_1' },
          { id: 's2', status: 'sent', sent_at: daysAgo(2), resend_id: 're_2' },
          { id: 's3', status: 'sent', sent_at: hoursAgo(0.5), resend_id: 're_3' },
        ],
        email_events: [
          { resend_id: 're_1', type: 'complained', at: daysAgo(2) },
          { resend_id: 're_2', type: 'bounced', at: daysAgo(1) },
          { resend_id: 're_3', type: 'bounced', at: hoursAgo(0.2) },
        ],
      })

    it('counts sends, bounces and complaints from the resume on', async () => {
      expect(await deliverabilityCounts(week(), now, hoursAgo(1))).toEqual({ sent: 1, bounced: 1, complained: 0 })
    })
    it('a resume more than 7 days ago changes nothing', async () => {
      expect(await deliverabilityCounts(week(), now, daysAgo(10))).toEqual({ sent: 3, bounced: 2, complained: 1 })
    })
    it('no resume counts the whole 7 days', async () => {
      expect(await deliverabilityCounts(week(), now, null)).toEqual({ sent: 3, bounced: 2, complained: 1 })
    })
  })

  it('a server that answers fewer rows than asked (its own cap) still has every event counted', async () => {
    const n = 7
    const { db } = capped(
      {
        email_sends: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, status: 'sent', sent_at: daysAgo(1), resend_id: `re_${i}` })),
        // Every event at the same moment: only a unique column orders the pages.
        email_events: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, resend_id: `re_${i}`, type: 'bounced', at: daysAgo(1) })),
      },
      3
    )
    expect(await deliverabilityCounts(db, now)).toEqual({ sent: n, bounced: n, complained: 0 })
  })

  it('looks up more than IN_CHUNK emails in groups of at most IN_CHUNK, every group read whole', async () => {
    const n = 200
    const { db, inSizes } = capped(
      {
        email_sends: Array.from({ length: n }, (_, i) => ({ id: `s${String(i).padStart(3, '0')}`, status: 'sent', sent_at: daysAgo(1), resend_id: `re_${i}` })),
        email_events: Array.from({ length: n }, (_, i) => ({ id: `e${String(i).padStart(3, '0')}`, resend_id: `re_${i}`, type: i % 2 ? 'bounced' : 'complained', at: daysAgo(1) })),
      },
      40
    )
    expect(await deliverabilityCounts(db, now)).toEqual({ sent: n, bounced: n / 2, complained: n / 2 })
    expect(inSizes.length).toBeGreaterThanOrEqual(2)
    expect(Math.max(...inSizes)).toBeLessThanOrEqual(IN_CHUNK)
  })

  it('throws when the database does not answer', async () => {
    const db = fakeSupabase({ email_sends: [], email_events: [] }, { readFails: () => true })
    await expect(deliverabilityCounts(db, now)).rejects.toThrow()
  })
})
