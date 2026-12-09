import { describe, it, expect } from 'vitest'
import { availabilityQuery, fillDurations, toAvailabilityDays } from './availability'
import type { PanelTreatment } from './types'

const relax: PanelTreatment = { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 7900, isAddon: false }
const parafina: PanelTreatment = { id: 80, name: 'Parafina', durationMinutes: 20, priceCents: 1500, isAddon: true }

describe('toAvailabilityDays', () => {
  it('keeps the dates and slots the route sends', () => {
    const days = toAvailabilityDays({
      availableDates: [
        {
          date: '2026-12-10',
          displayDate: 'Jueves',
          slotsCount: 2,
          slots: [
            { time: '09:00', displayTime: '9:00 AM', available: true, availableStaffIds: [3, 7] },
            { time: '15:30', availableStaffIds: [7] },
          ],
        },
      ],
    })
    expect(days).toEqual([
      {
        date: '2026-12-10',
        slots: [
          { time: '09:00', availableStaffIds: [3, 7] },
          { time: '15:30', availableStaffIds: [7] },
        ],
      },
    ])
  })
  it('drops what is malformed and answers [] for anything else', () => {
    expect(toAvailabilityDays(null)).toEqual([])
    expect(toAvailabilityDays({ error: 'x' })).toEqual([])
    expect(
      toAvailabilityDays({
        availableDates: [
          { date: 'mañana', slots: [{ time: '09:00', availableStaffIds: [1] }] },
          { date: '2026-12-11', slots: [{ time: '9', availableStaffIds: [1] }, { time: '10:00', availableStaffIds: ['x', 4] }] },
        ],
      }),
    ).toEqual([{ date: '2026-12-11', slots: [{ time: '10:00', availableStaffIds: [4] }] }])
  })
})

describe('availabilityQuery', () => {
  it('asks for every treatment and add-on with the total minutes', () => {
    expect(availabilityQuery(1, [relax], [parafina])).toEqual({ locationId: 1, serviceIds: [49, 80], minutes: 80 })
  })
  it('asks nothing without a spa, a treatment or any minutes', () => {
    expect(availabilityQuery(null, [relax], [])).toBeNull()
    expect(availabilityQuery(1, [], [parafina])).toBeNull()
    expect(availabilityQuery(1, [{ ...relax, durationMinutes: 0 }], [])).toBeNull()
  })
})

describe('fillDurations (R2: bags saved before the panel have no minutes)', () => {
  const rows = [
    { ...relax, category: 'Masajes', description: '' },
    { ...parafina, category: '', description: '' },
  ]
  it('fills a 0 from the spa list by id', () => {
    const filled = fillDurations([{ ...relax, durationMinutes: 0 }], rows)
    expect(filled).toEqual([relax])
  })
  it('keeps known minutes, unknown ids and the same array when nothing changes', () => {
    const items = [relax, { ...parafina, id: 999, durationMinutes: 0 }]
    expect(fillDurations(items, rows)).toBe(items)
    expect(fillDurations([{ ...relax, durationMinutes: 0 }], [])).toEqual([{ ...relax, durationMinutes: 0 }])
  })
})
