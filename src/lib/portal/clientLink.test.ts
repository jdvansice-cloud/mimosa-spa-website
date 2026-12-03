import { describe, it, expect } from 'vitest'
import { samePhone } from './clientLink'

describe('samePhone', () => {
  it.each([
    ['50766124546', '50766124546'],
    ['50766124546', '+507 6612-4546'],
    // Mindbody often has the number as the front desk typed it, with no country code.
    ['50766124546', '6612-4546'],
    ['6612-4546', '50766124546'],
    ['12125551234', '(212) 555-1234'],
    ['50766124546', '00507 6612 4546'],
    // A seven-digit landline.
    ['5072641234', '264-1234'],
  ])('takes %s and %s for one phone', (a, b) => {
    expect(samePhone(a, b)).toBe(true)
  })

  it.each([
    ['50766124546', '50766124547'],
    // Two full numbers of different countries that end alike are two phones.
    ['50766124546', '12066124546'],
    ['50766124546', '50666124546'],
    // More than a country code in front.
    ['12125551234', '555-1234'],
    ['50766124546', '4546'],
    ['50766124546', ''],
    ['', ''],
    ['50766124546', null],
    [undefined, undefined],
  ])('does not take %s and %s for one phone', (a, b) => {
    expect(samePhone(a, b)).toBe(false)
  })
})
