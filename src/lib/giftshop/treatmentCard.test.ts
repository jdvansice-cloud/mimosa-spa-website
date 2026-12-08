import { describe, it, expect } from 'vitest'
import { computeOrderTotals } from '@/lib/orders/totals'
import {
  priceTreatmentCard, treatmentCardName, isTreatmentCardName, setTreatmentQty, setPromotion, builderGroups, builderMessageKey, startingSelection, promotionIdFromSearch, shownPickMode, promotionGiftableToday,
  type TreatmentCardOptions,
} from './treatmentCard'

const options: TreatmentCardOptions = {
  treatments: [
    { id: 101, name: 'Masaje Relajante', priceCents: 7500, durationMinutes: 60, group: 'body' },
    { id: 102, name: 'Masaje Piedras', priceCents: 3333, durationMinutes: 60, group: 'body' },
    { id: 103, name: 'Masaje Deportivo', priceCents: 8000, durationMinutes: 60, group: 'body' },
    { id: 201, name: 'Facial Hidratante', priceCents: 6500, durationMinutes: 60, group: 'facial' },
    { id: 301, name: 'Aromaterapia', priceCents: 1000, durationMinutes: null, group: 'addon' },
  ],
  promotions: [{ id: 'p1', titleEs: 'Promo Navidad', titleEn: null, services: ['Masaje Relajante', 'Masaje Relajante'], priceCents: 9900 }],
}
const price = (s: Parameters<typeof priceTreatmentCard>[0]) => priceTreatmentCard(s, options)
const error = (s: Parameters<typeof priceTreatmentCard>[0]) => { const r = price(s); return r.ok ? null : r.error }

describe('priceTreatmentCard', () => {
  it('adds the treatments and 7% on the whole subtotal', () => {
    expect(price({ treatments: [{ id: 101, qty: 2 }, { id: 201, qty: 1 }] })).toEqual({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante'],
      subtotalCents: 21500, itbmsCents: 1505, totalCents: 23005,
      promotionId: null, promotionName: null, promotionNameEn: null, promotionOnly: false } })
  })
  it('prices a promotion alone at its promotion price', () => {
    expect(price({ treatments: [], promotionId: 'p1' })).toMatchObject({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante'], subtotalCents: 9900, itbmsCents: 693, totalCents: 10593,
      promotionId: 'p1', promotionName: 'Promo Navidad', promotionNameEn: 'Promo Navidad', promotionOnly: true } })
  })
  it('puts the promotion first, then the chosen treatments in the order chosen', () => {
    expect(price({ treatments: [{ id: 201, qty: 1 }, { id: 301, qty: 1 }], promotionId: 'p1' })).toMatchObject({ ok: true, price: {
      names: ['Masaje Relajante', 'Masaje Relajante', 'Facial Hidratante', 'Aromaterapia'],
      subtotalCents: 17400, itbmsCents: 1218, totalCents: 18618, promotionOnly: false } })
  })
  it('rounds the tax once, not per treatment', () => {
    expect(price({ treatments: [{ id: 102, qty: 3 }] })).toMatchObject({ ok: true, price: { subtotalCents: 9999, itbmsCents: 700 } })
  })
  it('adds up the same treatment sent twice', () => {
    expect(price({ treatments: [{ id: 101, qty: 2 }, { id: 101, qty: 3 }] })).toMatchObject({ ok: true, price: { subtotalCents: 37500 } })
    expect(error({ treatments: [{ id: 101, qty: 2 }, { id: 101, qty: 9 }] })).toBe('bad_quantity')
  })
  it('refuses what the rules do not allow', () => {
    expect(error({ treatments: [] })).toBe('empty')
    expect(error({ treatments: [{ id: 301, qty: 1 }] })).toBe('addon_only')
    expect(error({ treatments: [{ id: 999, qty: 1 }] })).toBe('unavailable')
    expect(error({ treatments: [], promotionId: 'gone' })).toBe('unavailable')
    for (const qty of [0, 11, 1.5, -1, Number.NaN]) expect(error({ treatments: [{ id: 101, qty }] })).toBe('bad_quantity')
    expect(error({ treatments: [{ id: 101, qty: 10 }, { id: 103, qty: 10 }, { id: 201, qty: 1 }] })).toBe('too_many')
    expect(price({ treatments: [{ id: 101, qty: 10 }, { id: 103, qty: 10 }] }).ok).toBe(true)
  })
  it('agrees with the tax the order derives from the total', () => {
    for (let subtotal = 100; subtotal <= 100000; subtotal += 37) {
      const r = priceTreatmentCard({ treatments: [{ id: 1, qty: 1 }] },
        { treatments: [{ id: 1, name: 'x', priceCents: subtotal, durationMinutes: null, group: 'body' }], promotions: [] })
      if (!r.ok) throw new Error('unexpected')
      const order = computeOrderTotals([{ itemType: 'gift_card', quantity: 1, nameEs: 'x', unitPriceCents: r.price.totalCents, taxRateCode: '01' }])
      expect(order.taxCents).toBe(r.price.itbmsCents)
    }
  })
})

