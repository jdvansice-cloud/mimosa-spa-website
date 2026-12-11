import type { BagService, BagSession } from './store'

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
  if (!promotion || !isPrice(promotion.priceCents)) return plain
  const split = promotionSplit(items, promotion.serviceIds)
  if (!split) return plain
  return {
    promotion: { name: promotion.name, priceCents: promotion.priceCents, included: split.included.map((x) => x.name) },
    items: split.others,
    subtotalCents: promotion.priceCents + sum(split.others),
  }
}

/**
 * The promotion's treatments and the rest (extra treatments, add-ons), each in
 * the appointment's order. Null when the promotion has no treatments or one of
 * them is not in the appointment: then nothing is grouped under it. An add-on
 * is never one of the promotion's treatments.
 */
export function promotionSplit<T extends { id: number; isAddon: boolean }>(
  items: T[],
  serviceIds: number[],
): { included: T[]; others: T[] } | null {
  if (serviceIds.length === 0) return null
  const inPromotion = (x: T) => !x.isAddon && serviceIds.includes(x.id)
  const included = items.filter(inPromotion)
  if (!serviceIds.every((id) => included.some((x) => x.id === id))) return null
  return { included, others: items.filter((x) => !inPromotion(x)) }
}

/**
 * The appointment's name: "Day Spa para Mamá + Exfoliación de pies" (the
 * promotion's name, then any extra treatment or add-on), else every item's
 * name ("Mimosa Relax - 60 min + Parafina"). `nameOf` shortens a name.
 */
export function appointmentTitle<T extends { id: number; name: string; isAddon: boolean }>(
  items: T[],
  promotion?: { name: string; serviceIds: number[] } | null,
  nameOf: (x: T) => string = (x) => x.name,
): string {
  const split = promotion?.name.trim() ? promotionSplit(items, promotion.serviceIds) : null
  if (!split) return items.map(nameOf).join(' + ')
  return [promotion!.name, ...split.others.map(nameOf)].join(' + ')
}

/** Every service of the appointment: `services`, then the companion's. */
export function sessionServices(s: Pick<BagSession, 'services' | 'couples'>): BagService[] {
  if (!s.couples) return s.services
  const { companionService, companionAddon } = s.couples
  return [...s.services, companionService, ...(companionAddon ? [companionAddon] : [])]
}

/** A couples appointment's two lines, one per person: their treatment, then " + " and their add-on when there is one. */
export function couplesLines(s: Pick<BagSession, 'services' | 'couples'>): [string, string] | null {
  if (!s.couples) return null
  const mine = s.services.filter((x) => !x.isAddon)[0] ?? s.services[0]
  const myAddon = s.services.find((x) => x.isAddon)
  const line = (t: BagService | undefined, a: BagService | undefined) => [t?.name ?? '', a?.name].filter(Boolean).join(' + ')
  return [line(mine, myAddon), line(s.couples.companionService, s.couples.companionAddon)]
}

/**
 * How long the appointment lasts. Couples: the booker's services' minutes
 * (treatment and add-on), once (the two sit side by side). Otherwise the sum. Null when a length is
 * not known (bags saved before the panel).
 */
export function sessionMinutes(s: Pick<BagSession, 'services' | 'couples'>): number | null {
  // Couples: `services` is the booker's alone, so the same sum counts the length once.
  const known = s.services.every((x) => (x.durationMinutes ?? 0) > 0)
  return known && s.services.length > 0 ? s.services.reduce((n, x) => n + (x.durationMinutes ?? 0), 0) : null
}

/** The bag appointment's price lines (bags saved without a promotion price total as the sum of their services). */
export function sessionPrice(
  s: Pick<BagSession, 'services' | 'couples' | 'promotionId' | 'promotionName' | 'promoServiceIds' | 'promotionPriceCents'>,
): AppointmentPrice {
  const items = sessionServices(s).map((x) => ({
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
