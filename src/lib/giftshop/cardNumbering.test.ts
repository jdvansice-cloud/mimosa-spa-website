import { describe, it, expect } from 'vitest'
import { positionInPurchase, positionForRecipient, positionLabel, childIndex } from './cardNumbering'

describe('numbering the gift cards of one purchase', () => {
  it('writes the position in both languages', () => {
    expect(positionLabel({ index: 1, total: 2 }, 'es')).toBe('Gift card 1 de 2')
    expect(positionLabel({ index: 2, total: 3 }, 'en')).toBe('Gift card 2 of 3')
  })

  describe('for the buyer: every card of the purchase', () => {
    it('numbers each card when there is more than one', () => {
      expect(positionInPurchase(0, 2)).toEqual({ index: 1, total: 2 })
      expect(positionInPurchase(2, 3)).toEqual({ index: 3, total: 3 })
    })
    it('does not number a single card', () => {
      expect(positionInPurchase(0, 1)).toBeNull()
    })
    it('gives nothing for a position outside the purchase', () => {
      expect(positionInPurchase(2, 2)).toBeNull()
      expect(positionInPurchase(-1, 2)).toBeNull()
    })
  })

  describe('for the person receiving them: only the cards that reach them together', () => {
    const gaby = { recipientEmail: 'gaby@example.com', sendDate: null }
    const pedro = { recipientEmail: 'pedro@example.com', sendDate: null }

    // Seen on 2026-12-02 (MO-0003FE): a $100 and a $50 card for the same person.
    it('numbers two cards for the same person', () => {
      expect(positionForRecipient([gaby, gaby], 0)).toEqual({ index: 1, total: 2 })
      expect(positionForRecipient([gaby, gaby], 1)).toEqual({ index: 2, total: 2 })
    })
    it('counts only that person’s cards', () => {
      const cards = [gaby, pedro, gaby]
      expect(positionForRecipient(cards, 0)).toEqual({ index: 1, total: 2 })
      expect(positionForRecipient(cards, 2)).toEqual({ index: 2, total: 2 })
      expect(positionForRecipient(cards, 1)).toBeNull()
    })
    it('treats the same address written differently as the same person', () => {
      expect(positionForRecipient([gaby, { recipientEmail: ' Gaby@Example.com ', sendDate: null }], 1)).toEqual({ index: 2, total: 2 })
    })
    it('does not number cards that arrive on different days', () => {
      const later = { ...gaby, sendDate: '2026-12-24' }
      expect(positionForRecipient([gaby, later], 0)).toBeNull()
      expect(positionForRecipient([gaby, later], 1)).toBeNull()
      expect(positionForRecipient([later, later], 1)).toEqual({ index: 2, total: 2 })
    })
    // Seen on 2026-12-02 (MO-0003FF): a card for "TT" and one for "PEPE", both
    // sent to the same address. They are numbered, but "you received 2 gift
    // cards" would be wrong for either of them.
    it('notes when the cards that land together are for different people', () => {
      const tt = { ...gaby, recipientName: 'TT' }
      const pepe = { ...gaby, recipientName: 'PEPE' }
      expect(positionForRecipient([tt, pepe], 0)).toEqual({ index: 1, total: 2, mixed: true })
      expect(positionForRecipient([tt, pepe], 1)).toEqual({ index: 2, total: 2, mixed: true })
    })
    it('takes the same name written differently as one person', () => {
      const a = { ...gaby, recipientName: 'Gaby  Cambefort' }
      const b = { ...gaby, recipientName: ' gaby cambefort ' }
      expect(positionForRecipient([a, b], 1)).toEqual({ index: 2, total: 2 })
    })
    it('does not number a card that has no address to be sent to', () => {
      const self = { recipientEmail: null, sendDate: null }
      expect(positionForRecipient([self, self], 0)).toBeNull()
      expect(positionForRecipient([gaby, self], 0)).toBeNull()
    })
    it('gives nothing for a position outside the purchase', () => {
      expect(positionForRecipient([gaby, gaby], 5)).toBeNull()
    })
  })

  it('reads a card’s place in its purchase from its order number', () => {
    expect(childIndex('MO-0003FE-G1')).toBe(0)
    expect(childIndex('MO-0003FE-G12')).toBe(11)
    expect(childIndex('GC260921-6AABD4')).toBeNull()
    expect(childIndex(null)).toBeNull()
  })
})
