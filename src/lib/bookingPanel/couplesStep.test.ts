import { describe, expect, it } from 'vitest'
import {
  couplesAble,
  couplesAddonsReady,
  couplesDays,
  couplesEligible,
  couplesLengths,
  couplesOffered,
  couplesTotals,
} from './couplesStep'
import type { ServiceRow } from './services'
import type { AvailabilityDay, PanelStaff, PanelTreatment } from './types'

const row = (id: number, min: number): ServiceRow => ({
  id,
  name: `Tratamiento ${id} - ${min} min`,
  durationMinutes: min,
  priceCents: 7900,
  isAddon: false,
  category: 'Masajes',
  description: '',
})
const t = (id: number, min: number, priceCents: number): PanelTreatment => ({
  id,
  name: `Tratamiento ${id} - ${min} min`,
  durationMinutes: min,
  priceCents,
  isAddon: false,
})

describe('couplesEligible', () => {
  const rows = [row(101, 60), row(102, 60), row(103, 90), row(104, 75), { ...row(105, 60), isAddon: true }]

  it('keeps ticked main treatments of exactly 60 or 90 minutes', () => {
    // 104 is 75 min, 105 an add-on, 102 not ticked
    expect(couplesEligible(rows, [101, 103, 104, 105]).map((r) => r.id)).toEqual([101, 103])
  })

  it('nothing ticked, nothing eligible', () => {
    expect(couplesEligible(rows, [])).toEqual([])
  })
})

describe('couplesLengths', () => {
  const rows = [row(101, 60), row(102, 60), row(103, 90), row(104, 75), { ...row(105, 60), isAddon: true }]

  it('only the lengths that have a treatment, ascending', () => {
    expect(couplesLengths(couplesEligible(rows, [103]))).toEqual([90])
    expect(couplesLengths(couplesEligible(rows, [103, 101, 102]))).toEqual([60, 90])
    expect(couplesLengths([])).toEqual([])
  })
})

describe('couplesTotals', () => {
  it('the length once, the two prices added', () => {
    expect(couplesTotals(t(101, 60, 7900), t(101, 60, 7900))).toEqual({ minutes: 60, priceCents: 15800 })
    expect(couplesTotals(t(101, 60, 7900), t(102, 60, 8500))).toEqual({ minutes: 60, priceCents: 16400 })
  })

  it('nothing until both are chosen', () => {
    expect(couplesTotals(t(101, 60, 7900), null)).toBeNull()
    expect(couplesTotals(null, t(101, 60, 7900))).toBeNull()
    expect(couplesTotals(null, null)).toBeNull()
  })
})

describe('couplesOffered', () => {
  it('needs the flag or the couples address', () => {
    expect(couplesOffered({ flag: false, unlocked: false, mode: 'book', eligibleCount: 3 })).toBe(false)
    expect(couplesOffered({ flag: false, unlocked: true, mode: 'book', eligibleCount: 3 })).toBe(true)
    expect(couplesOffered({ flag: true, unlocked: false, mode: 'couples', eligibleCount: 3 })).toBe(true)
  })

  it('needs at least one eligible treatment', () => {
    expect(couplesOffered({ flag: true, unlocked: false, mode: 'book', eligibleCount: 0 })).toBe(false)
  })

  it('never on a promotion or when changing an appointment', () => {
    expect(couplesOffered({ flag: true, unlocked: true, mode: 'promotion', eligibleCount: 3 })).toBe(false)
    expect(couplesOffered({ flag: true, unlocked: true, mode: 'reschedule', eligibleCount: 3 })).toBe(false)
  })

  it('couples mode keeps the switch with nothing eligible', () => {
    // Loading, or the ticked-ids read failed: "Para mí" stays reachable.
    expect(couplesOffered({ flag: true, unlocked: false, mode: 'couples', eligibleCount: 0 })).toBe(true)
    expect(couplesOffered({ flag: false, unlocked: true, mode: 'couples', eligibleCount: 0 })).toBe(true)
    // Still never without the flag or the couples address.
    expect(couplesOffered({ flag: false, unlocked: false, mode: 'couples', eligibleCount: 0 })).toBe(false)
  })
})

