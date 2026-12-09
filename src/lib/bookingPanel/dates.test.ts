import { describe, it, expect } from 'vitest'
import {
  MAX_WEEKS,
  addDays,
  dayChip,
  longDate,
  panamaToday,
  shortDate,
  timeLabel,
  weekContaining,
  weekDates,
} from './dates'

describe('panamaToday', () => {
  it('is the Panama date (UTC-5), not the UTC one', () => {
    // 03:00 UTC on the 10th is still 22:00 on the 9th in Panama.
    expect(panamaToday(new Date('2026-12-10T03:00:00Z'))).toBe('2026-12-09')
    expect(panamaToday(new Date('2026-12-10T05:00:00Z'))).toBe('2026-12-10')
  })
})

describe('addDays', () => {
  it('crosses months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })
})

describe('weekDates', () => {
  it('gives seven days from today, then the next seven', () => {
    expect(weekDates('2026-12-09', 0)).toEqual([
      '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15',
    ])
    expect(weekDates('2026-12-09', 1)[0]).toBe('2026-12-16')
    expect(weekDates('2026-12-09', 1)[6]).toBe('2026-12-22')
  })
})

describe('weekContaining', () => {
  it('finds the seven-day page of a date', () => {
    expect(weekContaining('2026-12-09', '2026-12-15')).toBe(0)
    expect(weekContaining('2026-12-09', '2026-12-16')).toBe(1)
  })
  it('starts at the first page with no date or a past one, and stops at the last page', () => {
    expect(weekContaining('2026-12-09', null)).toBe(0)
    expect(weekContaining('2026-12-09', '2026-12-01')).toBe(0)
    expect(weekContaining('2026-12-09', '2027-12-01')).toBe(MAX_WEEKS - 1)
  })
})

describe('labels', () => {
  it('names the day in the strip', () => {
    expect(dayChip('2026-12-10', 'es')).toEqual({ weekday: 'JUE', day: 10 })
    expect(dayChip('2026-12-16', 'es')).toEqual({ weekday: 'MIÉ', day: 16 })
    expect(dayChip('2026-12-12', 'en')).toEqual({ weekday: 'SAT', day: 12 })
  })
  it('writes the long date for screen readers', () => {
    expect(longDate('2026-12-10', 'es')).toBe('jueves 10 de diciembre')
    expect(longDate('2026-12-10', 'en')).toBe('Thursday, December 10')
  })
  it('writes the short date of the footer', () => {
    expect(shortDate('2026-12-10', 'es')).toBe('Jue 10 dic')
    expect(shortDate('2026-12-10', 'en')).toBe('Thu, Dec 10')
  })
  it('writes times on a 12-hour clock', () => {
    expect(timeLabel('15:00', 'es')).toBe('3:00 pm')
    expect(timeLabel('09:30', 'es')).toBe('9:30 am')
    expect(timeLabel('12:00', 'es')).toBe('12:00 pm')
    expect(timeLabel('00:15', 'en')).toBe('12:15 AM')
    expect(timeLabel('17:45', 'en')).toBe('5:45 PM')
  })
})
