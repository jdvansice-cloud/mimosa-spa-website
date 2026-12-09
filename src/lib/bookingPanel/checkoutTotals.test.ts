import { describe, it, expect } from 'vitest'
import { checkoutTotals, payButtonLabel } from './checkoutTotals'

// A $90 treatment (ITBMS $6.30) next to a $50 gift card.
const bag = { servicesNetCents: 9000, itbmsCents: 630, giftCardsCents: 5000 }
const none = { promoDiscountCents: null, onlineDiscountPercent: 0, giftCardBalanceCents: 0 }

describe('checkoutTotals', () => {
  it("online: today's totals", () =>
    expect(checkoutTotals({ choice: 'online', ...bag, ...none })).toEqual({
      discountCents: 0,
      discountKind: null,
      gcTenderCents: 0,
      atSpaCents: 0,
      dueCents: 14630,
    }))

  it('online: the online discount comes off the treatments with ITBMS', () =>
    expect(checkoutTotals({ choice: 'online', ...bag, ...none, onlineDiscountPercent: 10 })).toEqual({
      discountCents: 963,
      discountKind: 'online',
      gcTenderCents: 0,
      atSpaCents: 0,
      dueCents: 13667,
    }))

  it('online: a code wins over the online discount', () =>
    expect(checkoutTotals({ choice: 'online', ...bag, ...none, onlineDiscountPercent: 10, promoDiscountCents: 2000 })).toMatchObject({
      discountCents: 2000,
      discountKind: 'promo',
      dueCents: 12630,
    }))

  it('online: a gift card balance pays the treatments only, never the new gift card', () =>
    expect(checkoutTotals({ choice: 'online', ...bag, ...none, giftCardBalanceCents: 50000 })).toMatchObject({
      gcTenderCents: 9630,
      dueCents: 5000,
    }))

  it('at the spa: only the gift cards are charged, no discount, no code, no gift card tender', () =>
    expect(
      checkoutTotals({ choice: 'spa', ...bag, promoDiscountCents: 2000, onlineDiscountPercent: 10, giftCardBalanceCents: 50000 }),
    ).toEqual({
      discountCents: 0,
      discountKind: null,
      gcTenderCents: 0,
      atSpaCents: 9630,
      dueCents: 5000,
    }))

  it('at the spa with only the appointment: nothing is charged', () =>
    expect(checkoutTotals({ choice: 'spa', ...bag, giftCardsCents: 0, ...none, onlineDiscountPercent: 10 })).toMatchObject({
      atSpaCents: 9630,
      dueCents: 0,
    }))

  it("no choice (no appointment, or the panel off): today's checkout, discount included", () =>
    expect(checkoutTotals({ choice: null, ...bag, ...none, onlineDiscountPercent: 10 })).toEqual(
      checkoutTotals({ choice: 'online', ...bag, ...none, onlineDiscountPercent: 10 }),
    ))

  it('gift cards alone take no online discount', () =>
    expect(checkoutTotals({ choice: null, servicesNetCents: 0, itbmsCents: 0, giftCardsCents: 5000, ...none, onlineDiscountPercent: 10 })).toMatchObject({
      discountCents: 0,
      discountKind: null,
      dueCents: 5000,
    }))

  it('gift cards alone after booking at the spa: a code and a gift card balance left in the page take nothing off', () =>
    expect(
      checkoutTotals({
        choice: null,
        servicesNetCents: 0,
        itbmsCents: 0,
        giftCardsCents: 5000,
        promoDiscountCents: 2000,
        onlineDiscountPercent: 10,
        giftCardBalanceCents: 50000,
      }),
    ).toEqual({ discountCents: 0, discountKind: null, gcTenderCents: 0, atSpaCents: 0, dueCents: 5000 }))

  it('never below zero', () =>
    expect(checkoutTotals({ choice: 'online', ...bag, giftCardsCents: 0, ...none, promoDiscountCents: 20000 })).toMatchObject({
      dueCents: 0,
    }))
})

describe('payButtonLabel', () => {
  it('"Pagar $X" when something is charged', () => {
    expect(payButtonLabel({ dueCents: 16556, choice: 'online', needsNewTime: false }, false)).toBe('Pagar $165.56')
    expect(payButtonLabel({ dueCents: 5000, choice: 'spa', needsNewTime: false }, false)).toBe('Pagar $50.00')
    expect(payButtonLabel({ dueCents: 5000, choice: 'spa', needsNewTime: false }, true)).toBe('Pay $50.00')
  })
  it('"Confirmar reserva" for an appointment when nothing is charged', () => {
    expect(payButtonLabel({ dueCents: 0, choice: 'spa', needsNewTime: false }, false)).toBe('Confirmar reserva')
    expect(payButtonLabel({ dueCents: 0, choice: 'online', needsNewTime: false }, false)).toBe('Confirmar reserva')
    expect(payButtonLabel({ dueCents: 0, choice: 'spa', needsNewTime: false }, true)).toBe('Confirm booking')
  })
  it("today's label without an appointment choice", () => {
    expect(payButtonLabel({ dueCents: 0, choice: null, needsNewTime: false }, false)).toBe('Completar pedido')
    expect(payButtonLabel({ dueCents: 1000, choice: null, needsNewTime: false }, true)).toBe('Pay $10.00')
  })
  it('"Elige otra hora" when the time has passed or was taken', () => {
    expect(payButtonLabel({ dueCents: 5000, choice: 'spa', needsNewTime: true }, false)).toBe('Elige otra hora')
    expect(payButtonLabel({ dueCents: 0, choice: 'online', needsNewTime: true }, true)).toBe('Choose another time')
  })
})
