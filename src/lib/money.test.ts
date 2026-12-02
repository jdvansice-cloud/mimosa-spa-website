import { describe, it, expect } from 'vitest'
import { usd, usdWhole } from './money'

describe('money labels', () => {
  it('totals always carry cents and group thousands', () => {
    expect(usd(5000)).toBe('$50.00')
    expect(usd(100000)).toBe('$1,000.00')
    expect(usd(135050)).toBe('$1,350.50')
  })
  it('card values drop the cents when whole', () => {
    expect(usdWhole(5000)).toBe('$50')
    expect(usdWhole(135000)).toBe('$1,350')
    expect(usdWhole(8453)).toBe('$84.53')
  })
})
