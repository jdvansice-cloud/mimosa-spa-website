import { describe, it, expect } from 'vitest'
import { cardFace } from './cardFace'

describe('cardFace', () => {
  it('shows the treatments and the note, and no amount, on a treatment card', () => {
    expect(
      cardFace({ gift_treatment_names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'], print_amount: false })
    ).toEqual({ treatments: '2× Masaje Relajante · Facial Hidratante', showAmount: false, showNote: true })
  })
  it('shows the amount on every card that says to, and on cards from before the flag', () => {
    expect(cardFace({ print_amount: true })).toEqual({ treatments: null, showAmount: true, showNote: false })
    expect(cardFace({})).toEqual({ treatments: null, showAmount: true, showNote: false })
    expect(cardFace({ print_amount: null })).toEqual({ treatments: null, showAmount: true, showNote: false })
    expect(cardFace({ gift_treatment_names: ['Mimosa Relax'], print_amount: true })).toEqual({
      treatments: 'Mimosa Relax',
      showAmount: true,
      showNote: false,
    })
  })
})
