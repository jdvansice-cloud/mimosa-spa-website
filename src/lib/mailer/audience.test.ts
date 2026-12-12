import { describe, it, expect } from 'vitest'
import {
  applyLimits,
  isHoldout,
  secondVisitStep,
  visitDates,
  winbackMark,
  type Candidate,
  type RecentSend,
  type VisitRow,
} from './audience'

const TODAY = '2026-12-12'

function cand(clientId: string, email: string, flow: Candidate['flow'], step = 1): Candidate {
  return { clientId, email, firstName: 'Ana', flow, step, period: 'p' }
}

describe('secondVisitStep', () => {
  it('maps day windows', () => {
    expect(secondVisitStep('2026-11-21', TODAY)).toBe(1) // 21
    expect(secondVisitStep('2026-11-19', TODAY)).toBe(1) // 23
    expect(secondVisitStep('2026-11-14', TODAY)).toBe(2) // 28
    expect(secondVisitStep('2026-11-12', TODAY)).toBe(2) // 30
    expect(secondVisitStep('2026-11-25', TODAY)).toBeNull() // 17
    expect(secondVisitStep('2026-11-18', TODAY)).toBeNull() // 24
    expect(secondVisitStep('2026-11-11', TODAY)).toBeNull() // 31
  })
})

describe('winbackMark', () => {
  it('exact marks without catch-up', () => {
    expect(winbackMark('2026-10-13', TODAY, false)).toBe(60)
    expect(winbackMark('2026-10-11', TODAY, false)).toBe(60) // 62
    expect(winbackMark('2026-10-10', TODAY, false)).toBeNull() // 63
    expect(winbackMark('2026-07-15', TODAY, false)).toBeNull() // 150
    expect(winbackMark('2026-08-14', TODAY, false)).toBe(120)
    expect(winbackMark('2026-06-15', TODAY, false)).toBe(180)
  })
  it('catch-up picks greatest mark reached, up to 540 days', () => {
    expect(winbackMark('2026-07-15', TODAY, true)).toBe(120) // 150
    expect(winbackMark('2026-10-13', TODAY, true)).toBe(60)
    expect(winbackMark('2025-06-01', TODAY, true)).toBeNull() // 559
    expect(winbackMark('2025-06-21', TODAY, true)).toBe(180) // 539
    expect(winbackMark('2026-11-12', TODAY, true)).toBeNull() // 30
  })
})

describe('isHoldout', () => {
  it('is about 10% and stable', () => {
    let n = 0
    for (let i = 1; i <= 10000; i++) if (isHoldout(String(i), 'winback')) n++
    expect(n).toBeGreaterThan(900)
    expect(n).toBeLessThan(1100)
    expect(isHoldout('42', 'birthday')).toBe(isHoldout('42', 'birthday'))
  })
})

describe('visitDates', () => {
  const v = (client_id: string, d: string, status: string): VisitRow => ({
    client_id,
    start_datetime: `${d}T10:00:00`,
    status,
  })
  it('computes first, last, future', () => {
    const r = visitDates(
      [
        v('1', '2026-10-01', 'Completed'),
        v('1', '2026-11-01', 'Arrived'),
        v('1', '2026-09-01', 'NoShow'),
        v('1', '2026-08-01', 'Cancelled'),
        v('2', '2026-12-20', 'Booked'),
        v('3', '2026-12-13', 'Confirmed'),
        v('4', '2026-12-01', 'Booked'),
        v('5', '2026-12-12', 'Booked'),
        v('6', '2026-12-13', 'Completed'),
      ],
      TODAY,
    )
    expect(r.first.get('1')).toBe('2026-10-01')
    expect(r.last.get('1')).toBe('2026-11-01')
    expect(r.first.has('2')).toBe(false)
    expect(r.future.has('2')).toBe(true)
    expect(r.future.has('3')).toBe(true)
    expect(r.future.has('4')).toBe(false)
    expect(r.future.has('5')).toBe(false)
    expect(r.first.has('6')).toBe(false)
  })
})

describe('applyLimits', () => {
  it('same flow, same address on two records: lowest id kept', () => {
    const r = applyLimits([cand('2', 'a@x.com', 'winback', 60), cand('1', 'a@x.com', 'winback', 60)], [], TODAY)
    expect(r.send.map((c) => c.clientId)).toEqual(['1'])
    expect(r.skipped).toHaveLength(1)
    expect(r.skipped[0].candidate.clientId).toBe('2')
    expect(r.skipped[0].reason).toBe('duplicate_email')
  })
  it('mixed case and spaces are the same person', () => {
    const r = applyLimits([cand('10', ' Ana@Gmail.com ', 'winback'), cand('9', 'ana@gmail.com', 'winback')], [], TODAY)
    expect(r.send.map((c) => c.clientId)).toEqual(['9'])
    expect(r.skipped[0].reason).toBe('duplicate_email')
  })
  it('numeric id order, not string order', () => {
    const r = applyLimits([cand('10', 'a@x.com', 'winback'), cand('9', 'a@x.com', 'winback')], [], TODAY)
    expect(r.send[0].clientId).toBe('9')
  })
  it('higher-priority flow wins the day', () => {
    const r = applyLimits([cand('1', 'a@x.com', 'winback', 60), cand('1', 'a@x.com', 'birthday')], [], TODAY)
    expect(r.send.map((c) => c.flow)).toEqual(['birthday'])
    expect(r.skipped[0].candidate.flow).toBe('winback')
    expect(r.skipped[0].reason).toBe('same_day')
  })
  it('send keeps flow priority order', () => {
    const r = applyLimits(
      [cand('1', 'a@x.com', 'winback'), cand('2', 'b@x.com', 'second_visit'), cand('3', 'c@x.com', 'birthday')],
      [],
      TODAY,
    )
    expect(r.send.map((c) => c.flow)).toEqual(['birthday', 'second_visit', 'winback'])
  })
  it('limit_3d: a send 2 days ago blocks, 3 days ago does not', () => {
    const recent = (d: string): RecentSend[] => [{ email: 'A@x.com', flow: 'winback', sentOn: d }]
    expect(applyLimits([cand('1', 'a@x.com', 'winback')], recent('2026-12-10'), TODAY).skipped[0].reason).toBe('limit_3d')
    expect(applyLimits([cand('1', 'a@x.com', 'winback')], recent('2026-12-09'), TODAY).send).toHaveLength(1)
  })
  it('limit_30d: four sends, 29 days counts, 30 does not', () => {
    const mk = (days: string[]): RecentSend[] => days.map((d) => ({ email: 'a@x.com', flow: 'winback', sentOn: d }))
    const four = mk(['2026-11-13', '2026-11-20', '2026-11-25', '2026-12-01']) // 29, 22, 17, 11
    expect(applyLimits([cand('1', 'a@x.com', 'winback')], four, TODAY).skipped[0].reason).toBe('limit_30d')
    const edge = mk(['2026-11-12', '2026-11-20', '2026-11-25', '2026-12-01']) // 30 days ago not counted
    expect(applyLimits([cand('1', 'a@x.com', 'winback')], edge, TODAY).send).toHaveLength(1)
    const three = four.slice(0, 3)
    expect(applyLimits([cand('1', 'a@x.com', 'winback')], three, TODAY).send).toHaveLength(1)
  })
  it('other addresses are unaffected by recent sends', () => {
    const r = applyLimits([cand('1', 'b@x.com', 'winback')], [{ email: 'a@x.com', flow: 'winback', sentOn: TODAY }], TODAY)
    expect(r.send).toHaveLength(1)
  })
})
