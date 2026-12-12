import { describe, it, expect } from 'vitest'
import { campaignResults, flowResults, queueCounts, type ResultSend } from './stats'

// The admin page's numbers: per flow, what the emails did and whether the
// people who got one came back more than the comparison group.

const send = (n: number, over: Partial<ResultSend> = {}): ResultSend => ({
  client_id: `c${n}`,
  flow: 'second_visit',
  status: 'sent',
  sent_at: '2026-12-01T15:00:00Z',
  // 10:00 on 1 December in Panama.
  created_at: '2026-12-01T15:00:00Z',
  offer_code: `CODE${n}`,
  resend_id: `r${n}`,
  ...over,
})

describe('flowResults', () => {
  it('counts the sent group and the comparison group of a flow', () => {
    const sends = [
      ...Array.from({ length: 10 }, (_, i) => send(i + 1)),
      send(11, { status: 'holdout', offer_code: null, resend_id: null, sent_at: null }),
      send(12, { status: 'holdout', offer_code: null, resend_id: null, sent_at: null }),
    ]
    const events = [
      { resend_id: 'r1', type: 'delivered' },
      { resend_id: 'r2', type: 'delivered' },
      { resend_id: 'r1', type: 'opened' },
      { resend_id: 'r1', type: 'opened' }, // a second open of the same email
      { resend_id: 'r2', type: 'opened' },
      { resend_id: 'r3', type: 'opened' },
      { resend_id: 'r3', type: 'clicked' },
      { resend_id: 'not-ours', type: 'opened' },
    ]
    const uses = [{ code: 'CODE1' }, { code: 'CODE5' }, { code: 'ARROCHA' }]
    const completedVisits = [
      { client_id: 'c1', date: '2026-12-05' },
      { client_id: 'c2', date: '2026-12-31' }, // the 30th day after
      { client_id: 'c3', date: '2026-12-10' },
      { client_id: 'c3', date: '2026-12-20' }, // the same client twice counts once
      { client_id: 'c4', date: '2026-12-02' },
      { client_id: 'c5', date: '2027-01-01' }, // the 31st day: too late
      { client_id: 'c6', date: '2026-11-30' }, // before the email
      { client_id: 'c7', date: '2026-12-01' }, // the same day the row was written
      { client_id: 'c11', date: '2026-12-15' },
    ]

    const [birthday, secondVisit, winback] = flowResults({ sends, events, uses, completedVisits })

    expect(secondVisit).toEqual({
      flow: 'second_visit',
      sent: 10,
      delivered: 2,
      opened: 3,
      clicked: 1,
      booked: 2,
      visited30: 4,
      holdout: 2,
      holdoutVisited30: 1,
    })
    expect(birthday).toMatchObject({ flow: 'birthday', sent: 0, holdout: 0, visited30: 0 })
    expect(winback).toMatchObject({ flow: 'winback', sent: 0, holdout: 0, visited30: 0 })
  })

  it('does not count a row the sender claimed but may not have sent, nor a queued, failed or skipped one', () => {
    const sends = [
      send(1, { status: 'failed', skip_reason: 'sending', resend_id: null, sent_at: null }),
      send(2, { status: 'failed', skip_reason: 'Resend said no', resend_id: null, sent_at: null }),
      send(3, { status: 'queued', resend_id: null, sent_at: null }),
      send(4, { status: 'skipped', skip_reason: 'no_consent', resend_id: null, sent_at: null }),
    ]
    const completedVisits = sends.map((s) => ({ client_id: s.client_id, date: '2026-12-05' }))

    const secondVisit = flowResults({ sends, events: [], uses: [{ code: 'CODE1' }], completedVisits })[1]

    expect(secondVisit).toMatchObject({ sent: 0, booked: 0, visited30: 0, holdout: 0, holdoutVisited30: 0 })
  })

  it('reads the row date on Panama time', () => {
    // 03:00 UTC on 2 December is still 1 December in Panama: a visit on the 2nd is after it.
    const sends = [send(1, { created_at: '2026-12-02T03:00:00Z' })]
    const r = flowResults({ sends, events: [], uses: [], completedVisits: [{ client_id: 'c1', date: '2026-12-02' }] })[1]
    expect(r.visited30).toBe(1)
  })
})

describe('queueCounts', () => {
  it('counts the rows of each flow by status, a claimed row as "possibly sent", never as failed', () => {
    const counts = queueCounts([
      { flow: 'birthday', status: 'queued', skip_reason: null },
      { flow: 'birthday', status: 'sent', skip_reason: null },
      { flow: 'birthday', status: 'failed', skip_reason: 'sending' },
      { flow: 'birthday', status: 'failed', skip_reason: 'Resend said no' },
      { flow: 'birthday', status: 'skipped', skip_reason: 'no_consent' },
      { flow: 'birthday', status: 'holdout', skip_reason: null },
      { flow: 'winback', status: 'queued', skip_reason: null },
      { flow: 'other', status: 'queued', skip_reason: null },
    ])
    expect(counts.birthday).toEqual({ queued: 1, sent: 1, maybeSent: 1, failed: 1, skipped: 1, holdout: 1 })
    expect(counts.second_visit).toEqual({ queued: 0, sent: 0, maybeSent: 0, failed: 0, skipped: 0, holdout: 0 })
    expect(counts.winback.queued).toBe(1)
  })
})

describe('campaignResults', () => {
  it('counts each code\'s uses and the clients who came within 30 days of using it', () => {
    const offers = [
      { code: 'ARROCHA', offer_name: 'Masaje de bienvenida', valid_until: '2027-03-31', active: true, weekdays: [1, 2, 3, 4], promotion_id: null, created_at: '2026-12-12T15:00:00Z' },
      { code: 'OTRO', offer_name: 'Otro', valid_until: '2027-03-31', active: false, weekdays: [1], promotion_id: null, created_at: '2026-12-10T15:00:00Z' },
    ]
    const uses = [
      // 22:00 on 14 December in Panama (03:00 UTC on the 15th).
      { code: 'ARROCHA', client_id: 'a', used_at: '2026-12-15T03:00:00Z' },
      { code: 'ARROCHA', client_id: 'b', used_at: '2026-12-15T15:00:00Z' },
      { code: 'ARROCHA', client_id: 'c', used_at: '2026-12-15T15:00:00Z' },
    ]
    const completedVisits = [
      { client_id: 'a', date: '2026-12-14' }, // the day it was used
      { client_id: 'b', date: '2027-01-20' }, // more than 30 days later
      { client_id: 'c', date: '2026-12-10' }, // before
      { client_id: 'c', date: '2026-12-17' },
    ]

    const [arrocha, otro] = campaignResults({ offers, uses, completedVisits })

    expect(arrocha).toEqual({
      code: 'ARROCHA',
      offerName: 'Masaje de bienvenida',
      validUntil: '2027-03-31',
      active: true,
      weekdays: [1, 2, 3, 4],
      promotionId: null,
      uses: 3,
      visited30: 2,
    })
    expect(otro).toMatchObject({ code: 'OTRO', active: false, uses: 0, visited30: 0 })
  })
})
