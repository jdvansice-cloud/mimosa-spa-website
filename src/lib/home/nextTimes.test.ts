process.env.TZ = 'UTC'
import { describe, it, expect, vi } from 'vitest'
import type { AvailabilityDay } from '@/lib/bookingPanel/types'
import {
  computeNextTimes,
  firstFreeSlot,
  lookaheadDates,
  timeChipLabel,
  type NextTimesDeps,
} from './nextTimes'

const NOW = new Date('2026-12-10T19:00:00Z') // 14:00 Panama

describe('timeChipLabel', () => {
  it('labels today, tomorrow and later days in es', () => {
    expect(timeChipLabel({ date: '2026-12-10', time: '15:00' }, NOW, 'es')).toBe('Hoy 3:00 pm')
    expect(timeChipLabel({ date: '2026-12-11', time: '10:00' }, NOW, 'es')).toBe('Mañana 10:00 am')
    expect(timeChipLabel({ date: '2026-12-12', time: '09:00' }, NOW, 'es')).toBe('Sáb 12 · 9:00 am')
  })
  it('labels in en', () => {
    expect(timeChipLabel({ date: '2026-12-10', time: '15:00' }, NOW, 'en')).toBe('Today 3:00 pm')
    expect(timeChipLabel({ date: '2026-12-11', time: '10:00' }, NOW, 'en')).toBe('Tomorrow 10:00 am')
    expect(timeChipLabel({ date: '2026-12-12', time: '09:00' }, NOW, 'en')).toBe('Sat 12 · 9:00 am')
  })
  it('compares days on the Panama calendar, not UTC', () => {
    const late = new Date('2026-12-11T04:30:00Z') // 23:30 Panama on 10 Dec
    expect(timeChipLabel({ date: '2026-12-11', time: '09:00' }, late, 'es')).toBe('Mañana 9:00 am')
  })
  it('writes noon and midnight hours', () => {
    expect(timeChipLabel({ date: '2026-12-10', time: '12:30' }, NOW, 'en')).toBe('Today 12:30 pm')
    expect(timeChipLabel({ date: '2026-12-10', time: '00:00' }, NOW, 'en')).toBe('Today 12:00 am')
  })
})

describe('lookaheadDates', () => {
  it('is Panama today and today + 6', () => {
    expect(lookaheadDates(NOW)).toEqual({ start: '2026-12-10', end: '2026-12-16' })
    expect(lookaheadDates(new Date('2026-12-11T04:30:00Z'))).toEqual({ start: '2026-12-10', end: '2026-12-16' })
  })
})

describe('firstFreeSlot', () => {
  const days: AvailabilityDay[] = [
    { date: '2026-12-10', slots: [{ time: '09:00', availableStaffIds: [3] }, { time: '13:00', availableStaffIds: [3, 7] }] },
    { date: '2026-12-11', slots: [{ time: '10:00', availableStaffIds: [7] }] },
  ]
  it('skips slots whose only staff is unqualified', () => {
    expect(firstFreeSlot(days, [7])).toEqual({ date: '2026-12-10', time: '13:00' })
  })
  it('null qualified keeps every slot', () => {
    expect(firstFreeSlot(days, null)).toEqual({ date: '2026-12-10', time: '09:00' })
  })
  it('until is inclusive and excludes later days', () => {
    expect(firstFreeSlot([days[1]], null, '2026-12-10')).toBeNull()
    expect(firstFreeSlot([days[1]], null, '2026-12-11')).toEqual({ date: '2026-12-11', time: '10:00' })
  })
  it('null when nothing is free', () => {
    expect(firstFreeSlot([], null)).toBeNull()
  })
})

