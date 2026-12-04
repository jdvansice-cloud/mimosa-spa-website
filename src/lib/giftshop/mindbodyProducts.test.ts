import { describe, it, expect } from 'vitest'
import { toMbGiftCardProduct, shopValuesFromProduct, divergenceFromProduct, defaultSoldOn, soldOnOf, openValueProducts, treatmentsCardSetting, treatmentsCardChanged, treatmentsCardChoices } from './mindbodyProducts'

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

describe('the Mindbody card treatment gift cards are sold as', () => {
  const open = { id: 10121, name: 'Mimosa Gift Card', valueCents: 0, priceCents: 0 }
  const fixed = { id: 11252, name: 'Gift Card $50', valueCents: 5000, priceCents: 5000 }
  const donated = { id: 10161, name: 'Certificados Donacion Bingos $50', valueCents: 5000, priceCents: 0 }

  it('tells a changed treatments choice from the one already stored', () => {
    expect(treatmentsCardChanged(10121, 10121)).toBe(false)
    expect(treatmentsCardChanged('10121', 10121)).toBe(false)
    expect(treatmentsCardChanged('', null)).toBe(false)
    expect(treatmentsCardChanged(null, undefined)).toBe(false)
    expect(treatmentsCardChanged(10122, 10121)).toBe(true)
    expect(treatmentsCardChanged('', 10121)).toBe(true)
    expect(treatmentsCardChanged(null, 10121)).toBe(true)
    expect(treatmentsCardChanged(10121, null)).toBe(true)
  })
  it('lists only the cards with no fixed value', () => {
    expect(openValueProducts([open, fixed, donated])).toEqual([open])
  })
  it('accepts an open-value card, or none, for the treatments setting', () => {
    expect(treatmentsCardSetting(10121, [open, fixed])).toEqual({ ok: true, value: 10121 })
    expect(treatmentsCardSetting('10121', [open, fixed])).toEqual({ ok: true, value: 10121 })
    for (const none of [null, '', undefined]) expect(treatmentsCardSetting(none, null)).toEqual({ ok: true, value: null })
  })
  it('refuses a card with a fixed value, an unknown card, and a choice Mindbody could not confirm', () => {
    expect(treatmentsCardSetting(11252, [open, fixed])).toMatchObject({ ok: false, status: 400 })
    expect(treatmentsCardSetting(999, [open, fixed])).toMatchObject({ ok: false, status: 400 })
    expect(treatmentsCardSetting(10121, null)).toMatchObject({ ok: false, status: 503 })
  })
  describe('the choices the treatments setting shows', () => {
    const openB = { ...open, id: 10200, name: 'Otra tarjeta abierta' }
    const asChoice = (p: { id: number; name: string }) => ({ id: p.id, name: p.name })
    it('is the open-value list as it is when the stored card is in it', () => {
      expect(treatmentsCardChoices([open, fixed, openB], 10121)).toEqual([asChoice(open), asChoice(openB)])
    })
    it('adds the stored card, named by its id, when it is not in the list', () => {
      expect(treatmentsCardChoices([open, fixed], 4242)).toEqual([asChoice(open), { id: 4242, name: 'Tarjeta actual (id 4242)' }])
    })
    it('is the list when nothing is stored', () => {
      expect(treatmentsCardChoices([open, fixed], null)).toEqual([asChoice(open)])
      expect(treatmentsCardChoices([open, fixed], undefined)).toEqual([asChoice(open)])
    })
    it('is just the stored card when Mindbody gave no list', () => {
      expect(treatmentsCardChoices([], 10121)).toEqual([{ id: 10121, name: 'Tarjeta actual (id 10121)' }])
      expect(treatmentsCardChoices(null, 10121)).toEqual([{ id: 10121, name: 'Tarjeta actual (id 10121)' }])
    })
  })
})
