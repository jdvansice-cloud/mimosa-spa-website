import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { validatePromoCode, isBonusGiftCard, takesNoDiscountCode } from './promo'
import type { OrderItemInput, PromoCode } from './types'

const promoOf = (over: Partial<PromoCode>): PromoCode => ({
  id: 'p1',
  code: 'TEST10',
  kind: 'percent',
  value: 10,
  scope: 'all',
  program_ids: [],
  min_subtotal_cents: 0,
  starts_at: null,
  ends_at: null,
  max_uses: null,
  max_uses_per_customer: null,
  is_active: true,
  ...over,
})

/** Just enough of the client for a code with no usage limits. */
const db = (promo: PromoCode | null) =>
  ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: promo }) }),
      }),
    }),
  }) as unknown as SupabaseClient

const service = (cents: number): OrderItemInput => ({
  itemType: 'service', quantity: 1, nameEs: 'Masaje', unitPriceCents: cents, taxRateCode: '01',
})
/** A gift card line as POST /api/checkout builds it: the face value is always set. */
const card = (priceCents: number, faceCents: number): OrderItemInput => ({
  itemType: 'gift_card', quantity: 1, nameEs: 'Gift Card', unitPriceCents: priceCents, taxRateCode: '00',
  gcFaceValueCents: faceCents,
})

const regular = card(10000, 10000) // Gift Card $100
const seasonal = card(10000, 12000) // compra 100, recibe 120
const privilege = card(100000, 135000) // compra 1,000, recibe 1,350
const experience = card(10700, 10700) // $100 + ITBMS, worth what it costs

describe('isBonusGiftCard', () => {
  it('is a card worth more than it costs', () => {
    expect(isBonusGiftCard(seasonal)).toBe(true)
    expect(isBonusGiftCard(privilege)).toBe(true)
  })
  it('is not a regular card, an experience, a card with no face value, or a service', () => {
    expect(isBonusGiftCard(regular)).toBe(false)
    expect(isBonusGiftCard(experience)).toBe(false)
    expect(isBonusGiftCard({ ...regular, gcFaceValueCents: undefined })).toBe(false)
    expect(isBonusGiftCard({ ...service(10000), gcFaceValueCents: 12000 })).toBe(false)
  })
})

describe('validatePromoCode: Privilege and seasonal cards take no discount code', () => {
  it('a code for everything skips them and still discounts the rest', async () => {
    const items = [service(10000), regular, seasonal, privilege]
    const r = await validatePromoCode(db(promoOf({ scope: 'all' })), { code: 'test10', items })
    expect(r.ok).toBe(true)
    expect(r.discountByLineCents).toEqual([1000, 1000, 0, 0])
    expect(r.discountCents).toBe(2000)
  })

  it('a gift card code skips them and still discounts a regular card', async () => {
    const items = [regular, privilege]
    const r = await validatePromoCode(db(promoOf({ scope: 'gift_cards' })), { code: 'TEST10', items })
    expect(r.ok).toBe(true)
    expect(r.discountByLineCents).toEqual([1000, 0])
  })

  it('a fixed amount is spread over the other lines only', async () => {
    const items = [service(10000), privilege, regular]
    const r = await validatePromoCode(db(promoOf({ kind: 'fixed', value: 3000 })), { code: 'TEST10', items })
    expect(r.ok).toBe(true)
    expect(r.discountByLineCents).toEqual([1500, 0, 1500])
    expect(r.discountCents).toBe(3000)
  })

  it('a bag with only those cards gets no discount at all', async () => {
    for (const scope of ['all', 'gift_cards'] as const) {
      const r = await validatePromoCode(db(promoOf({ scope })), { code: 'TEST10', items: [privilege, seasonal] })
      expect(r).toEqual({ ok: false, rejection: 'no_eligible_items' })
    }
  })

  it('a 100% code cannot make one free', async () => {
    const r = await validatePromoCode(db(promoOf({ value: 100 })), { code: 'TEST10', items: [privilege, service(5000)] })
    expect(r.discountByLineCents).toEqual([0, 5000])
  })
})

describe('validatePromoCode: unchanged rules', () => {
  it('services-only codes never touched gift cards', async () => {
    const r = await validatePromoCode(db(promoOf({ scope: 'services' })), { code: 'TEST10', items: [service(10000), regular] })
    expect(r.discountByLineCents).toEqual([1000, 0])
  })
  it('an unknown code is rejected', async () => {
    expect(await validatePromoCode(db(null), { code: 'NOPE', items: [regular] })).toEqual({ ok: false, rejection: 'not_found' })
  })
})

const treatments: OrderItemInput = { ...card(23005, 23005), nameEs: 'Gift Card de tratamientos', taxRateCode: '01', gcKind: 'treatments' }

describe('validatePromoCode: treatment gift cards take no discount code', () => {
  it('takes nothing off a treatment card, whatever the code covers', async () => {
    for (const scope of ['gift_cards', 'all'] as const) {
      const r = await validatePromoCode(db(promoOf({ scope })), { code: 'TEST10', items: [regular, treatments] })
      expect(r.ok).toBe(true)
      expect(r.discountByLineCents).toEqual([1000, 0])
    }
  })
  it('rejects a code when a treatment card is all the bag holds', async () => {
    const r = await validatePromoCode(db(promoOf({ scope: 'gift_cards' })), { code: 'TEST10', items: [treatments] })
    expect(r).toEqual({ ok: false, rejection: 'no_eligible_items' })
  })
  it('tells a treatment card from an experience, which also costs what it is worth', () => {
    expect(takesNoDiscountCode(treatments)).toBe(true)
    expect(takesNoDiscountCode(privilege)).toBe(true)
    expect(takesNoDiscountCode(experience)).toBe(false)
    expect(takesNoDiscountCode(regular)).toBe(false)
  })
})
