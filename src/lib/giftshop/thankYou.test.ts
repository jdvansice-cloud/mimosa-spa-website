import { describe, it, expect } from 'vitest'
import { thankYouSentence, isSelfDelivery, isPickup, pickupLine, discountLine, isPaidStatus, giftForwardUrl, cardValueLine, type ThankYouOrder } from './thankYou'

describe('cardValueLine', () => {
  it('states the value put on the card, the same on the receipt and the thank-you page, with no ITBMS', () => {
    expect(cardValueLine(23005, 'es')).toBe('Valor de la gift card: $230.05')
    expect(cardValueLine(23005, 'en')).toBe('Gift card value: $230.05')
    expect(cardValueLine(21400, 'es')).toBe('Valor de la gift card: $214.00')
  })
})

describe('discountLine', () => {
  const o = { faceValueCents: 10000, baseAmountCents: 8000, totalCents: 8000, itbmsCents: 0, locale: 'es' }
  it('a 100 card bought for 80 reads in dollars too', () => {
    expect(discountLine(o)).toBe('Pagaste $80 y recibes $100')
  })
  it('shows the amount actually charged when tax is part of it', () => {
    expect(discountLine({ ...o, totalCents: 8560, itbmsCents: 560, locale: 'en' })).toBe('You paid $85.60 and get $100')
  })
  it('Privilege: pay 500, get 625', () => {
    expect(discountLine({ faceValueCents: 62500, baseAmountCents: 50000, totalCents: 50000, itbmsCents: 0, locale: 'es' })).toBe('Pagaste $500 y recibes $625')
    expect(discountLine({ faceValueCents: 135000, baseAmountCents: 100000, totalCents: 100000, itbmsCents: 0, locale: 'es' })).toBe('Pagaste $1,000 y recibes $1,350')
  })
  it('null without a face value', () => {
    expect(discountLine({ ...o, faceValueCents: null })).toBeNull()
  })
  it('null when face equals base', () => {
    expect(discountLine({ ...o, faceValueCents: 8000 })).toBeNull()
  })
  it('pay 100, get 120 is stated in dollars, with no percentage', () => {
    const regalo = { faceValueCents: 12000, baseAmountCents: 10000, totalCents: 10000, itbmsCents: 0 }
    expect(discountLine({ ...regalo, locale: 'es' })).toBe('Pagaste $100 y recibes $120')
    expect(discountLine({ ...regalo, locale: 'en' })).toBe('You paid $100 and get $120')
    expect(discountLine({ faceValueCents: 9000, baseAmountCents: 7500, totalCents: 7500, itbmsCents: 0, locale: 'es' })).toBe('Pagaste $75 y recibes $90')
  })
  it('a full-price experience card is not a discount (its value is tax-inclusive)', () => {
    expect(discountLine({ faceValueCents: 10700, baseAmountCents: 10000, totalCents: 10700, itbmsCents: 700, locale: 'es' })).toBeNull()
  })
})

const base: ThankYouOrder = {
  recipient_name: 'María',
  recipient_email: null,
  recipient_phone: null,
  delivery_email: false,
  delivery_whatsapp: false,
  scheduled_send_at: null,
}

describe('thankYouSentence', () => {
  it('email, immediate', () => {
    const o = { ...base, delivery_email: true, recipient_email: 'maria@example.com' }
    expect(thankYouSentence(o, 'es')).toBe('María recibirá su gift card por correo (maria@example.com) en los próximos minutos.')
    expect(thankYouSentence(o, 'en')).toBe('María will receive the gift card by email (maria@example.com) in the next few minutes.')
  })

  it('email, scheduled', () => {
    const o = { ...base, delivery_email: true, recipient_email: 'maria@example.com', scheduled_send_at: '2026-09-20T14:00:00.000Z' }
    expect(thankYouSentence(o, 'es')).toBe('María recibirá su gift card por correo (maria@example.com) el 20 de septiembre.')
    expect(thankYouSentence(o, 'en')).toBe('María will receive the gift card by email (maria@example.com) on September 20.')
  })

  it('whatsapp', () => {
    const o = { ...base, delivery_whatsapp: true, recipient_phone: '50761234567' }
    expect(thankYouSentence(o, 'es')).toBe('María recibirá su gift card por WhatsApp (+50761234567) en los próximos minutos.')
  })

  it('self', () => {
    expect(thankYouSentence(base, 'es')).toBe('Aquí tienes la gift card para María. Envíasela cuando quieras.')
    expect(thankYouSentence(base, 'en')).toBe("Here is María's gift card. Share it whenever you like.")
    expect(isSelfDelivery(base)).toBe(true)
    expect(isSelfDelivery({ ...base, delivery_email: true })).toBe(false)
  })

  // A pick-up card has no channel either, but it is not one the buyer hands over.
  it('pick-up at a spa', () => {
    const o = { ...base, pickup_config_id: 'cfg-cde' }
    expect(thankYouSentence(o, 'es', 'Costa del Este')).toBe('Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.')
    expect(thankYouSentence(o, 'en', 'Costa del Este')).toBe('To pick up at Costa del Este: we will let you know by email when it is ready.')
    expect(isSelfDelivery(o)).toBe(false)
    expect(isPickup(o)).toBe(true)
    expect(isPickup(base)).toBe(false)
  })

  it('pick-up at a spa whose name could not be read', () => {
    expect(thankYouSentence({ ...base, pickup_config_id: 'cfg-cde' }, 'es')).toBe('Para recoger en el spa: te avisaremos por correo cuando esté lista.')
    expect(pickupLine(null, 'en')).toBe('To pick up at the spa: we will let you know by email when it is ready.')
  })
})

describe('isPaidStatus', () => {
  it('true only for paid statuses', () => {
    for (const s of ['captured', 'posted', 'invoiced', 'fulfilled', 'booked']) expect(isPaidStatus(s)).toBe(true)
    for (const s of ['authorized', 'totals_verified', 'cancelled', 'expired', '', null, undefined]) expect(isPaidStatus(s)).toBe(false)
  })
})

describe('giftForwardUrl', () => {
  it('encodes the localized text with the link', () => {
    const u = giftForwardUrl('https://x.test/gift/abc', 'es')
    expect(u.startsWith('https://wa.me/?text=')).toBe(true)
    expect(decodeURIComponent(u.split('text=')[1])).toBe('Un regalo de Mimosa Spa para ti 🎁 https://x.test/gift/abc')
    expect(decodeURIComponent(giftForwardUrl('u', 'en').split('text=')[1])).toBe('A Mimosa Spa gift for you 🎁 u')
  })
})