describe('couplesDays', () => {
  const days: AvailabilityDay[] = [
    {
      date: '2030-01-10',
      slots: [
        { time: '10:00', availableStaffIds: [1, 2] },
        { time: '11:00', availableStaffIds: [1] },
        { time: '12:00', availableStaffIds: [2, 3] },
      ],
    },
    { date: '2030-01-11', slots: [{ time: '10:00', availableStaffIds: [3] }] },
  ]
  const times = (out: AvailabilityDay[]) => out.flatMap((d) => d.slots.map((s) => s.time))

  it('keeps only the times with a pair, slots keep their free therapists, days left empty go', () => {
    // The same treatment for both (ableA === ableB): 12:00 has only 2 able, who cannot take both seats.
    expect(couplesDays(days, [1, 2], [1, 2])).toEqual([
      { date: '2030-01-10', slots: [{ time: '10:00', availableStaffIds: [1, 2] }] },
    ])
  })

  it('1 and 3 are never free together', () => {
    expect(times(couplesDays(days, [1], [3]))).toEqual([])
  })

  it('a distinct pair', () => {
    expect(times(couplesDays(days, [2], [3]))).toEqual(['12:00'])
  })

  it('nobody able: nothing', () => {
    expect(couplesDays(days, [5], [5])).toEqual([])
  })
})

describe('couplesAble', () => {
  const staff = (...ids: number[]): PanelStaff[] => ids.map((id) => ({ id, name: `T${id}`, imageUrl: null }))
  const ok = (...ids: number[]) => ({ status: 'ok' as const, value: staff(...ids) })
  const error = { status: 'error' as const }

  it('both lists in: who can do each treatment', () => {
    expect(couplesAble(ok(1, 2), ok(2, 3))).toEqual({ status: 'ready', ableA: [1, 2], ableB: [2, 3] })
    expect(couplesAble(ok(), ok(4))).toEqual({ status: 'ready', ableA: [], ableB: [4] })
  })

  it('loading while either list is out', () => {
    expect(couplesAble(undefined, ok(1))).toEqual({ status: 'loading' })
    expect(couplesAble(ok(1), undefined)).toEqual({ status: 'loading' })
    expect(couplesAble(undefined, undefined)).toEqual({ status: 'loading' })
  })

  it('failed when either list failed, even while the other loads', () => {
    expect(couplesAble(error, ok(1))).toEqual({ status: 'failed' })
    expect(couplesAble(ok(1), error)).toEqual({ status: 'failed' })
    expect(couplesAble(error, undefined)).toEqual({ status: 'failed' })
    expect(couplesAble(undefined, error)).toEqual({ status: 'failed' })
  })
})

describe('couplesTotals with add-ons', () => {
  const a = (id: number, min: number, priceCents: number): PanelTreatment => ({ ...t(id, min, priceCents), isAddon: true })
  const piedras15 = a(20, 15, 2000)
  const craneo15 = a(21, 15, 2000)

  it('without extras it is unchanged', () => {
    expect(couplesTotals(t(1, 60, 7900), t(1, 60, 7900))).toEqual({ minutes: 60, priceCents: 15800 })
  })

  it('adds the length once and all four prices', () => {
    expect(couplesTotals(t(1, 60, 7900), t(2, 60, 8500), { mine: piedras15, companion: craneo15 })).toEqual({
      minutes: 75,
      priceCents: 7900 + 8500 + 4000,
    })
  })

  it('same treatment and same add-on for both: twice each', () => {
    expect(couplesTotals(t(1, 60, 7900), t(1, 60, 7900), { mine: piedras15, companion: piedras15 })).toEqual({
      minutes: 75,
      priceCents: 2 * (7900 + 2000),
    })
  })
})

describe('couplesAddonsReady', () => {
  const a = (id: number, min: number): PanelTreatment => ({ ...t(id, min, 2000), isAddon: true })
  it('is true with no extra, and with both add-ons at exactly that length', () => {
    expect(couplesAddonsReady(0, null, null)).toBe(true)
    expect(couplesAddonsReady(15, a(20, 15), a(21, 15))).toBe(true)
  })
  it('is false when one is missing or the length differs', () => {
    expect(couplesAddonsReady(15, a(20, 15), null)).toBe(false)
    expect(couplesAddonsReady(15, a(20, 15), a(22, 10))).toBe(false)
  })
})
