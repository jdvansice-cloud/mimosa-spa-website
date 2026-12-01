import { describe, it, expect } from 'vitest'
import {
  MAX_PROMO_QTY,
  collapseServiceIds,
  expandServiceLines,
  isPromoBookableOnline,
  promoHasQuantities,
  promoTotals,
  setServiceQuantity,
} from './quantities'

const CATALOG = [
  { Id: 49, Name: 'Mimosa Relax 60', Price: 79, Duration: 60 },
  { Id: 174, Name: 'Exfoliación Corporal', Price: 35, Duration: 20 },
]

describe('promotion quantities', () => {
  it('collapses repeats in first-seen order', () => {
    expect(collapseServiceIds([49, 174, 49])).toEqual([{ id: 49, qty: 2 }, { id: 174, qty: 1 }])
  })

  it('expands grouped', () => {
    expect(expandServiceLines([{ id: 49, qty: 2 }, { id: 174, qty: 1 }])).toEqual([49, 49, 174])
  })

  it('treats string ids as numbers', () => {
    expect(promoHasQuantities({ mindbody_service_ids: ['49', '49'] })).toBe(true)
    expect(collapseServiceIds(['49', 'x', 49])).toEqual([{ id: 49, qty: 2 }])
  })

  it('no ids means no quantities', () => {
    expect(promoHasQuantities({})).toBe(false)
    expect(promoHasQuantities({ mindbody_service_ids: null })).toBe(false)
    expect(isPromoBookableOnline({ mindbody_service_ids: [] })).toBe(true)
  })

  it('one of each is bookable online, a repeat is not', () => {
    expect(isPromoBookableOnline({ mindbody_service_ids: [49, 174] })).toBe(true)
    expect(isPromoBookableOnline({ mindbody_service_ids: [49, 49, 174] })).toBe(false)
  })

  it('setServiceQuantity adds, changes in place, removes and clamps', () => {
    expect(setServiceQuantity([49], 174, 1)).toEqual([49, 174])
    expect(setServiceQuantity([49, 174], 49, 2)).toEqual([49, 49, 174])
    expect(setServiceQuantity([49, 49, 174], 49, 0)).toEqual([174])
    expect(setServiceQuantity([49], 49, 99)).toHaveLength(MAX_PROMO_QTY)
    expect(setServiceQuantity([49], 49, 2.9)).toEqual([49, 49])
    expect(setServiceQuantity([49], 49, -3)).toEqual([])
  })

  it('promoTotals counts every copy for price and each treatment once for duration', () => {
    expect(promoTotals([49, 49, 174, 174], CATALOG)).toEqual({
      totalPrice: 228,
      totalDuration: 80,
      serviceNames: ['Mimosa Relax 60', 'Mimosa Relax 60', 'Exfoliación Corporal', 'Exfoliación Corporal'],
    })
  })

  it('promoTotals without repeats equals the plain sums', () => {
    expect(promoTotals([49, 174], CATALOG)).toEqual({
      totalPrice: 114,
      totalDuration: 80,
      serviceNames: ['Mimosa Relax 60', 'Exfoliación Corporal'],
    })
  })

  it('skips ids missing from the catalogue', () => {
    expect(promoTotals([49, 999, 999], CATALOG)).toEqual({
      totalPrice: 79,
      totalDuration: 60,
      serviceNames: ['Mimosa Relax 60'],
    })
    expect(promoHasQuantities({ mindbody_service_ids: [49, 999, 999] })).toBe(true)
  })
})