describe('names and editing', () => {
  it('recognises the card name in either language and the name used before the rename', () => {
    for (const name of ['Certificado de Regalo', 'Gift Certificate', 'Gift Card de tratamientos', 'Treatments gift card']) {
      expect(isTreatmentCardName(name)).toBe(true)
    }
    for (const name of ['Gift Card $100', '', null, undefined]) expect(isTreatmentCardName(name)).toBe(false)
  })
  it('names a card that is one promotion after it, and any other card generically', () => {
    const promo = price({ treatments: [], promotionId: 'p1' }); const mixed = price({ treatments: [{ id: 101, qty: 1 }] })
    if (!promo.ok || !mixed.ok) throw new Error('unexpected')
    expect(treatmentCardName(promo.price, 'es')).toBe('Promo Navidad')
    expect(treatmentCardName(mixed.price, 'es')).toBe('Certificado de Regalo')
    expect(treatmentCardName(mixed.price, 'en')).toBe('Gift Certificate')
  })
  it('names a single promotion by the general name when its title carries a price', () => {
    const titled = (titleEs: string, titleEn: string | null = null) => {
      const res = priceTreatmentCard({ treatments: [], promotionId: 'p1' },
        { ...options, promotions: [{ ...options.promotions[0], titleEs, titleEn }] })
      if (!res.ok) throw new Error('unexpected')
      return res.price
    }
    expect(treatmentCardName(titled('2 masajes por $99'), 'es')).toBe('Certificado de Regalo')
    expect(treatmentCardName(titled('2 masajes por $ 99', '2 massages for $99'), 'en')).toBe('Gift Certificate')
    expect(treatmentCardName(titled('Escapada de Diciembre'), 'es')).toBe('Escapada de Diciembre')
    expect(treatmentCardName(titled('Escapada de Diciembre', 'December Escape'), 'en')).toBe('December Escape')
  })
  it('edits a selection without changing the one it was given', () => {
    const start = { treatments: [{ id: 101, qty: 1 }] }
    expect(setTreatmentQty(start, 201, 2)).toEqual({ treatments: [{ id: 101, qty: 1 }, { id: 201, qty: 2 }] })
    expect(setTreatmentQty(start, 101, 0)).toEqual({ treatments: [] })
    expect(setPromotion(start, 'p1')).toEqual({ treatments: [{ id: 101, qty: 1 }], promotionId: 'p1' })
    expect(start).toEqual({ treatments: [{ id: 101, qty: 1 }] })
  })
})

