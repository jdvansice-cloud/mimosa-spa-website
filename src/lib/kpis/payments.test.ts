import { describe, expect, it } from 'vitest'
import { isCompPayment, isGiftCardPayment, isOnlinePayment, onlinePaid, saleShares } from './payments'

describe('isOnlinePayment', () => {
  it.each(['Visa/MC Web', 'Yappy Web', 'AMEX Web ', 'visa/mc web', 'Tilopay', 'Pago TILOPAY link'])(
    '"%s" is an online payment',
    t => expect(isOnlinePayment(t)).toBe(true)
  )

  it.each(['Visa/MC', 'Efectivo', 'Cortesía/Invitado', 'Gift Card', 'Webpay', '', null, undefined])(
    '"%s" is not an online payment',
    t => expect(isOnlinePayment(t)).toBe(false)
  )
})

describe('isCompPayment', () => {
  it('is true for a courtesy and for an online payment, as the sync has stored it since August', () => {
    for (const t of ['Cortesía/Invitado', 'cortesia', 'Invitado', 'Visa/MC Web', 'Tilopay']) {
      expect(isCompPayment(t), t).toBe(true)
    }
    for (const t of ['Visa/MC', 'Efectivo', 'Gift Card', 'ACH']) {
      expect(isCompPayment(t), t).toBe(false)
    }
  })
})

describe('isGiftCardPayment', () => {
  it('is true only for a gift card tender', () => {
    expect(isGiftCardPayment('Gift Card')).toBe(true)
    expect(isGiftCardPayment('gift certificate')).toBe(true)
    expect(isGiftCardPayment('Visa/MC Web')).toBe(false)
    expect(isGiftCardPayment(null)).toBe(false)
  })
})

describe('onlinePaid', () => {
  it('adds up only the online payments', () => {
    expect(
      onlinePaid([
        { type: 'Visa/MC Web', amount: 50 },
        { type: 'Gift Card', amount: 20 },
        { type: 'Yappy Web', amount: 4.53 },
      ])
    ).toBeCloseTo(54.53)
  })

  it('is 0 with no payment details', () => {
    expect(onlinePaid(null)).toBe(0)
    expect(onlinePaid(undefined)).toBe(0)
    expect(onlinePaid([])).toBe(0)
  })
})

describe('saleShares', () => {
  const web = (amount: number) => [{ type: 'Visa/MC Web', amount }]

  it('a sale paid online: all Online, nothing for the spa', () => {
    expect(saleShares({ total_paid: 50, gc_paid: 0, comp_paid: 50, payments: web(50) }, 0)).toEqual({ spa: 0, gc: 0, online: 1 })
  })

  it('a desk sale: all for the spa', () => {
    expect(
      saleShares({ total_paid: 100, gc_paid: 0, comp_paid: 0, payments: [{ type: 'Visa/MC', amount: 100 }] }, 0)
    ).toEqual({ spa: 1, gc: 0, online: 0 })
  })

  it('a gift card redemption: neither the spa nor Online', () => {
    expect(
      saleShares({ total_paid: 100, gc_paid: 100, comp_paid: 0, payments: [{ type: 'Gift Card', amount: 100 }] }, 0)
    ).toEqual({ spa: 0, gc: 1, online: 0 })
  })

  it('a courtesy is not online', () => {
    const s = saleShares(
      {
        total_paid: 100,
        gc_paid: 0,
        comp_paid: 80,
        payments: [{ type: 'Cortesía/Invitado', amount: 80 }, { type: 'Efectivo', amount: 20 }],
      },
      0
    )
    expect(s.spa).toBeCloseTo(0.2)
    expect(s.online).toBe(0)
  })

  it('part online, part gift card: the shares add up to the sale', () => {
    expect(
      saleShares(
        { total_paid: 100, gc_paid: 40, comp_paid: 60, payments: [...web(60), { type: 'Gift Card', amount: 40 }] },
        0
      )
    ).toEqual({ spa: 0, gc: 0.4, online: 0.6 })
  })

  it('leaves tips out of the base', () => {
    expect(saleShares({ total_paid: 110, gc_paid: 0, comp_paid: 100, payments: web(100) }, 10).online).toBe(1)
    expect(saleShares({ total_paid: 110, gc_paid: 0, comp_paid: 0, payments: [{ type: 'Efectivo', amount: 110 }] }, 10).spa).toBe(1)
  })

  it('a sale stored before online payments counted as comp stays with its spa, once', () => {
    expect(saleShares({ total_paid: 50, gc_paid: 0, comp_paid: 0, payments: web(50) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 })
  })

  it('a courtesy and an online payment stored before August: the online part stays with its spa, once', () => {
    // comp_paid held only the courtesy then; the spa already kept the $50 paid online.
    expect(
      saleShares(
        {
          total_paid: 80,
          gc_paid: 0,
          comp_paid: 30,
          payments: [{ type: 'Cortesía/Invitado', amount: 30 }, { type: 'Visa/MC Web', amount: 50 }],
        },
        0
      )
    ).toEqual({ spa: 0.625, gc: 0, online: 0 })
  })

  it('a courtesy, an online payment and cash, as stored today: each part counts once', () => {
    const s = saleShares(
      {
        total_paid: 100,
        gc_paid: 0,
        comp_paid: 80,
        payments: [
          { type: 'Cortesía/Invitado', amount: 30 },
          { type: 'Visa/MC Web', amount: 50 },
          { type: 'Efectivo', amount: 20 },
        ],
      },
      0
    )
    expect(s.spa).toBeCloseTo(0.2)
    expect(s.online).toBeCloseTo(0.5)
    expect(s.gc).toBe(0)
  })

  it('payment details that are not a list of payments are read as none', () => {
    const odd = (payments: unknown) =>
      saleShares({ total_paid: 100, gc_paid: 0, comp_paid: 0, payments: payments as never }, 0)
    expect(odd({ type: 'Visa/MC Web', amount: 100 })).toEqual({ spa: 1, gc: 0, online: 0 })
    expect(odd('Visa/MC Web')).toEqual({ spa: 1, gc: 0, online: 0 })
    expect(odd([null, 7, 'x'])).toEqual({ spa: 1, gc: 0, online: 0 })
    expect(onlinePaid([null, { type: 'Yappy Web', amount: 5 }] as never)).toBe(5)
  })

  it('never gives Online more than the gift card share leaves', () => {
    expect(saleShares({ total_paid: 100, gc_paid: 50, comp_paid: 80, payments: web(80) }, 0)).toEqual({ spa: 0, gc: 0.5, online: 0.5 })
  })

  it('nothing paid, or a refund: the spa keeps it as today, no Online', () => {
    expect(saleShares({ total_paid: 0, gc_paid: 0, comp_paid: 0, payments: web(0) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 })
    expect(saleShares({ total_paid: -50, gc_paid: 0, comp_paid: -50, payments: web(-50) }, 0)).toEqual({ spa: 1, gc: 0, online: 0 })
    expect(saleShares({ total_paid: null, gc_paid: null, comp_paid: null }, 0)).toEqual({ spa: 1, gc: 0, online: 0 })
  })

  it('only a tip was paid: nothing counts', () => {
    expect(saleShares({ total_paid: 10, gc_paid: 0, comp_paid: 0 }, 10)).toEqual({ spa: 0, gc: 0, online: 0 })
  })
})
