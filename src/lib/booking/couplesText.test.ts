import { describe, it, expect } from 'vitest'
import { couplesServicesText, couplesPersonLines } from './couplesText'

describe('couplesServicesText', () => {
  it('without add-ons is the text the booking has always had', () => {
    expect(couplesServicesText('Ana', ['A'], ['B'])).toBe('\u{1F491} Cita en pareja con Ana: A + B')
  })
  it('with add-ons gives each person their line', () => {
    expect(couplesServicesText('Ana', ['A', 'a'], ['B', 'b'])).toBe('\u{1F491} Cita en pareja con Ana: A + a / B + b')
  })
})

describe('couplesPersonLines', () => {
  it('joins each person\'s treatment and add-on', () => {
    expect(couplesPersonLines(['A', 'a'], ['B'])).toEqual(['A + a', 'B'])
  })
})
