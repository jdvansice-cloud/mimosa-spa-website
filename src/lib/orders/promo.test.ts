import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { validatePromoCode, takesNoDiscountCode, codeBoxFor } from './promo'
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

const treatments: OrderItemInput = { ...card(23005, 23005), nameEs: 'Gift Card de tratamientos', taxRateCode: '01', gcKind: 'treatments' }

// Mindbody sets a gift card's value from the amount paid and its gift card
// sale has no place for a discount: a $50 card bought with $5 off was answered
// as a $45 card while the buyer's card said $50 (test order MO-000405,
// 2026-12-05). The owner's call that day: no code applies to any gift card.
describe('no gift card takes a discount code', () => {
  it('names every kind of card, and no service', () => {
    for (const c of [regular, experience, seasonal, privilege, treatments]) expect(takesNoDiscountCode(c)).toBe(true)
    expect(takesNoDiscountCode(service(10000))).toBe(false)
  })

  it('a code for everything discounts the services and leaves every card at its price', async () => {
    const items = [service(10000), regular, experience, seasonal, privilege, treatments]
    const r = await validatePromoCode(db(promoOf({ scope: 'all' })), { code: 'test10', items })
    expect(r.ok).toBe(true)
    expect(r.discountByLineCents).toEqual([1000, 0, 0, 0, 0, 0])
    expect(r.discountCents).toBe(1000)
  })

  it('a fixed amount is spread over the services only', async () => {
    const items = [service(10000), regular, service(5000)]
    const r = await validatePromoCode(db(promoOf({ kind: 'fixed', value: 3000 })), { code: 'TEST10', items })
    expect(r.ok).toBe(true)
    expect(r.discountByLineCents).toEqual([2000, 0, 1000])
    expect(r.discountCents).toBe(3000)
  })

  it('a bag of gift cards alone gets no discount, whatever the code covers', async () => {
    for (const scope of ['all', 'gift_cards', 'services'] as const) {
      for (const items of [[regular], [regular, treatments], [privilege, seasonal]]) {
        const r = await validatePromoCode(db(promoOf({ scope })), { code: 'TEST10', items })
        expect(r).toEqual({ ok: false, rejection: 'no_eligible_items' })
      }
    }
  })

  it('a code made for gift cards only takes nothing off, even beside a service', async () => {
    const r = await validatePromoCode(db(promoOf({ scope: 'gift_cards' })), { code: 'TEST10', items: [service(10000), regular] })
    expect(r).toEqual({ ok: false, rejection: 'no_eligible_items' })
  })

  it('a 100% code cannot make a card free', async () => {
    const r = await validatePromoCode(db(promoOf({ value: 100 })), { code: 'TEST10', items: [regular, service(5000)] })
    expect(r.discountByLineCents).toEqual([0, 5000])
  })
})

describe('validatePromoCode: unchanged rules', () => {
  it('a services-only code discounts the services', async () => {
    const r = await validatePromoCode(db(promoOf({ scope: 'services' })), { code: 'TEST10', items: [service(10000), regular] })
    expect(r.discountByLineCents).toEqual([1000, 0])
  })
  it('an unknown code is rejected', async () => {
    expect(await validatePromoCode(db(null), { code: 'NOPE', items: [service(10000)] })).toEqual({ ok: false, rejection: 'not_found' })
  })
})

// The checkout's code box: there only when a code could take something off.
describe('codeBoxFor', () => {
  it('is hidden when the bag holds only gift cards', () => {
    expect(codeBoxFor({ services: 0, giftCards: 2 })).toEqual({ shown: false, giftCardNote: false })
  })
  it('is shown for services, with no word about gift cards when there are none', () => {
    expect(codeBoxFor({ services: 1, giftCards: 0 })).toEqual({ shown: true, giftCardNote: false })
  })
  it('says that codes leave gift cards alone when the bag holds both', () => {
    expect(codeBoxFor({ services: 2, giftCards: 1 })).toEqual({ shown: true, giftCardNote: true })
  })
})