describe('the builder screen', () => {
  it('offers the groups in the order body, facial, add-ons, promotions, leaving out an empty one', () => {
    expect(builderGroups(options)).toEqual(['body', 'facial', 'addon', 'promos'])
    expect(builderGroups({ treatments: options.treatments.filter((t) => t.group !== 'facial'), promotions: [] })).toEqual(['body', 'addon'])
    expect(builderGroups({ treatments: [], promotions: [] })).toEqual([])
  })
  it('says which message replaces the totals for each reason a selection is not a card', () => {
    expect(builderMessageKey('empty')).toBe('builderEmpty')
    expect(builderMessageKey('addon_only')).toBe('builderAddonOnly')
    expect(builderMessageKey('too_many')).toBe('builderMax')
    // The screen never builds these; if it ever does, ask for a fresh choice.
    expect(builderMessageKey('unavailable')).toBe('builderEmpty')
    expect(builderMessageKey('bad_quantity')).toBe('builderEmpty')
  })
  it('starts with the promotion a link names only when it is offered', () => {
    expect(startingSelection(options, 'p1')).toEqual({ treatments: [], promotionId: 'p1' })
    expect(startingSelection(options, 'gone')).toEqual({ treatments: [], promotionId: null })
    expect(startingSelection(options, null)).toEqual({ treatments: [], promotionId: null })
    expect(startingSelection(options)).toEqual({ treatments: [], promotionId: null })
  })

  it('reads the promotion to gift from the link, and nothing else', () => {
    expect(promotionIdFromSearch('?regalar=3f2b8c1e-5d47-4a9b-8e21-7c6f0a1b2c3d')).toBe('3f2b8c1e-5d47-4a9b-8e21-7c6f0a1b2c3d')
    expect(promotionIdFromSearch('?utm_source=ig&regalar=3F2B8C1E-5D47-4A9B-8E21-7C6F0A1B2C3D')).toBe('3F2B8C1E-5D47-4A9B-8E21-7C6F0A1B2C3D')
    for (const s of ['', '?regalar=', '?regalar=abc', '?regalar=%3Cscript%3E', '?otro=1']) expect(promotionIdFromSearch(s)).toBeNull()
  })

  it('shows the tab the buyer chose, else treatments only while a linked promotion is pending', () => {
    expect(shownPickMode(true, null, true)).toBe('treatments')
    expect(shownPickMode(true, 'amount', true)).toBe('amount')
    expect(shownPickMode(true, 'treatments', false)).toBe('treatments')
    expect(shownPickMode(true, null, false)).toBe('amount')
    expect(shownPickMode(false, 'treatments', true)).toBe('amount')
    expect(shownPickMode(false, null, true)).toBe('amount')
  })
})

describe('promotionGiftableToday', () => {
  const current = { is_active: true, valid_from: '2026-12-01', valid_until: '2026-12-24', price: 99, services: ['Masaje Relajante'] }
  it('is true for a promotion running today, on its first and last day too', () => {
    expect(promotionGiftableToday(current, '2026-12-04')).toBe(true)
    expect(promotionGiftableToday(current, '2026-12-01')).toBe(true)
    expect(promotionGiftableToday(current, '2026-12-24')).toBe(true)
    expect(promotionGiftableToday({ ...current, price: '99.00' }, '2026-12-04')).toBe(true)
  })
  it('is false before it starts, after it ends, with no services, at no price, or switched off', () => {
    expect(promotionGiftableToday(current, '2026-11-30')).toBe(false)
    expect(promotionGiftableToday(current, '2026-12-25')).toBe(false)
    expect(promotionGiftableToday({ ...current, services: [] }, '2026-12-04')).toBe(false)
    expect(promotionGiftableToday({ ...current, services: null }, '2026-12-04')).toBe(false)
    expect(promotionGiftableToday({ ...current, price: 0 }, '2026-12-04')).toBe(false)
    expect(promotionGiftableToday({ ...current, price: null }, '2026-12-04')).toBe(false)
    expect(promotionGiftableToday({ ...current, is_active: false }, '2026-12-04')).toBe(false)
  })
})
