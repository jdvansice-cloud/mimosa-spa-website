import { describe, it, expect } from 'vitest'
import { paymentSummary } from './paymentSummary'

describe('paymentSummary', () => {
  it('reads the brand the callback stored', () => {
    expect(paymentSummary('||Visa')).toEqual({ brand: 'Visa', last4: null })
    expect(paymentSummary('||American Express')).toEqual({ brand: 'American Express', last4: null })
    expect(paymentSummary('||MasterCard|')).toEqual({ brand: 'Mastercard', last4: null })
  })
  it('uses the explicit last digits when Tilopay sends them', () => {
    expect(paymentSummary('||Visa|1111')).toEqual({ brand: 'Visa', last4: '1111' })
    expect(paymentSummary('|411111******4242|Visa|')).toEqual({ brand: 'Visa', last4: '4242' })
  })
  it('never invents last digits from an unmasked number', () => {
    expect(paymentSummary('|411111|Visa|').last4).toBeNull()
    expect(paymentSummary('18||').last4).toBeNull()
  })
  it('recognises Yappy by name or by its method id', () => {
    expect(paymentSummary('yappy||').brand).toBe('Yappy')
    expect(paymentSummary('18||').brand).toBe('Yappy')
  })
  it('falls back to the first card digit, then to unknown', () => {
    expect(paymentSummary('|3742******0005||').brand).toBe('American Express')
    expect(paymentSummary('|5200******0007||').brand).toBe('Mastercard')
    expect(paymentSummary(null)).toEqual({ brand: null, last4: null })
    expect(paymentSummary('')).toEqual({ brand: null, last4: null })
  })
})
