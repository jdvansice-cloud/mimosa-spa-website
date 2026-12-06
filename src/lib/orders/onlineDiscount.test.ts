import { describe, it, expect } from 'vitest'
import { asDiscountPercent } from './onlineDiscount'

describe('asDiscountPercent', () => {
  it.each([0, 15, 12.5, 100])('keeps %s, a percent from 0 to 100', (value) => {
    expect(asDiscountPercent(value)).toBe(value)
  })

  it('reads a percent the database handed back as text', () => {
    expect(asDiscountPercent('15')).toBe(15)
  })

  it.each([100.01, 150, 1000, -1, -0.5])('refuses %s, which is outside 0 to 100', (value) => {
    expect(asDiscountPercent(value)).toBeNull()
  })

  it.each([
    ['not a number', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['words', 'gratis'],
    ['an empty text', ''],
    ['nothing', null],
    ['a missing value', undefined],
    ['a yes/no', true],
    ['a list', [15]],
  ])('refuses %s', (_what, value) => {
    expect(asDiscountPercent(value)).toBeNull()
  })
})
