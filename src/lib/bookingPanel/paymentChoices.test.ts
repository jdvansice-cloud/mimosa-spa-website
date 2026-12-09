import { describe, it, expect } from 'vitest'
import { paymentChoices, peakDaysLabel } from './paymentChoices'

const base = {
  checkoutEnabled: true,
  servicesEnabled: true,
  allowPayAtSpa: true,
  peakPrepayRequired: true,
  peakDays: [5, 6, 0],
  isPromotion: false,
}

describe('paymentChoices', () => {
  it('offers both on a weekday, online preselected', () =>
    expect(paymentChoices({ ...base, appointmentDate: '2026-12-10' })).toEqual({ online: true, spa: true, preselected: 'online', reason: null }))
  it('online only on a peak day', () =>
    expect(paymentChoices({ ...base, appointmentDate: '2026-12-11' })).toEqual({ online: true, spa: false, preselected: 'online', reason: 'peak' }))
  it('a peak day is not peak when the prepay rule is off', () =>
    expect(paymentChoices({ ...base, peakPrepayRequired: false, appointmentDate: '2026-12-11' })).toEqual({ online: true, spa: true, preselected: 'online', reason: null }))
  it('services off wins over the peak rule', () =>
    expect(paymentChoices({ ...base, servicesEnabled: false, appointmentDate: '2026-12-13' })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'online_off' }))
  it('checkout off counts as online off', () =>
    expect(paymentChoices({ ...base, checkoutEnabled: false, appointmentDate: '2026-12-10' })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'online_off' }))
  it('a promotion skips the peak rule', () =>
    expect(paymentChoices({ ...base, isPromotion: true, appointmentDate: '2026-12-12' })).toEqual({ online: false, spa: true, preselected: 'spa', reason: 'promotion' }))
  it('spa not allowed', () =>
    expect(paymentChoices({ ...base, allowPayAtSpa: false, appointmentDate: '2026-12-10' })).toEqual({ online: true, spa: false, preselected: 'online', reason: 'spa_not_allowed' }))
})

describe('peakDaysLabel', () => {
  it('names the peak days', () => {
    expect(peakDaysLabel([5, 6, 0], false)).toBe('viernes, sábados y domingos')
    expect(peakDaysLabel([0, 6], false)).toBe('sábados y domingos')
    expect(peakDaysLabel([5, 6, 0], true)).toBe('Fridays, Saturdays and Sundays')
  })
  it('names one day alone', () => {
    expect(peakDaysLabel([6], false)).toBe('sábados')
    expect(peakDaysLabel([6], true)).toBe('Saturdays')
  })
})
