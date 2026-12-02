import { describe, it, expect } from 'vitest'
import { expiryDate, validityMonthsOf } from './validity'

describe('card validity', () => {
  const now = new Date('2026-12-02T15:00:00.000Z')
  it('is one year when the item sets nothing', () => {
    expect(expiryDate(now, null).toISOString()).toBe('2027-12-02T15:00:00.000Z')
    expect(expiryDate(now, undefined).toISOString()).toBe('2027-12-02T15:00:00.000Z')
    expect(expiryDate(now, 0).toISOString()).toBe('2027-12-02T15:00:00.000Z')
  })
  it('follows the item when it sets months', () => {
    expect(expiryDate(now, 18).toISOString()).toBe('2028-06-02T15:00:00.000Z')
    expect(expiryDate(now, 6).toISOString()).toBe('2027-06-02T15:00:00.000Z')
    expect(expiryDate(now, 12).toISOString()).toBe('2027-12-02T15:00:00.000Z')
  })
  it('clamps to the end of a shorter month', () => {
    expect(expiryDate(new Date('2026-08-31T12:00:00.000Z'), 6).toISOString()).toBe('2027-02-28T12:00:00.000Z')
  })
  it('accepts only whole months in a sane range', () => {
    expect(validityMonthsOf(18)).toBe(18)
    expect(validityMonthsOf('12')).toBe(12)
    expect(validityMonthsOf('')).toBeNull()
    expect(validityMonthsOf(1.5)).toBeNull()
    expect(validityMonthsOf(-3)).toBeNull()
    expect(validityMonthsOf(61)).toBeNull()
    expect(validityMonthsOf(null)).toBeNull()
  })
})