// One staff (id 1) free 09:00-18:00 Panama on 11 Dec (UTC 14:00-23:00).
function item(staffId: number) {
  return {
    Id: staffId,
    FirstName: 'S',
    LastName: String(staffId),
    Availabilities: [
      { Id: 1, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T18:00:00' },
    ],
    Appointments: [],
    Unavailabilities: [],
  }
}

function makeDeps(over: Partial<NextTimesDeps> = {}): NextTimesDeps & { sched: ReturnType<typeof vi.fn> } {
  const sched = vi.fn(async () => [item(1)] as never)
  return {
    getStaff: async () => [{ Id: 1 }, { Id: 2, AppointmentTrn: false }, { Id: 0 }],
    getScheduleItems: sched,
    getOffered: async () => [
      { id: 5, minutes: 60 },
      { id: 6, minutes: 30 },
      { id: 8, minutes: 45 },
    ],
    getQualifiedIds: async () => [1],
    now: () => NOW,
    sched,
    ...over,
  }
}

const input = {
  locationId: 7,
  treatments: [{ id: 5, minutes: 60 }],
  promotions: [{ id: 'p1', serviceIds: [5, 6], fallbackMinutes: 120, validUntil: '2026-12-31' }],
}

describe('computeNextTimes', () => {
  it('reads staff and schedule once for all cards, filtering staff like the route', async () => {
    const deps = makeDeps()
    const a = await computeNextTimes(deps, { ...input, treatments: [...input.treatments, { id: 8, minutes: 0 }] })
    expect(deps.sched).toHaveBeenCalledTimes(1)
    expect(deps.sched).toHaveBeenCalledWith({ locationIds: [7], staffIds: [1], startDate: '2026-12-10', endDate: '2026-12-16' })
    expect(a.at).toBe(NOW.toISOString())
    expect(a.offered).toEqual([5, 6, 8])
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.treatments['8']).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('looks a promotion up with the sum of its offered lengths', async () => {
    // 90 min fits only if the window is long enough: shrink it to 100 minutes.
    const short = { ...item(1), Availabilities: [{ ...item(1).Availabilities[0], EndDateTime: '2026-12-11T10:40:00' }] }
    const deps = makeDeps({ getScheduleItems: async () => [short] as never })
    const a = await computeNextTimes(deps, { ...input, treatments: [] })
    // 90 min fits (09:00-10:30); fallback 120 would not.
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('uses fallbackMinutes when an id is missing, and null when that is null', async () => {
    const deps = makeDeps({ getOffered: async () => [{ id: 5, minutes: 60 }] })
    const a = await computeNextTimes(deps, { ...input, treatments: [] })
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '09:00' })
    const b = await computeNextTimes(deps, {
      ...input,
      treatments: [],
      promotions: [{ ...input.promotions[0], fallbackMinutes: null }],
    })
    expect(b.promotions.p1).toBeNull()
  })

  it('answers null for a treatment whose minutes stay unknown', async () => {
    const deps = makeDeps({ getOffered: async () => [] })
    const a = await computeNextTimes(deps, { ...input, treatments: [{ id: 5, minutes: 0 }] })
    expect(a.treatments['5']).toBeNull()
  })

  it('a getQualifiedIds failure leaves that card on all staff', async () => {
    const deps = makeDeps({
      getQualifiedIds: async (_l, ids) => {
        if (ids.length === 1) throw new Error('boom')
        return []
      },
    })
    const a = await computeNextTimes(deps, input)
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.promotions.p1).toBeNull() // qualified list empty for the promotion
  })

  it('getOffered failure gives offered null', async () => {
    const deps = makeDeps({ getOffered: async () => { throw new Error('x') } })
    const a = await computeNextTimes(deps, input)
    expect(a.offered).toBeNull()
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('a promotion past its validUntil gets null', async () => {
    const deps = makeDeps()
    const a = await computeNextTimes(deps, {
      ...input,
      promotions: [{ ...input.promotions[0], validUntil: '2026-12-10' }],
    })
    expect(a.promotions.p1).toBeNull()
  })

  it('an empty staff list answers null everywhere without reading the schedule', async () => {
    const deps = makeDeps({ getStaff: async () => [] })
    const a = await computeNextTimes(deps, input)
    expect(a.treatments['5']).toBeNull()
    expect(a.promotions.p1).toBeNull()
    expect(deps.sched).not.toHaveBeenCalled()
  })

  it('propagates schedule and staff errors', async () => {
    await expect(computeNextTimes(makeDeps({ getScheduleItems: async () => { throw new Error('down') } }), input)).rejects.toThrow('down')
    await expect(computeNextTimes(makeDeps({ getStaff: async () => { throw new Error('down') } }), input)).rejects.toThrow('down')
  })
})
