import { describe, it, expect } from 'vitest'
import { toMbGiftCardProduct, shopValuesFromProduct, divergenceFromProduct, defaultSoldOn, soldOnOf } from './mindbodyProducts'

const regalo = toMbGiftCardProduct({ Id: 11258, Description: 'Gift Card Regalo 20% - 100', CardValue: 120, SalePrice: 100 })

describe('Mindbody gift card to shop item', () => {
  it('reads name, value and price', () => {
    expect(regalo).toEqual({ id: 11258, name: 'Gift Card Regalo 20% - 100', valueCents: 12000, priceCents: 10000 })
    expect(toMbGiftCardProduct({ Id: 7, CardValue: 84.53, SalePrice: 84.53 })).toMatchObject({ name: 'Gift card 7', valueCents: 8453, priceCents: 8453 })
  })
  it('a card sold below its value keeps both numbers', () => {
    expect(shopValuesFromProduct(regalo)).toEqual({ ok: true, amount_cents: 12000, sale_amount_cents: 10000 })
    const privilege = toMbGiftCardProduct({ Id: 10122, Description: 'Membresia Privilege - 500', CardValue: 625, SalePrice: 500 })
    expect(shopValuesFromProduct(privilege)).toEqual({ ok: true, amount_cents: 62500, sale_amount_cents: 50000 })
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

describe('where a card is sold', () => {
  it('Privilege membership cards default to the Privilege page', () => {
    expect(defaultSoldOn('Membresia Privilege - $500')).toBe('privilege')
    expect(defaultSoldOn('MEMBRESIA PRIVILEGE - $1000')).toBe('privilege')
  })
  it('everything else defaults to the gift card shop', () => {
    expect(defaultSoldOn('Gift Card Regalo 20% - 100')).toBe('giftcards')
    expect(defaultSoldOn('Certicifado Promo 79')).toBe('giftcards')
  })
  it('a missing or unknown stored value means the gift card shop', () => {
    expect(soldOnOf(undefined)).toBe('giftcards')
    expect(soldOnOf(null)).toBe('giftcards')
    expect(soldOnOf('whatever')).toBe('giftcards')
    expect(soldOnOf('privilege')).toBe('privilege')
  })
})
