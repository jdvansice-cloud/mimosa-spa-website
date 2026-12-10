import { describe, it, expect } from 'vitest'
import { dayPartOf, groupTimes, dayHasTimes } from './timeGroups'
import type { AvailabilityDay } from './types'

describe('dayPartOf', () => {
  it('splits at 12:00 and 17:00', () => {
    expect(dayPartOf('11:45')).toBe('manana')
    expect(dayPartOf('12:00')).toBe('tarde')
    expect(dayPartOf('16:59')).toBe('tarde')
    expect(dayPartOf('17:00')).toBe('noche')
  })
})

const day: AvailabilityDay = {
  date: '2026-12-10',
  slots: [
    { time: '09:00', availableStaffIds: [3, 7] },
    { time: '11:30', availableStaffIds: [3] },
    { time: '13:00', availableStaffIds: [7] },
    { time: '17:00', availableStaffIds: [3, 7] },
  ],
}

describe('groupTimes', () => {
  it('keeps all slots, in order, when no therapist is chosen', () => {
    expect(groupTimes(day, null)).toEqual({
      manana: ['09:00', '11:30'],
      tarde: ['13:00'],
      noche: ['17:00'],
    })
  })
  it('keeps only slots that list the therapist', () => {
    expect(groupTimes(day, 7)).toEqual({ manana: ['09:00'], tarde: ['13:00'], noche: ['17:00'] })
  })
})

describe('dayHasTimes', () => {
  it('is false when no slot lists the therapist', () => {
    expect(dayHasTimes(day, 7)).toBe(true)
    expect(dayHasTimes(day, 99)).toBe(false)
    expect(dayHasTimes({ date: 'x', slots: [] }, null)).toBe(false)
  })
})
