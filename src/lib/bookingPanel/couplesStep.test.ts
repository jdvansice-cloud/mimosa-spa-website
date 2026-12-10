import { describe, expect, it } from 'vitest'
import { couplesEligible, couplesLengths, couplesOffered, couplesTotals, panelStepNumber } from './couplesStep'
import type { ServiceRow } from './services'
import type { PanelTreatment } from './types'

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

describe('panelStepNumber', () => {
  it('couples mode shows three steps: 1, 2 and 4 become 1, 2 and 3', () => {
    expect(panelStepNumber('couples', 1)).toEqual({ n: 1, of: 3 })
    expect(panelStepNumber('couples', 2)).toEqual({ n: 2, of: 3 })
    expect(panelStepNumber('couples', 4)).toEqual({ n: 3, of: 3 })
  })

  it('every other mode shows the step of four', () => {
    expect(panelStepNumber('book', 3)).toEqual({ n: 3, of: 4 })
    expect(panelStepNumber('promotion', 1)).toEqual({ n: 1, of: 4 })
    expect(panelStepNumber('reschedule', 4)).toEqual({ n: 4, of: 4 })
  })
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
})
