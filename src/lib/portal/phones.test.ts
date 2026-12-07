import { describe, it, expect } from 'vitest'
import { isSendableWhatsAppNumber, samePhone, whatsAppNumber } from './phones'

describe('whatsAppNumber', () => {
  it.each([
    ['+507 6612-4546', '50766124546'],
    ['50766124546', '50766124546'],
    // Eight digits are a Panamanian number: the sender puts 507 in front.
    ['6612-4546', '50766124546'],
    [66124546, '50766124546'],
    ['+1 (212) 555-1234', '12125551234'],
    ['', ''],
    [null, ''],
    [undefined, ''],
    [{ phone: '66124546' }, ''],
  ])('writes %s as %s', (written, delivered) => {
    expect(whatsAppNumber(written)).toBe(delivered)
  })
})

// samePhone(the number a code was delivered to, what a client's record says)
describe('samePhone', () => {
  it.each([
    ['50766124546', '50766124546'],
    ['50766124546', '+507 6612-4546'],
    ['50766124546', '00507 6612 4546'],
    // Mindbody often has the number as the front desk typed it, with no country code.
    ['50766124546', '6612-4546'],
    // A seven-digit Panamanian landline.
    ['5072641234', '264-1234'],
    ['5072641234', '507 264-1234'],
    // A foreign client's number without its country code.
    ['12125551234', '(212) 555-1234'],
    ['12125551234', '1 (212) 555-1234'],
    ['34612345678', '612 345 678'],
  ])('takes a code delivered to %s as proof of the phone written %s', (delivered, onRecord) => {
    expect(samePhone(delivered, onRecord)).toBe(true)
  })

  it.each([
    ['50766124546', '50766124547'],
    // Two full numbers of different countries that end alike are two phones.
    ['12066124546', '50766124546'],
    ['50666124546', '50766124546'],
    ['50766124546', '50666124546'],
    // Digits in front of a number that already has its country code: about
    // 1,100 numbers used to pass for each phone on record, each with its own
    // five codes an hour and five tries a code.
    ['950766124546', '50766124546'],
    ['150766124546', '50766124546'],
    ['50750766124546', '50766124546'],
    ['99950766124546', '50766124546'],
    // Eight digits without a country code are Panamanian, not Costa Rican.
    ['50666124546', '6612-4546'],
    // An eight-digit mobile that ends like a seven-digit landline.
    ['50762634567', '263-4567'],
    // A number of the USA that a longer Mexican one ends with.
    ['15512345678', '5215512345678'],
    // A Panamanian landline written with 507 is not a number of the USA's area 507.
    ['15072641234', '507 264-1234'],
    ['12125551234', '555-1234'],
    ['50766124546', '4546'],
    ['50766124546', ''],
    ['50766124546', null],
    ['50766124546', undefined],
    ['', ''],
    ['', '66124546'],
  ])('does not take a code delivered to %s as proof of the phone written %s', (delivered, onRecord) => {
    expect(samePhone(delivered, onRecord)).toBe(false)
  })
})

// One rule for "a message can be sent to this number", shared by the sender
// (lib/booking/wati.ts) and by the gift card checkout, so a number the sender
// would refuse is refused before the buyer pays.
describe('isSendableWhatsAppNumber', () => {
  it('takes a complete number, with or without the code of Panama', () => {
    for (const n of ['50766124546', '+507 6612-4546', '6612-4546', '13055551234', '+506 8888 1234']) {
      expect(isSendableWhatsAppNumber(n)).toBe(true)
    }
  })
  it('refuses no number, a short one, the 6000-0000 the desks use and a number of one repeated digit', () => {
    for (const n of ['', null, undefined, '1234', '507 6123-456', '3983737', '5073983737', '60000000', '50760000000', '50711111111']) {
      expect(isSendableWhatsAppNumber(n)).toBe(false)
    }
  })
})
