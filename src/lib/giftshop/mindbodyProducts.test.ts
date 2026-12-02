import { describe, it, expect } from 'vitest'
import { toMbGiftCardProduct, shopValuesFromProduct, divergenceFromProduct, promoLabel } from './mindbodyProducts'

const regalo = toMbGiftCardProduct({ Id: 11258, Description: 'Gift Card Regalo 20% - 100', CardValue: 120, SalePrice: 100 })

describe('Mindbody gift card to shop item', () => {
  it('reads name, value and price', () => {
    expect(regalo).toEqual({ id: 11258, name: 'Gift Card Regalo 20% - 100', valueCents: 12000, priceCents: 10000 })
    expect(toMbGiftCardProduct({ Id: 7, CardValue: 84.53, SalePrice: 84.53 })).toMatchObject({ name: 'Gift card 7', valueCents: 8453, priceCents: 8453 })
  })
  it('a card sold below its value keeps both numbers', () => {
    expect(shopValuesFromProduct(regalo)).toEqual({ ok: true, amount_cents: 12000, sale_amount_cents: 10000 })
  })
  it('a regular card has no sale price', () => {
    expect(shopValuesFromProduct(toMbGiftCardProduct({ Id: 11253, Description: 'Gift Card 100', CardValue: 100, SalePrice: 100 })))
      .toEqual({ ok: true, amount_cents: 10000, sale_amount_cents: null })
  })
  it('refuses courtesy, donation and open-amount cards', () => {
    expect(shopValuesFromProduct(toMbGiftCardProduct({ Id: 11041, Description: 'Certificados Donacion Bingos 100', CardValue: 100, SalePrice: 0 })).ok).toBe(false)
    expect(shopValuesFromProduct(toMbGiftCardProduct({ Id: 10121, Description: 'Mimosa Gift Card', CardValue: 0, SalePrice: 0 })).ok).toBe(false)
    expect(shopValuesFromProduct(toMbGiftCardProduct({ Id: 1, Description: 'x', CardValue: 50, SalePrice: 60 })).ok).toBe(false)
  })
  it('tells the admin when an item no longer matches Mindbody', () => {
    expect(divergenceFromProduct({ amount_cents: 12000, sale_amount_cents: 10000 }, regalo)).toBeNull()
    expect(divergenceFromProduct({ amount_cents: 10000, sale_amount_cents: null }, regalo)).toContain('este artículo dice')
    expect(divergenceFromProduct({ amount_cents: 12000, sale_amount_cents: 9000 }, regalo)).toContain('a $90')
  })
})

describe('promoLabel', () => {
  it('pay 100, get 120 is a 20% gift, as advertised', () => {
    expect(promoLabel(12000, 10000)).toEqual({ kind: 'bonus', percent: 20 })
    expect(promoLabel(9000, 7500)).toEqual({ kind: 'bonus', percent: 20 })
    expect(promoLabel(15000, 12500)).toEqual({ kind: 'bonus', percent: 20 })
    expect(promoLabel(18000, 15000)).toEqual({ kind: 'bonus', percent: 20 })
  })
  it('a 100 card for 80 is a 20% discount', () => {
    expect(promoLabel(10000, 8000)).toEqual({ kind: 'discount', percent: 20 })
    expect(promoLabel(10000, 5000)).toEqual({ kind: 'discount', percent: 50 })
  })
  it('neither round: falls back to the rounded discount', () => {
    expect(promoLabel(10000, 8700)).toEqual({ kind: 'discount', percent: 13 })
  })
  it('no promotion when price equals value, or below 1%', () => {
    expect(promoLabel(10000, 10000)).toBeNull()
    expect(promoLabel(10000, 9960)).toBeNull()
    expect(promoLabel(10000, 0)).toBeNull()
  })
})
