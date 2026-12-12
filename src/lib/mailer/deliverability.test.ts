import { describe, it, expect } from 'vitest'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { deliverabilityVerdict, deliverabilityCounts } from './deliverability'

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

  it('throws when the database does not answer', async () => {
    const db = fakeSupabase({ email_sends: [], email_events: [] }, { readFails: () => true })
    await expect(deliverabilityCounts(db, now)).rejects.toThrow()
  })
})
