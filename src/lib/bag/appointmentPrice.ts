import type { BagSession } from './store'

// What an appointment costs before ITBMS, as the booking widget prices it
// (src/lib/booking/pricing.ts): a promotion's treatments together at the
// promotion's flat price, any other treatment and every add-on at its own
// price. The booking panel's footer, the bag's totals and checkout's totals
// all read it, so the three never disagree. Display only: the spa charges a
// promotion at the desk (a promotion is never paid online).

export interface PricedItem {
  name: string
  id: number
  /** Tax-exclusive, in cents. */
  priceCents: number
  isAddon: boolean
}

export interface PromotionPricing {
  name: string
  serviceIds: number[]
  /** The promotion's flat price, tax-exclusive, in cents; absent when not known (then no promotion price applies). */
  priceCents?: number
}

export interface AppointmentPrice {
  /** The promotion's line: its name and price, with the treatments it includes (shown without prices). */
  promotion: { name: string; priceCents: number; included: string[] } | null
  /** Each treatment and add-on priced on its own: every item when no promotion price applies. */
  items: PricedItem[]
  /** Tax-exclusive, in cents. */
  subtotalCents: number
}

const isPrice = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/**
 * The appointment's price lines and subtotal. The promotion price applies only
 * when it is known and every treatment of the promotion is in the appointment
 * (as checkout's reserve route requires); otherwise every item counts at its
 * own price, which is exactly the plain sum.
 */
export function appointmentPrice(items: PricedItem[], promotion?: PromotionPricing | null): AppointmentPrice {
  const sum = (xs: PricedItem[]) => xs.reduce((total, x) => total + x.priceCents, 0)
  const plain: AppointmentPrice = { promotion: null, items, subtotalCents: sum(items) }
  if (!promotion || !isPrice(promotion.priceCents) || promotion.serviceIds.length === 0) return plain

  const inPromotion = (x: PricedItem) => !x.isAddon && promotion.serviceIds.includes(x.id)
  const included = items.filter(inPromotion)
  if (!promotion.serviceIds.every((id) => included.some((x) => x.id === id))) return plain

  const others = items.filter((x) => !inPromotion(x))
  return {
    promotion: { name: promotion.name, priceCents: promotion.priceCents, included: included.map((x) => x.name) },
    items: others,
    subtotalCents: promotion.priceCents + sum(others),
  }
}

/** The bag appointment's price lines (bags saved without a promotion price total as the sum of their services). */
export function sessionPrice(s: Pick<BagSession, 'services' | 'promotionId' | 'promotionName' | 'promoServiceIds' | 'promotionPriceCents'>): AppointmentPrice {
  const items = s.services.map((x) => ({
    id: x.sessionTypeId,
    name: x.name,
    priceCents: x.priceCents,
    isAddon: !!x.isAddon,
  }))
  const promotion =
    s.promotionId && s.promotionPriceCents !== undefined
      ? { name: s.promotionName ?? '', serviceIds: s.promoServiceIds ?? [], priceCents: s.promotionPriceCents }
      : null
  return appointmentPrice(items, promotion)
}
