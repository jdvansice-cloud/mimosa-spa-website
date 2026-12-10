process.env.TZ = 'UTC' // Vercel runs in UTC; Mindbody local times are parsed as server-local
import { describe, expect, it } from 'vitest'
import {
  formatDate,
  formatTime,
  freeItemsFromSchedule,
  mergeTimeBlocks,
  slotDaysFromItems,
  subtractBlockedPeriods,
  type FreeItem,
  type ScheduleStaff,
} from './slots'

const at = (s: string) => new Date(`2026-12-10T${s}:00Z`)
const block = (a: string, b: string) => ({ start: at(a), end: at(b) })
const iso = (blocks: { start: Date; end: Date }[]) =>
  blocks.map(b => `${b.start.toISOString()} ${b.end.toISOString()}`)

describe('mergeTimeBlocks', () => {
  it('merges overlapping and touching blocks and keeps gaps', () => {
    const merged = mergeTimeBlocks([
      block('13:00', '14:00'),
      block('09:00', '10:00'),
      block('09:30', '10:30'),
      block('10:30', '11:00'),
    ])
    expect(iso(merged)).toEqual(iso([block('09:00', '11:00'), block('13:00', '14:00')]))
  })
  it('answers [] for no blocks', () => {
    expect(mergeTimeBlocks([])).toEqual([])
  })
})

describe('subtractBlockedPeriods', () => {
  it('splits a block around a blocked period', () => {
    const out = subtractBlockedPeriods(block('09:00', '17:00'), [block('10:00', '11:00')])
    expect(iso(out)).toEqual(iso([block('09:00', '10:00'), block('11:00', '17:00')]))
  })
  it('drops pieces under 15 minutes', () => {
    const out = subtractBlockedPeriods(block('09:00', '17:00'), [block('09:10', '16:50')])
    expect(out).toEqual([])
  })
  it('returns the block as it is when nothing is blocked', () => {
    const a = block('09:00', '10:00')
    expect(subtractBlockedPeriods(a, [])).toEqual([a])
  })
})

describe('formatTime and formatDate', () => {
  it('format as the booking page shows them', () => {
    expect(formatTime('13:30')).toBe('1:30 PM')
    expect(formatTime('00:00')).toBe('12:00 AM')
    expect(formatDate('2026-12-10')).toBe('Jueves, 10 de Diciembre')
  })
})

const schedule = (): ScheduleStaff[] =>
  [
    {
      Id: 11,
      FirstName: 'Ana',
      LastName: 'Uno',
      Appointments: [
        { Id: 1, StartDateTime: '2026-12-10T10:00:00', EndDateTime: '2026-12-10T11:00:00', Status: 'Booked' },
        { Id: 2, StartDateTime: '2026-12-10T14:00:00', EndDateTime: '2026-12-10T15:00:00', Status: 'Cancelled' },
      ],
      Availabilities: [
        { Id: 101, StartDateTime: '2026-12-10T09:00:00', EndDateTime: '2026-12-10T17:00:00' },
        { Id: 102, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T13:00:00' },
      ],
      Unavailabilities: [],
    },
    {
      Id: 12,
      FirstName: 'Bea',
      LastName: 'Dos',
      Appointments: [],
      Availabilities: [
        { Id: 201, StartDateTime: '2026-12-10T09:00:00', EndDateTime: '2026-12-10T17:00:00' },
        { Id: 202, StartDateTime: '2026-12-11T09:00:00', EndDateTime: '2026-12-11T13:00:00' },
      ],
      Unavailabilities: [{ Id: 1, StartDateTime: '2026-12-10T12:00:00', EndDateTime: '2026-12-10T14:00:00' }],
    },
  ] as unknown as ScheduleStaff[]

const opts = { locationId: 1, firstServiceId: 5, trackResources: false }

describe('freeItemsFromSchedule', () => {
  it('returns each staff member free blocks and skips cancelled appointments', () => {
    const { items, staffBlockedPeriods, staffDebug } = freeItemsFromSchedule(schedule(), opts)
    const ana = items.filter(i => i.Staff.Id === 11 && i.StartDateTime.startsWith('2026-12-10'))
    expect(ana.map(i => [i.StartDateTime, i.EndDateTime])).toEqual([
      ['2026-12-10T09:00:00.000Z', '2026-12-10T10:00:00.000Z'],
      ['2026-12-10T11:00:00.000Z', '2026-12-10T17:00:00.000Z'],
    ])
    expect(ana[0]).toMatchObject({
      Id: 101,
      Staff: { Id: 11, FirstName: 'Ana', LastName: 'Uno' },
      Location: { Id: 1, Name: 'Location' },
      SessionType: { Id: 5, Name: 'Service' },
    })
    expect(staffBlockedPeriods.get(11)).toHaveLength(1)
    expect(staffBlockedPeriods.get(12)).toHaveLength(1)
    expect(staffDebug.map(d => d.name)).toEqual(['Ana Uno', 'Bea Dos'])
    expect(staffDebug[0].appointments).toEqual(['[APPT] 2026-12-10T10:00:00 - 2026-12-10T11:00:00'])
  })

  it('records resource busy periods only when asked to', () => {
    const s = schedule()
    ;(s[0].Appointments[0] as { Resources?: { Id: number }[] }).Resources = [{ Id: 7 }]
    expect(freeItemsFromSchedule(s, opts).resourceBusyPeriods.size).toBe(0)
    const on = freeItemsFromSchedule(s, { ...opts, trackResources: true })
    expect(on.resourceBusyPeriods.get(7)).toHaveLength(1)
  })
})

describe('slotDaysFromItems', () => {
  const items: FreeItem[] = freeItemsFromSchedule(schedule(), opts).items

  it('drops the slots of today that have passed and keeps the next day whole', () => {
    // 15:20Z is 10:20 in Panama
    const days = slotDaysFromItems(items, { durationMinutes: 60, now: new Date('2026-12-10T15:20:00Z') })
    expect(days.map(d => d.date)).toEqual(['2026-12-10', '2026-12-11'])
    expect(days[0].slots[0].time).toBe('10:30')
    expect(days[0].slots.map(s => s.time)).not.toContain('10:00')
    expect(days[1].slots).toHaveLength(7)
    expect(days[1].slots[0].time).toBe('09:00')
  })

  it('hides every slot when the rooms are asked for and none is eligible', () => {
    const days = slotDaysFromItems(items, {
      durationMinutes: 60,
      now: new Date('2026-12-10T13:00:00Z'),
      rooms: { eligible: new Set(), busy: new Map() },
    })
    expect(days).toEqual([])
  })

  it('keeps a slot when an eligible room is free and hides it when it is busy', () => {
    const now = new Date('2026-12-10T13:00:00Z')
    const free = slotDaysFromItems(items, {
      durationMinutes: 60,
      now,
      rooms: { eligible: new Set([7]), busy: new Map() },
    })
    expect(free[0].slots[0].time).toBe('09:00')
    const busy = slotDaysFromItems(items, {
      durationMinutes: 60,
      now,
      rooms: { eligible: new Set([7]), busy: new Map([[7, [block('09:00', '10:00')]]]) },
    })
    expect(busy[0].slots.map(s => s.time)).not.toContain('09:00')
    expect(busy[0].slots.map(s => s.time)).not.toContain('09:30')
    expect(busy[0].slots[0].time).toBe('10:00')
  })
})
