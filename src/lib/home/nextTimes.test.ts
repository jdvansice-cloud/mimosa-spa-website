process.env.TZ = 'UTC'
import { describe, it, expect, vi } from 'vitest'
import type { AvailabilityDay } from '@/lib/bookingPanel/types'
import {
  computeNextTimes,
  firstFreeSlot,
  lookaheadDates,
  timeChipLabel,
  timePassed,
  type NextTimesDeps,
  type OnlineService,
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

describe('timePassed', () => {
  it('a slot the next Panama day is not past at 23:30 Panama (04:30 UTC)', () => {
    const late = new Date('2026-12-11T04:30:00Z') // 23:30 Panama on 10 Dec
    expect(timePassed({ date: '2026-12-11', time: '09:00' }, late)).toBe(false)
  })
  it('a slot earlier the same Panama day is past', () => {
    const late = new Date('2026-12-11T04:30:00Z')
    expect(timePassed({ date: '2026-12-10', time: '23:00' }, late)).toBe(true)
    expect(timePassed({ date: '2026-12-10', time: '14:00' }, late)).toBe(true)
  })
  it('a slot starting this minute is still offered, as the slot rule keeps it', () => {
    expect(timePassed({ date: '2026-12-10', time: '14:00' }, NOW)).toBe(false)
    expect(timePassed({ date: '2026-12-10', time: '14:00' }, new Date(NOW.getTime() + 1000))).toBe(true)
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

// Two free windows on 11 Dec: 09:00-10:00 and 11:00-12:30 Panama. The first
// free slot tells the length looked up: up to 60 min 09:00, 61-90 min 11:00, more none.
function twoWindows(staffId: number) {
  return {
    ...item(staffId),
    Availabilities: [
      { Id: 1, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T10:00:00' },
      { Id: 2, StartDateTime: '2026-12-11T11:00:00', EndDateTime: '2026-12-11T12:30:00' },
    ],
  }
}

const svc = (id: number, minutes: number, over: Partial<OnlineService> = {}): OnlineService => ({
  id,
  productId: id * 100,
  minutes,
  offered: true,
  ...over,
})

function makeDeps(
  over: Partial<NextTimesDeps> = {}
): NextTimesDeps & { sched: ReturnType<typeof vi.fn>; qualified: ReturnType<typeof vi.fn> } {
  const sched = vi.fn(async () => [item(1)] as never)
  const qualified = vi.fn(async (_l: number, _ids: number[]) => [1])
  return {
    getStaff: async () => [{ Id: 1 }, { Id: 2, AppointmentTrn: false }, { Id: 0 }],
    getScheduleItems: sched,
    getServices: async () => [svc(5, 60), svc(6, 30), svc(8, 45), svc(31, 30, { offered: false })],
    getQualifiedIds: qualified,
    now: () => NOW,
    sched,
    qualified,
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
    // The spa's treatment list only: an add-on (offered false) is not in it.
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
    const deps = makeDeps({ getServices: async () => [svc(5, 60)] })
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
    const deps = makeDeps({ getServices: async () => [] })
    const a = await computeNextTimes(deps, { ...input, treatments: [{ id: 5, minutes: 0 }] })
    expect(a.treatments['5']).toBeNull()
  })

  it('a failed qualified read for one id puts only the cards that need it on all staff', async () => {
    // Nobody can do 5 or 8; the read for 6 fails.
    const deps = makeDeps({
      getQualifiedIds: vi.fn(async (_l: number, ids: number[]) => {
        if (ids.includes(6)) throw new Error('boom')
        return []
      }),
    })
    const a = await computeNextTimes(deps, {
      ...input,
      treatments: [{ id: 5, minutes: 60 }, { id: 8, minutes: 45 }],
      promotions: [{ id: 'p1', serviceIds: [5, 6], fallbackMinutes: 120, validUntil: '2026-12-31' }],
    })
    expect(a.treatments['5']).toBeNull()
    expect(a.treatments['8']).toBeNull()
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('a services failure gives offered null', async () => {
    const deps = makeDeps({ getServices: async () => { throw new Error('x') } })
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

  it('an empty staff list answers null everywhere without reading the schedule or who is qualified', async () => {
    const deps = makeDeps({ getStaff: async () => [] })
    const a = await computeNextTimes(deps, input)
    expect(a.treatments['5']).toBeNull()
    expect(a.promotions.p1).toBeNull()
    expect(deps.sched).not.toHaveBeenCalled()
    expect(deps.qualified).not.toHaveBeenCalled()
  })

  it('no cards: an empty answer without any Mindbody read', async () => {
    const staff = vi.fn(async () => [{ Id: 1 }])
    const services = vi.fn(async () => [svc(5, 60)])
    const deps = makeDeps({ getStaff: staff, getServices: services })
    const a = await computeNextTimes(deps, { locationId: 7, treatments: [], promotions: [] })
    expect(a).toEqual({ locationId: 7, at: NOW.toISOString(), offered: null, treatments: {}, promotions: {} })
    expect(staff).not.toHaveBeenCalled()
    expect(services).not.toHaveBeenCalled()
    expect(deps.sched).not.toHaveBeenCalled()
    expect(deps.qualified).not.toHaveBeenCalled()
  })

  it('reads each treatment’s qualified list once, shared between cards', async () => {
    const deps = makeDeps()
    await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }, { id: 6, minutes: 30 }],
      promotions: [
        { id: 'p1', serviceIds: [5, 6], fallbackMinutes: 90, validUntil: '2026-12-31' },
        { id: 'p2', serviceIds: [6, 8], fallbackMinutes: 75, validUntil: '2026-12-31' },
      ],
    })
    expect(deps.qualified.mock.calls).toEqual([[7, [5]], [7, [6]], [7, [8]]])
  })

  it('intersects the per-treatment lists for a card', async () => {
    const lists: Record<number, number[]> = { 5: [1, 3], 6: [3] }
    const deps = makeDeps({ getQualifiedIds: async (_l, ids) => lists[ids[0]] })
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }],
      promotions: [{ id: 'p1', serviceIds: [5, 6], fallbackMinutes: 90, validUntil: '2026-12-31' }],
    })
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' }) // staff 1 can do 5
    expect(a.promotions.p1).toBeNull() // only staff 3 can do both, and 3 is not working
  })

  it('reads staff with services, then the schedule with every qualified list, at the same time', async () => {
    const log: string[] = []
    let active = 0
    let most = 0
    const timed = <T>(name: string, value: T) => async (): Promise<T> => {
      log.push(`start ${name}`)
      active += 1
      most = Math.max(most, active)
      await new Promise((r) => setTimeout(r, 5))
      active -= 1
      log.push(`end ${name}`)
      return value
    }
    const deps = makeDeps({
      getStaff: timed('staff', [{ Id: 1 }]),
      getServices: timed('services', [svc(5, 60), svc(6, 30), svc(8, 45)]),
      getScheduleItems: timed('schedule', [item(1)] as never),
      getQualifiedIds: (_l, ids) => timed(`q${ids[0]}`, [1])(),
    })
    await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }, { id: 8, minutes: 45 }],
      promotions: [{ id: 'p1', serviceIds: [5, 6], fallbackMinutes: 90, validUntil: '2026-12-31' }],
    })
    expect(log.slice(0, 2).sort()).toEqual(['start services', 'start staff'])
    const firstPhaseOver = log.lastIndexOf('end services') > log.lastIndexOf('end staff') ? 'end services' : 'end staff'
    const second = log.slice(log.indexOf(firstPhaseOver) + 1)
    expect(second.slice(0, 4).sort()).toEqual(['start q5', 'start q6', 'start q8', 'start schedule'])
    expect(most).toBe(4)
  })

  it('more than 8 different treatments: no qualified filter (R6), and their lists are not read', async () => {
    // Nobody qualified for anything: a filtered card would have no time.
    const deps = makeDeps({ getQualifiedIds: vi.fn(async () => []), getServices: async () => [svc(5, 60)] })
    const big = [11, 12, 13, 14, 15, 16, 17, 18, 19]
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }],
      promotions: [{ id: 'big', serviceIds: big, fallbackMinutes: 60, validUntil: '2026-12-31' }],
    })
    expect(a.promotions.big).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.treatments['5']).toBeNull()
    expect(deps.getQualifiedIds).toHaveBeenCalledTimes(1)
    expect(deps.getQualifiedIds).toHaveBeenCalledWith(7, [5])
  })

  it('does not ask who can do a treatment the spa does not offer (its card is hidden)', async () => {
    const deps = makeDeps()
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }, { id: 9, minutes: 60 }],
      promotions: [],
    })
    expect(deps.qualified.mock.calls).toEqual([[7, [5]]])
    expect(a.treatments['9']).toBeNull()
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('a list offering none of the cards is a bad answer: every card is looked up, as the strip keeps them all', async () => {
    const deps = makeDeps({ getServices: async () => [svc(99, 60)] })
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [{ id: 5, minutes: 60 }, { id: 8, minutes: 45 }],
      promotions: [],
    })
    expect(deps.qualified.mock.calls).toEqual([[7, [5]], [7, [8]]])
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '09:00' })
    expect(a.treatments['8']).toEqual({ date: '2026-12-11', time: '09:00' })
  })

  it('sums a promotion’s length like the panel: add-ons kept, ids by Id or ProductId, ids as numbers', async () => {
    const deps = makeDeps({
      getScheduleItems: async () => [twoWindows(1)] as never,
      getServices: async () => [svc(5, 60), svc(31, 30, { offered: false, productId: 3100 })],
    })
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [],
      // '5' as Supabase has handed ids back; 3100 is the add-on's product id. 60 + 30 = 90 min.
      promotions: [{ id: 'p1', serviceIds: ['5', 3100], fallbackMinutes: 120, validUntil: '2026-12-31' }],
    })
    expect(a.promotions.p1).toEqual({ date: '2026-12-11', time: '11:00' })
    expect(deps.qualified.mock.calls).toEqual([[7, [5]], [7, [3100]]])
  })

  it('a treatment with no length of its own takes the spa list’s, proven by the first slot', async () => {
    const deps = makeDeps({
      getScheduleItems: async () => [twoWindows(1)] as never,
      getServices: async () => [svc(5, 90)],
    })
    const a = await computeNextTimes(deps, { locationId: 7, treatments: [{ id: 5, minutes: 0 }], promotions: [] })
    expect(a.treatments['5']).toEqual({ date: '2026-12-11', time: '11:00' })
  })

  it('a promotion with an id that is not a number gets no time and no read', async () => {
    const deps = makeDeps()
    const a = await computeNextTimes(deps, {
      locationId: 7,
      treatments: [],
      promotions: [{ id: 'p1', serviceIds: ['abc', 5], fallbackMinutes: 60, validUntil: '2026-12-31' }],
    })
    expect(a.promotions.p1).toBeNull()
    expect(deps.qualified).not.toHaveBeenCalled()
  })

  it('propagates schedule and staff errors', async () => {
    await expect(computeNextTimes(makeDeps({ getScheduleItems: async () => { throw new Error('down') } }), input)).rejects.toThrow('down')
    await expect(computeNextTimes(makeDeps({ getStaff: async () => { throw new Error('down') } }), input)).rejects.toThrow('down')
  })
})
