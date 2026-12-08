import { describe, it, expect } from 'vitest'
import { cardCaption, shopGridColumns } from './shopCards'

// The cards of the shop's first step. Two of the things put right when the
// owner asked for their design to be fixed (8 Dec 2026): three cards sat in a
// row made for four (an empty place on the right), and a card said its amount
// twice ("Gift Card $100", then "Compra $100").

describe('how many cards go in a row on a computer', () => {
  it('fills the row with the three cards the shop sells today', () => {
    expect(shopGridColumns(3)).toBe(3)
  })

  it('gives one or two cards half the row each', () => {
    expect(shopGridColumns(1)).toBe(2)
    expect(shopGridColumns(2)).toBe(2)
  })

  it('takes three or four across, whichever leaves the last row fuller', () => {
    expect(shopGridColumns(4)).toBe(4)
    expect(shopGridColumns(5)).toBe(3) // 3 + 2, not 4 + 1
    expect(shopGridColumns(6)).toBe(3)
    expect(shopGridColumns(7)).toBe(4) // 4 + 3, not 3 + 3 + 1
    expect(shopGridColumns(8)).toBe(4)
    expect(shopGridColumns(9)).toBe(3)
    expect(shopGridColumns(10)).toBe(4) // 4 + 4 + 2, not 3 + 3 + 3 + 1
  })

  it('takes four across when both fill the last row', () => {
    expect(shopGridColumns(12)).toBe(4)
  })
})

describe('the name on a card', () => {
  it('drops the amount at its end when the card shows that amount anyway', () => {
    expect(cardCaption('Gift Card $100', [10000, 12000])).toBe('Gift Card')
    expect(cardCaption('Gift Card $120', [10000, 12000])).toBe('Gift Card')
    expect(cardCaption('Gift Card $1,000', [100000, 120000])).toBe('Gift Card')
    expect(cardCaption('Gift Card - $50', [5000])).toBe('Gift Card')
    expect(cardCaption('Gift Card $ 50.00', [5000])).toBe('Gift Card')
  })

  it('keeps an amount the card does not show', () => {
    expect(cardCaption('Gift Card $100', [5000])).toBe('Gift Card $100')
  })

  it('keeps a name with no amount at its end as it is', () => {
    expect(cardCaption('Día de Spa para Dos', [15000])).toBe('Día de Spa para Dos')
    expect(cardCaption('Masaje de 90 minutos', [9000])).toBe('Masaje de 90 minutos')
    expect(cardCaption('$100 para regalar', [10000])).toBe('$100 para regalar')
  })

  it('keeps the name when nothing else would be left', () => {
    expect(cardCaption('$100', [10000])).toBe('$100')
  })
})
