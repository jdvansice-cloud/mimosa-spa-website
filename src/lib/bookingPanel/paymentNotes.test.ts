import { describe, it, expect } from 'vitest'
import { CANCEL_RULE, giftCardsLine, onlineDiscountLine, reasonLine } from './paymentNotes'

describe('reasonLine', () => {
  it('peak names the days from the setting', () => {
    expect(reasonLine('peak', [5, 6, 0], false)).toBe('Los viernes, sábados y domingos se confirman con pago en línea.')
    expect(reasonLine('peak', [6, 0], false)).toBe('Los sábados y domingos se confirman con pago en línea.')
    expect(reasonLine('peak', [5, 6, 0], true)).toBe('Fridays, Saturdays and Sundays are confirmed with online payment.')
  })
  it('promotion', () => {
    expect(reasonLine('promotion', [5, 6, 0], false)).toBe('Las promociones se pagan en el spa.')
    expect(reasonLine('promotion', [5, 6, 0], true)).toBe('Promotions are paid at the spa.')
  })
  it('couples', () => {
    expect(reasonLine('couples', [5, 6, 0], false)).toBe('La cita en pareja se paga en el spa.')
    expect(reasonLine('couples', [5, 6, 0], true)).toBe('A couples appointment is paid at the spa.')
  })
  it('no line for the other reasons', () => {
    expect(reasonLine('online_off', [5, 6, 0], false)).toBeNull()
    expect(reasonLine('spa_not_allowed', [5, 6, 0], false)).toBeNull()
    expect(reasonLine(null, [5, 6, 0], false)).toBeNull()
  })
})

describe('giftCardsLine', () => {
  it('one card', () => {
    expect(giftCardsLine(1, 5000, false)).toBe('La gift card ($50) se paga ahora en línea.')
    expect(giftCardsLine(1, 8453, true)).toBe('The gift card ($84.53) is paid online now.')
  })
  it('several cards, their total', () => {
    expect(giftCardsLine(2, 150000, false)).toBe('Las gift cards ($1,500) se pagan ahora en línea.')
    expect(giftCardsLine(3, 15000, true)).toBe('The gift cards ($150) are paid online now.')
  })
  it('none', () => expect(giftCardsLine(0, 0, false)).toBeNull())
})

describe('onlineDiscountLine', () => {
  it('shows the percent while the discount is on', () => {
    expect(onlineDiscountLine(10, false)).toBe('10% menos pagando en línea')
    expect(onlineDiscountLine(10, true)).toBe('10% off paying online')
  })
  it('nothing when off', () => expect(onlineDiscountLine(0, false)).toBeNull())
})

describe('CANCEL_RULE', () => {
  it('is the spec line, verbatim', () =>
    expect(CANCEL_RULE.es).toBe('Si cancelas con 24 h de anticipación, tu tratamiento pagado queda en tu cuenta para reagendar.'))
})
