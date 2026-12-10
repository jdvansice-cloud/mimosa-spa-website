import { describe, it, expect } from 'vitest'
import { couplesLines, appointmentPrice, appointmentTitle, promotionSplit, sessionMinutes, sessionPrice, sessionServices, type PricedItem } from './appointmentPrice'
import { bagCount, bagDisplayTotals, selectBagCount, type BagSession } from './store'
import { FEATURES } from '@/lib/nav'
import { checkoutTotals } from '@/lib/bookingPanel/checkoutTotals'
import { calculateCartPricing } from '@/lib/booking/pricing'
import type { MindbodyService, PromotionWithServices } from '@/types/booking'

// "Day Spa para Mamá": five treatments worth $157 on their own, $129 together.
const DAY_SPA: PricedItem[] = [
  { id: 101, name: 'Masaje Relajante - 60 min', priceCents: 6500, isAddon: false },
  { id: 102, name: 'Facial Express', priceCents: 3500, isAddon: false },
  { id: 103, name: 'Manicure', priceCents: 1800, isAddon: false },
  { id: 104, name: 'Pedicure', priceCents: 2200, isAddon: false },
  { id: 105, name: 'Exfoliación de pies', priceCents: 1700, isAddon: false },
]
const PROMO = { name: 'Day Spa para Mamá', serviceIds: [101, 102, 103, 104, 105], priceCents: 12900 }
const extra: PricedItem = { id: 49, name: 'Mimosa Relax - 60 min', priceCents: 7900, isAddon: false }
const addon: PricedItem = { id: 80, name: 'Parafina', priceCents: 1500, isAddon: true }

describe('appointmentPrice', () => {
  it('without a promotion: every item at its own price, the plain sum', () => {
    expect(appointmentPrice([extra, addon])).toEqual({ promotion: null, items: [extra, addon], subtotalCents: 9400 })
    expect(appointmentPrice([extra, addon], null).subtotalCents).toBe(9400)
  })

  it('a promotion’s treatments together at its price ($129, not the $157 they cost apart)', () => {
    expect(appointmentPrice(DAY_SPA, PROMO)).toEqual({
      promotion: {
        name: 'Day Spa para Mamá',
        priceCents: 12900,
        included: ['Masaje Relajante - 60 min', 'Facial Express', 'Manicure', 'Pedicure', 'Exfoliación de pies'],
      },
      items: [],
      subtotalCents: 12900,
    })
  })

  it('extra treatments and add-ons at their own price on top', () => {
    const r = appointmentPrice([...DAY_SPA, extra, addon], PROMO)
    expect(r.items).toEqual([extra, addon])
    expect(r.subtotalCents).toBe(12900 + 7900 + 1500)
  })

  it('an add-on is never inside the promotion, even with one of its ids', () => {
    const r = appointmentPrice([...DAY_SPA, { ...addon, id: 101 }], PROMO)
    expect(r.promotion?.included).toHaveLength(5)
    expect(r.subtotalCents).toBe(12900 + 1500)
  })

  it('a promotion with no known price: the plain sum, as before', () => {
    const { priceCents: _unknown, ...noPrice } = PROMO
    void _unknown
    expect(appointmentPrice(DAY_SPA, noPrice)).toEqual({ promotion: null, items: DAY_SPA, subtotalCents: 15700 })
  })

  it('a promotion missing one of its treatments: the plain sum (checkout would refuse that promotion)', () => {
    expect(appointmentPrice(DAY_SPA.slice(0, 4), PROMO)).toMatchObject({ promotion: null, subtotalCents: 14000 })
  })

  it('a price that is not whole cents or is negative is not used', () => {
    expect(appointmentPrice(DAY_SPA, { ...PROMO, priceCents: -1 }).promotion).toBeNull()
    expect(appointmentPrice(DAY_SPA, { ...PROMO, priceCents: 129.5 }).promotion).toBeNull()
  })

  it('prices as the booking widget does (src/lib/booking/pricing.ts), before tax', () => {
    const svc = (x: PricedItem): MindbodyService => ({ Id: x.id, Name: x.name, Price: x.priceCents / 100 }) as MindbodyService
    const promotion = { title_es: PROMO.name, price: 129, services: DAY_SPA.map(svc) } as unknown as PromotionWithServices
    const widget = calculateCartPricing({
      services: [...DAY_SPA, extra].map(svc),
      addons: [svc(addon)],
      promotion,
      globalDiscountActive: false,
      globalDiscountPercent: 0,
    })
    expect(appointmentPrice([...DAY_SPA, extra, addon], PROMO).subtotalCents).toBe(Math.round(widget.subtotalBeforeTax * 100))
  })
})

