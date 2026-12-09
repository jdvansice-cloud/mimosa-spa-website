import { describe, it, expect } from 'vitest'
import {
  initials,
  staffQueryIds,
  staffStepMeta,
  therapistsWithTimes,
  toPanelStaffList,
  withSelected,
} from './therapistStep'
import type { AvailabilityDay, PanelStaff, PanelTreatment } from './types'

const ana: PanelStaff = { id: 7, name: 'Ana', imageUrl: 'https://x/ana.jpg' }
const luis: PanelStaff = { id: 3, name: 'Luis', imageUrl: null }
const maria: PanelStaff = { id: 9, name: 'María López', imageUrl: null }

const days: AvailabilityDay[] = [
  { date: '2026-12-10', slots: [{ time: '09:00', availableStaffIds: [7, 12] }] },
  { date: '2026-12-11', slots: [{ time: '15:00', availableStaffIds: [3] }, { time: '16:00', availableStaffIds: [] }] },
]

describe('toPanelStaffList', () => {
  it('keeps well-formed staff and drops the rest', () => {
    expect(
      toPanelStaffList({
        staff: [ana, { id: 'x', name: 'Bad' }, { id: 3, name: 'Luis' }, { id: 4, name: '' }],
      }),
    ).toEqual([ana, luis])
    expect(toPanelStaffList({ error: 'Datos no válidos' })).toEqual([])
  })
})

describe('staffQueryIds', () => {
  it('sends every treatment and add-on once, in order', () => {
    const t = (id: number, isAddon = false): PanelTreatment => ({ id, name: '', durationMinutes: 0, priceCents: 0, isAddon })
    expect(staffQueryIds([t(80), t(49)], [t(174, true), t(49, true)])).toEqual([49, 80, 174])
  })
})

describe('therapistsWithTimes', () => {
  it('keeps the qualified staff who have a time in the loaded days, in their order', () => {
    expect(therapistsWithTimes([maria, ana, luis], days)).toEqual([ana, luis])
  })
  it('is empty before any day is loaded', () => {
    expect(therapistsWithTimes([ana], [])).toEqual([])
  })
})

describe('withSelected', () => {
  it('keeps a chosen therapist who has no time in the window, first, with their photo when known', () => {
    expect(withSelected([luis], [ana, luis], { id: 7, name: 'Ana', imageUrl: null })).toEqual([ana, luis])
    expect(withSelected([luis], [luis], maria)).toEqual([maria, luis])
  })
  it('changes nothing when the choice is already listed or there is none', () => {
    const list = [ana, luis]
    expect(withSelected(list, list, luis)).toBe(list)
    expect(withSelected(list, list, null)).toBe(list)
  })
})

describe('staffStepMeta', () => {
  it('records whether last time’s therapist was offered and kept', () => {
    expect(staffStepMeta('mine', 7, 7)).toEqual({ choice: 'mine', lastTherapistOffered: true, lastTherapistKept: true })
    expect(staffStepMeta('mine', 3, 7)).toEqual({ choice: 'mine', lastTherapistOffered: true, lastTherapistKept: false })
    expect(staffStepMeta('best', null, 7)).toEqual({ choice: 'best', lastTherapistOffered: true, lastTherapistKept: false })
    expect(staffStepMeta('mine', 3, null)).toEqual({ choice: 'mine', lastTherapistOffered: false, lastTherapistKept: false })
  })
})

describe('initials', () => {
  it('writes the avatar letters', () => {
    expect(initials('Ana')).toBe('AN')
    expect(initials('María López')).toBe('ML')
    expect(initials('  ')).toBe('?')
  })
})
