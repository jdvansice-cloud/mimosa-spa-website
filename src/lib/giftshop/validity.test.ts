import { describe, it, expect } from 'vitest'
import { expiryDate, validityMonthsOf, conditionsForDatedCard, validityMonthLabel } from './validity'

describe('card validity', () => {
  const now = new Date('2026-12-02T15:00:00.000Z')
  it('is one year when the item sets nothing', () => {
    expect(expiryDate(now, null).toISOString()).toBe('2027-12-02T15:00:00.000Z')
    expect(expiryDate(now, undefined).toISOString()).toBe('2027-12-02T15:00:00.000Z')
    expect(expiryDate(now, 0).toISOString()).toBe('2027-12-02T15:00:00.000Z')
  })
  it('follows the item when it sets months', () => {
    expect(expiryDate(now, 18).toISOString()).toBe('2028-06-02T15:00:00.000Z')
    expect(expiryDate(now, 6).toISOString()).toBe('2027-06-02T15:00:00.000Z')
    expect(expiryDate(now, 12).toISOString()).toBe('2027-12-02T15:00:00.000Z')
  })
  it('clamps to the end of a shorter month', () => {
    expect(expiryDate(new Date('2026-08-31T12:00:00.000Z'), 6).toISOString()).toBe('2027-02-28T12:00:00.000Z')
  })
  it('accepts only whole months in a sane range', () => {
    expect(validityMonthsOf(18)).toBe(18)
    expect(validityMonthsOf('12')).toBe(12)
    expect(validityMonthsOf('')).toBeNull()
    expect(validityMonthsOf(1.5)).toBeNull()
    expect(validityMonthsOf(-3)).toBeNull()
    expect(validityMonthsOf(61)).toBeNull()
    expect(validityMonthsOf(null)).toBeNull()
  })
})

describe('conditionsForDatedCard', () => {
  const conditions = [
    'Presentar la Gift Card el día al momento del canje.',
    'Validez de 12 meses a partir de la fecha de compra.',
    'Gift Card no canjeable por dinero.',
  ]

  // Seen on 2026-12-02 on an 18-month Privilege card: "Válida hasta 2 de junio
  // de 2028" and, right under it, "Validez de 12 meses".
  it('leaves out the general validity period on a card that prints its own date', () => {
    expect(conditionsForDatedCard(conditions, true)).toEqual([
      'Presentar la Gift Card el día al momento del canje.',
      'Gift Card no canjeable por dinero.',
    ])
  })

  it('keeps every line on a card with no date of its own', () => {
    expect(conditionsForDatedCard(conditions, false)).toEqual(conditions)
  })

  it('recognises the period in English and written other ways', () => {
    expect(conditionsForDatedCard(['Valid for 12 months from the date of purchase.'], true)).toEqual([])
    expect(conditionsForDatedCard(['Vigencia: 1 año desde la compra.'], true)).toEqual([])
    expect(conditionsForDatedCard(['Válida por un año.'], true)).toEqual([])
    expect(conditionsForDatedCard(['Validity: 18 months.'], true)).toEqual([])
  })

  it('keeps lines that are not about how long the card lasts', () => {
    const others = [
      'Válida en Costa del Este y San Francisco.',
      'Reprograma con 24 horas de anticipación.',
      'Cambios de cita con 2 días de aviso.',
      'No válida con otras promociones.',
    ]
    expect(conditionsForDatedCard(others, true)).toEqual(others)
  })
})

describe('the validity a card shows', () => {
  it('is the month and the year, never the day', () => {
    expect(validityMonthLabel('2027-12-04T19:41:07.012Z')).toBe('diciembre de 2027')
    expect(validityMonthLabel('2027-12-04T19:41:07.012Z', 'en')).toBe('December 2027')
    expect(validityMonthLabel(new Date('2028-06-02T15:00:00.000Z'))).toBe('junio de 2028')
  })
  it('is the month in Panama, not in UTC', () => {
    // 11:59 pm on 31 Dec 2027 in Panama is already 1 Jan 2028 in UTC.
    expect(validityMonthLabel('2028-01-01T04:59:59.000Z')).toBe('diciembre de 2027')
    expect(validityMonthLabel('2028-01-01T05:00:00.000Z', 'en')).toBe('January 2028')
  })
  it('is empty for a date that cannot be read', () => {
    expect(validityMonthLabel('not a date')).toBe('')
    expect(validityMonthLabel('')).toBe('')
  })
})