const session = (over: Partial<BagSession> = {}): BagSession => ({
  locationId: 1,
  locationName: 'Costa del Este',
  services: [
    ...DAY_SPA.map((x) => ({ sessionTypeId: x.id, name: x.name, priceCents: x.priceCents, isAddon: false })),
    { sessionTypeId: 80, name: 'Parafina', priceCents: 1500, isAddon: true },
  ],
  startDateTime: '2026-12-20T10:00:00',
  ...over,
})
const promoFields = { promotionId: 'p-mama', promotionName: 'Day Spa para Mamá', promoServiceIds: [101, 102, 103, 104, 105] }

describe('sessionPrice and the bag totals', () => {
  it('a bag without a promotion price totals exactly as before (every bag today, the gift card shop)', () => {
    for (const s of [session(), session(promoFields), session({ services: [] })]) {
      const sum = s.services.reduce((t, x) => t + x.priceCents, 0)
      expect(sessionPrice(s).subtotalCents).toBe(sum)
      expect(sessionPrice(s).promotion).toBeNull()
      expect(bagDisplayTotals({ session: s, giftCards: [] })).toEqual({
        servicesNetCents: sum,
        itbmsCents: Math.round(sum * 0.07),
        giftCardsCents: 0,
        totalCents: sum + Math.round(sum * 0.07),
      })
    }
  })

  it('a bag with no appointment and only gift cards totals as before', () => {
    const giftCards = [{ key: 'k', name: 'Gift card $50', amountCents: 5000, quantity: 1 }] as never
    expect(bagDisplayTotals({ session: null, giftCards })).toEqual({
      servicesNetCents: 0,
      itbmsCents: 0,
      giftCardsCents: 5000,
      totalCents: 5000,
    })
  })

  it('a promotion appointment: $129 + the add-on, ITBMS on top, in the bag and at checkout', () => {
    const s = session({ ...promoFields, promotionPriceCents: 12900 })
    const priced = sessionPrice(s)
    expect(priced.promotion).toMatchObject({ name: 'Day Spa para Mamá', priceCents: 12900 })
    expect(priced.items.map((x) => x.name)).toEqual(['Parafina'])

    const totals = bagDisplayTotals({ session: s, giftCards: [] })
    expect(totals.servicesNetCents).toBe(14400)
    expect(totals.itbmsCents).toBe(1008)
    expect(totals.totalCents).toBe(15408)

    // Checkout: a promotion is paid at the spa; that amount is the promotion's.
    const shown = checkoutTotals({
      choice: 'spa',
      servicesNetCents: totals.servicesNetCents,
      itbmsCents: totals.itbmsCents,
      giftCardsCents: 0,
      promoDiscountCents: null,
      onlineDiscountPercent: 0,
      giftCardBalanceCents: 0,
    })
    expect(shown).toMatchObject({ atSpaCents: 15408, dueCents: 0 })
  })
})

describe('promotionSplit', () => {
  it('the promotion\'s treatments and the rest, in order', () =>
    expect(promotionSplit([extra, ...DAY_SPA, addon], PROMO.serviceIds)).toEqual({ included: DAY_SPA, others: [extra, addon] }))

  it('null with a treatment missing or a promotion without treatments', () => {
    expect(promotionSplit(DAY_SPA.slice(1), PROMO.serviceIds)).toBeNull()
    expect(promotionSplit(DAY_SPA, [])).toBeNull()
  })
})

describe('appointmentTitle', () => {
  const promotion = { name: 'Day Spa para Mamá', serviceIds: PROMO.serviceIds }

  it('a promotion by its name, then any extra treatment or add-on', () => {
    const pies: PricedItem = { id: 70, name: 'Exfoliacion de pies', priceCents: 1700, isAddon: true }
    expect(appointmentTitle([...DAY_SPA, pies], promotion)).toBe('Day Spa para Mamá + Exfoliacion de pies')
    expect(appointmentTitle(DAY_SPA, promotion)).toBe('Day Spa para Mamá')
    expect(appointmentTitle([extra, ...DAY_SPA, addon], promotion)).toBe('Day Spa para Mamá + Mimosa Relax - 60 min + Parafina')
  })

  it('without a promotion (or a nameless one, or one missing a treatment): every name', () => {
    expect(appointmentTitle([extra, addon])).toBe('Mimosa Relax - 60 min + Parafina')
    expect(appointmentTitle([extra, addon], { name: ' ', serviceIds: [49] })).toBe('Mimosa Relax - 60 min + Parafina')
    expect(appointmentTitle(DAY_SPA.slice(0, 2), promotion)).toBe('Masaje Relajante - 60 min + Facial Express')
  })

  it('shortens names with nameOf', () =>
    expect(appointmentTitle([...DAY_SPA, addon], promotion, (x) => x.name.toUpperCase())).toBe('Day Spa para Mamá + PARAFINA'))
})

