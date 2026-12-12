import { describe, it, expect } from 'vitest'
import { OFFER_CODE_STORAGE_KEY, parseReservarParams, sanitizeOfferCode } from './reservarParams'

const q = (s: string) => parseReservarParams(new URLSearchParams(s))

describe('parseReservarParams', () => {
  it('nothing asked: the menu alone', () =>
    expect(q('')).toEqual({ open: null, promoCode: null, giftCode: null, offerCode: null }))

  it('?serviceId= opens on that treatment', () => expect(q('serviceId=49').open).toEqual({ kind: 'service', serviceId: 49 }))

  it('a serviceId that is not a number is ignored', () => {
    expect(q('serviceId=abc').open).toBeNull()
    expect(q('serviceId=0').open).toBeNull()
    expect(q('serviceId=-3').open).toBeNull()
    expect(q('serviceId=4.5').open).toBeNull()
  })

  it('?promotionId= opens promotion mode, ahead of a serviceId', () => {
    const id = '0b6a3c1e-7f2d-4a8e-9c11-2d5f7a9b3e40'
    expect(q(`promotionId=${id}`).open).toEqual({ kind: 'promotion', promotionId: id })
    expect(q(`serviceId=49&promotionId=${id}`).open).toEqual({ kind: 'promotion', promotionId: id })
  })

  it('a promotionId that could change the request path is ignored', () => {
    expect(q('promotionId=..%2F..%2Fadmin').open).toBeNull()
    expect(q('promotionId=a%3Fb').open).toBeNull()
    expect(q('promotionId=..%2Fx&serviceId=49').open).toEqual({ kind: 'service', serviceId: 49 })
  })

  it('?replace= opens reschedule mode, ahead of everything else', () => {
    expect(q('replace=123456').open).toEqual({ kind: 'reschedule', appointmentId: 123456 })
    expect(q('replace=123456&serviceId=49&promotionId=abc').open).toEqual({ kind: 'reschedule', appointmentId: 123456 })
  })

  it('a replace that is not an appointment number still means reschedule, with no appointment', () => {
    expect(q('replace=abc').open).toEqual({ kind: 'reschedule', appointmentId: null })
    expect(q('replace=0').open).toEqual({ kind: 'reschedule', appointmentId: null })
    expect(q('replace=99999999999999999999').open).toEqual({ kind: 'reschedule', appointmentId: null })
  })

  it('an empty replace is no replace', () => expect(q('replace=&serviceId=49').open).toEqual({ kind: 'service', serviceId: 49 }))

  it('?promo= is kept upper case, as today; a malformed one is dropped', () => {
    expect(q('promo=navidad25').promoCode).toBe('NAVIDAD25')
    expect(q('promo=ab').promoCode).toBeNull()
    expect(q('promo=a%20b%20c').promoCode).toBeNull()
    expect(q(`promo=${'x'.repeat(33)}`).promoCode).toBeNull()
  })

  it('?gc= is sanitized as today', () => {
    expect(q('gc=mo000023').giftCode).toBe('MO000023')
    expect(q('gc=%3Cscript%3E').giftCode).toBeNull()
  })

  it('codes ride along with any mode', () =>
    expect(q('serviceId=49&promo=VERANO&gc=PCE0001')).toEqual({
      open: { kind: 'service', serviceId: 49 },
      promoCode: 'VERANO',
      giftCode: 'PCE0001',
      offerCode: null,
    }))

  describe('?oferta= (an offer code from an email)', () => {
    it('is kept upper case', () => {
      expect(parseReservarParams(new URLSearchParams('oferta=m7k2qx')).offerCode).toBe('M7K2QX')
      expect(q('oferta=ARROCHA-25').offerCode).toBe('ARROCHA-25')
    })
    it('a malformed one is dropped', () => {
      expect(parseReservarParams(new URLSearchParams('oferta=<x>')).offerCode).toBeNull()
      expect(q('oferta=abc').offerCode).toBeNull()
      expect(q(`oferta=${'x'.repeat(33)}`).offerCode).toBeNull()
      expect(q('oferta=a_b_c_d').offerCode).toBeNull()
      expect(q('oferta=').offerCode).toBeNull()
    })
    it('rides along with any mode', () =>
      expect(q('serviceId=49&oferta=m7k2qx&gc=PCE0001')).toEqual({
        open: { kind: 'service', serviceId: 49 },
        promoCode: null,
        giftCode: 'PCE0001',
        offerCode: 'M7K2QX',
      }))
    it('is stored under its own key', () => expect(OFFER_CODE_STORAGE_KEY).toBe('mimosa-oferta'))
  })

  describe('sanitizeOfferCode', () => {
    it('trims and upper-cases a code of 4 to 32 letters, digits and dashes', () => {
      expect(sanitizeOfferCode(' m7k2qx ')).toBe('M7K2QX')
      expect(sanitizeOfferCode('abcd')).toBe('ABCD')
      expect(sanitizeOfferCode('x'.repeat(32))).toBe('X'.repeat(32))
    })
    it('anything else is null', () => {
      for (const bad of [null, undefined, 42, {}, 'abc', 'x'.repeat(33), 'a b c d', 'ab;cd', '<x>']) {
        expect(sanitizeOfferCode(bad)).toBeNull()
      }
    })
  })

  describe('couples', () => {
    it('?couples=1 opens couples mode, with the serviceId when it is a number', () => {
      expect(q('couples=1').open).toEqual({ kind: 'couples', serviceId: null })
      expect(q('couples=1&serviceId=101').open).toEqual({ kind: 'couples', serviceId: 101 })
      expect(q('couples=1&serviceId=abc').open).toEqual({ kind: 'couples', serviceId: null })
    })
    it('only couples=1 counts', () => {
      expect(q('couples=true&serviceId=101').open).toEqual({ kind: 'service', serviceId: 101 })
      expect(q('couples=0').open).toBeNull()
    })
    it('replace and promotionId come first', () => {
      expect(q('couples=1&promotionId=3f2b6c1e-0000-4000-8000-000000000001').open?.kind).toBe('promotion')
      expect(q('couples=1&replace=55').open?.kind).toBe('reschedule')
    })
  })
})
