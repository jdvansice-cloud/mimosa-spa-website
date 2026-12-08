import { describe, expect, it } from 'vitest'
import { previewSource } from './previewSource'

const now = new Date('2026-12-08T15:00:00.000Z')
const base = { recipientName: '', fromName: '', message: '', treatmentNames: null, amountCents: 5000, validityMonths: undefined, now, locale: 'es' as const }

describe('previewSource', () => {
  it('shows placeholders while the buyer has typed nothing', () => {
    const s = previewSource(base)
    expect(s.recipientName).toBe('Nombre de quien recibe')
    expect(s.senderName).toBe('Tu nombre')
    expect(s.message).toBeNull()
    expect(s.code).toBeNull()
  })
  it('a certificate shows no sender until one is typed', () => {
    const cert = { ...base, treatmentNames: ['Masaje'] }
    expect(previewSource(cert).senderName).toBe('')
    expect(previewSource(cert).recipientName).toBe('Nombre de quien recibe')
    expect(previewSource({ ...cert, fromName: ' Luis ' }).senderName).toBe('Luis')
  })
  it('speaks English', () => {
    const s = previewSource({ ...base, locale: 'en', recipientName: '  ', fromName: '' })
    expect(s.recipientName).toBe("Recipient's name")
    expect(s.senderName).toBe('Your name')
  })
  it('uses what was typed, trimmed', () => {
    const s = previewSource({ ...base, recipientName: ' Ana ', fromName: ' Luis ', message: 'Feliz cumple' })
    expect([s.recipientName, s.senderName, s.message]).toEqual(['Ana', 'Luis', 'Feliz cumple'])
  })
  it('is valid a year ahead by default and by the item months when set', () => {
    expect(previewSource(base).validUntil).toBe('2027-12-08T15:00:00.000Z')
    expect(previewSource({ ...base, validityMonths: 6 }).validUntil).toBe('2027-06-08T15:00:00.000Z')
  })
  it('keeps the year when the catalogue gives no months (null, as the server reads it)', () => {
    expect(previewSource({ ...base, validityMonths: null }).validUntil).toBe('2027-12-08T15:00:00.000Z')
  })
  it('passes treatments, amount and the print flag through', () => {
    const s = previewSource({ ...base, treatmentNames: ['Masaje'], printAmount: false })
    expect(s.treatmentNames).toEqual(['Masaje'])
    expect(s.amountCents).toBe(5000)
    expect(s.printAmount).toBe(false)
  })
})