describe('bag count', () => {
  const promoBag = session({ ...promoFields, promotionPriceCents: 12900 })
  const card = { key: 'k', name: 'Gift card $50', amountCents: 5000 } as never

  it('with the booking panel: one appointment is one item (a promotion of five included), plus the gift cards', () => {
    expect(bagCount({ session: promoBag, giftCards: [] }, true)).toBe(1)
    expect(bagCount({ session: promoBag, giftCards: [card, card] }, true)).toBe(3)
    expect(bagCount({ session: null, giftCards: [card] }, true)).toBe(1)
    expect(bagCount({ session: session({ services: [] }), giftCards: [] }, true)).toBe(0)
  })

  it('without it: each service counts, as the live site shows (BagIcon, MobileBottomNav)', () => {
    expect(bagCount({ session: promoBag, giftCards: [] }, false)).toBe(6)
    expect(bagCount({ session: promoBag, giftCards: [card] }, false)).toBe(7)
    expect(bagCount({ session: null, giftCards: [card] }, false)).toBe(1)
  })

  it('selectBagCount follows the switch', () =>
    expect(selectBagCount({ session: promoBag, giftCards: [] })).toBe(bagCount({ session: promoBag, giftCards: [] }, FEATURES.bookingPanel)))
})

describe('a couples appointment', () => {
  const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  const same = {
    locationId: 1,
    locationName: 'Costa del Este',
    startDateTime: '2030-01-10T10:00:00',
    services: [relax],
    couples: { companionService: relax },
  }
  it('prices the same treatment twice', () => {
    expect(sessionPrice(same).subtotalCents).toBe(15800)
    expect(sessionPrice(same).items).toHaveLength(2)
  })
  it('counts the length once', () => expect(sessionMinutes(same)).toBe(60))
  it('lists both services', () => expect(sessionServices(same)).toHaveLength(2))
  it('a single appointment is unchanged', () => {
    expect(sessionPrice({ ...same, couples: undefined }).subtotalCents).toBe(7900)
    expect(sessionMinutes({ ...same, couples: undefined })).toBe(60)
    expect(sessionServices({ ...same, couples: undefined })).toHaveLength(1)
  })
  it('minutes: couples uses the booker treatment, singles sum, unknown is null', () => {
    const para = { sessionTypeId: 80, name: 'Parafina', priceCents: 1500, durationMinutes: 15, isAddon: true }
    expect(sessionMinutes({ services: [relax, para] })).toBe(75)
    expect(sessionMinutes({ services: [{ ...relax, durationMinutes: undefined }] })).toBeNull()
    expect(sessionMinutes({ services: [] })).toBeNull()
  })
  describe('with add-ons for two', () => {
    const p15 = { sessionTypeId: 80, name: 'Extra Piedras Calientes (15 min)', priceCents: 1500, durationMinutes: 15, isAddon: true }
    const c15 = { sessionTypeId: 81, name: 'Extra Craneo Facial (15 min)', priceCents: 1000, durationMinutes: 15, isAddon: true }
    const withAddons = { ...same, services: [relax, p15], couples: { companionService: relax, companionAddon: c15 } }
    it('lists the four services', () =>
      expect(sessionServices(withAddons).map((x) => x.sessionTypeId)).toEqual([101, 80, 101, 81]))
    it('minutes: 75 with add-ons, 60 without', () => {
      expect(sessionMinutes(withAddons)).toBe(75)
      expect(sessionMinutes(same)).toBe(60)
    })
    it('price is the sum of all four', () => expect(sessionPrice(withAddons).subtotalCents).toBe(7900 + 1500 + 7900 + 1000))
    it('couplesLines: one line per person', () => {
      expect(couplesLines(withAddons)).toEqual([
        'Mimosa Relax - 60 min + Extra Piedras Calientes (15 min)',
        'Mimosa Relax - 60 min + Extra Craneo Facial (15 min)',
      ])
      expect(couplesLines(same)).toEqual(['Mimosa Relax - 60 min', 'Mimosa Relax - 60 min'])
      expect(couplesLines({ ...same, couples: undefined })).toBeNull()
    })
  })
})
