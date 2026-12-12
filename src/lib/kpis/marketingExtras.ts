import { parentOrderNumber } from '@/lib/orders/giftCardItems'
import { addDays } from './sync'
import { fetchAll, type KpiLocation, type Supabase } from './queries'

// ===========================================
// Marketing page, two more blocks: couples bookings ("Para dos") and the
// online gift card shop. Each has a funnel counted from the site's own events
// (web_events) and the result as the database holds it: the pairs the site
// booked (bookings) and the cards it sold (gc_orders). Only counts and
// amounts leave this file, never a name, a phone or an email.
// ===========================================

/** A web_events row, as these funnels read it. */
export interface ExtraEvent {
  event: string
  session_id: string
  location_id: number | null
  meta: Record<string, unknown> | null
}

export type CouplesStep = 'entered' | 'chose' | 'bag' | 'booked'
export type ShopStep = 'viewed' | 'added' | 'checkout' | 'paid'
export interface FunnelStep<S extends string> { step: S; sessions: number }

// ---- Couples ("Para dos") ----

const inCouplesMode = (e: ExtraEvent) => e.meta?.mode === 'couples'

/** Sent only once both treatments are chosen: every step after the panel's first. */
const AFTER_TREATMENTS = new Set([
  'booking_step_addons',
  'booking_step_location',
  'booking_step_staff',
  'booking_step_datetime',
  'bag_open',
  'checkout_start',
  'booking_step_confirm',
  'booking_completed',
])

/** Sent from the bag on: the time for two is chosen. */
const FROM_THE_BAG = new Set(['bag_open', 'checkout_start', 'booking_step_confirm', 'booking_completed'])

/**
 * Visits per step of a booking for two. `entered` is a tap on "Para dos" or a
 * panel opened straight in that mode; the events name a couple only after the
 * treatments are chosen (meta.mode), so the tap is the one trace of a visit
 * that tried it and left. A spa filter keeps that spa's events and those that
 * name no spa, as the page's main funnel does.
 */
export function couplesFunnel(events: readonly ExtraEvent[], location: KpiLocation): Array<FunnelStep<CouplesStep>> {
  const reached: Record<CouplesStep, Set<string>> = {
    entered: new Set(),
    chose: new Set(),
    bag: new Set(),
    booked: new Set(),
  }
  for (const e of events) {
    if (location !== 'all' && e.location_id !== null && e.location_id !== location) continue
    const couples = inCouplesMode(e)
    if (couples || (e.event === 'party_switch' && e.meta?.party === 'two')) reached.entered.add(e.session_id)
    if (!couples) continue
    if (AFTER_TREATMENTS.has(e.event)) reached.chose.add(e.session_id)
    if (FROM_THE_BAG.has(e.event)) reached.bag.add(e.session_id)
    if (e.event === 'booking_completed') reached.booked.add(e.session_id)
  }
  return (['entered', 'chose', 'bag', 'booked'] as const).map((step) => ({ step, sessions: reached[step].size }))
}

/** A bookings row, as the couples count reads it. */
export interface CouplesBookingRow {
  confirmation_number: string | null
  is_couples: boolean | null
  status: string | null
  services: unknown
  /** PostgREST gives a decimal as a number or as text. */
  subtotal_before_tax: number | string | null
}

export interface CouplesBookings {
  /** Pairs the site booked in the period, cancelled ones included. */
  made: number
  cancelled: number
  /** Their value before ITBMS, cancelled ones left out. */
  value: number
}

/**
 * A pair the site booked: an MIM- number, the couples mark, and a seat on its
 * services for each of the two people. The couples mark alone is not enough:
 * the appointment sync sets it on the desk's rows (MB-) and the old "Parejas"
 * programme set it on single bookings, neither of which carries seats.
 */
function isSitePair(row: CouplesBookingRow): boolean {
  if (typeof row.confirmation_number !== 'string' || !row.confirmation_number.startsWith('MIM-')) return false
  if (row.is_couples !== true || row.status === 'failed') return false
  if (!Array.isArray(row.services)) return false
  const seats = new Set(
    row.services.map((s) => (s && typeof s === 'object' ? (s as { seat?: unknown }).seat : undefined)),
  )
  return seats.has('booker') && seats.has('companion')
}

const toCents = (dollars: number | string | null): number => {
  const n = typeof dollars === 'string' ? Number(dollars) : dollars
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0
}

export function couplesBookings(rows: readonly CouplesBookingRow[]): CouplesBookings {
  const pairs = rows.filter(isSitePair)
  const cancelled = pairs.filter((r) => r.status === 'cancelled')
  const cents = pairs.filter((r) => r.status !== 'cancelled').reduce((n, r) => n + toCents(r.subtotal_before_tax), 0)
  return { made: pairs.length, cancelled: cancelled.length, value: cents / 100 }
}

// ---- Online gift card shop ----

/**
 * Visits per step of the gift card shop. A payment counts only when the visit
 * had a gift card in its bag: checkout_paid is also sent for a booking paid
 * online. The first shop's own events (giftshop_checkout, giftshop_paid)
 * count too.
 */
export function giftShopFunnel(events: readonly ExtraEvent[]): Array<FunnelStep<ShopStep>> {
  const viewed = new Set<string>()
  const added = new Set<string>()
  const checkout = new Set<string>()
  const paidAny = new Set<string>()
  const paid = new Set<string>()
  for (const e of events) {
    if (e.event === 'giftshop_view') viewed.add(e.session_id)
    else if (e.event === 'giftshop_add_to_bag') added.add(e.session_id)
    else if (e.event === 'giftshop_checkout') checkout.add(e.session_id)
    else if (e.event === 'checkout_start' && Number(e.meta?.giftCards) > 0) checkout.add(e.session_id)
    else if (e.event === 'checkout_paid') paidAny.add(e.session_id)
    else if (e.event === 'giftshop_paid') paid.add(e.session_id)
  }
  for (const s of paidAny) if (added.has(s) || checkout.has(s)) paid.add(s)
  return [
    { step: 'viewed', sessions: viewed.size },
    { step: 'added', sessions: added.size },
    { step: 'checkout', sessions: checkout.size },
    { step: 'paid', sessions: paid.size },
  ]
}

/** A gc_orders row (one card), as the sales count reads it. */
export interface CardRow {
  order_number: string
  status: string
  item_kind: string | null
  /** The price without ITBMS. */
  base_amount_cents: number
  /** The price paid, ITBMS included. */
  total_cents: number
  /** What a balance card is worth when that differs from its price (a bonus). */
  face_value_cents?: number | null
  delivery_email?: boolean | null
  delivery_whatsapp?: boolean | null
  pickup_config_id?: string | null
  refunded_at?: string | null
  refund_amount_cents?: number | null
}

export type CardKind = 'giftcard' | 'certificate'
export type CardDelivery = 'email' | 'whatsapp' | 'pickup' | 'self'

export interface GiftCardSales {
  /** Purchases: several cards bought together are one. */
  orders: number
  /** Cards sold, refunded ones left out. */
  cards: number
  /** What they sold for, without ITBMS. */
  sold: number
  refunded: { cards: number; amount: number }
  /** `cardValue`: the balance the gift cards carry (bonus included); null for certificates, which hold treatments. */
  byKind: Array<{ kind: CardKind; cards: number; sold: number; cardValue: number | null }>
  byDelivery: Array<{ method: CardDelivery; cards: number }>
}

/** Statuses a card only has once it was paid. */
const PAID_CARD = new Set(['paid', 'fulfilled', 'refunded'])

/** A card with a balance is a gift card; one for treatments (built by the buyer or from the catalogue) is a certificate. */
const kindOf = (row: CardRow): CardKind => (row.item_kind === 'monetary' || !row.item_kind ? 'giftcard' : 'certificate')

const deliveryOf = (row: CardRow): CardDelivery =>
  row.pickup_config_id ? 'pickup' : row.delivery_whatsapp ? 'whatsapp' : row.delivery_email ? 'email' : 'self'

/** The purchase a card belongs to: the bag order (MO-…) of a bag card, else the card's own shop order. */
export const purchaseOf = (row: Pick<CardRow, 'order_number'>): string =>
  parentOrderNumber(row.order_number) ?? row.order_number

/**
 * The period's online card sales. A card is refunded when its own row says so
 * or when its purchase is in `refundedPurchases` (the orders list marks the
 * purchase, not the card). Refunded cards are counted apart and are in no
 * other number.
 */
export function giftCardSales(rows: readonly CardRow[], refundedPurchases: ReadonlySet<string>): GiftCardSales {
  const paid = rows.filter((r) => PAID_CARD.has(r.status))
  const isRefunded = (r: CardRow) =>
    r.status === 'refunded' || !!r.refunded_at || (r.refund_amount_cents ?? 0) > 0 || refundedPurchases.has(purchaseOf(r))
  const refunded = paid.filter(isRefunded)
  const sold = paid.filter((r) => !isRefunded(r))
  const base = (list: readonly CardRow[]) => list.reduce((n, r) => n + r.base_amount_cents, 0) / 100

  const kindRow = (kind: CardKind) => {
    const list = sold.filter((r) => kindOf(r) === kind)
    return {
      kind,
      cards: list.length,
      sold: base(list),
      cardValue: kind === 'giftcard' ? list.reduce((n, r) => n + (r.face_value_cents ?? r.total_cents), 0) / 100 : null,
    }
  }

  return {
    orders: new Set(sold.map(purchaseOf)).size,
    cards: sold.length,
    sold: base(sold),
    refunded: { cards: refunded.length, amount: base(refunded) },
    byKind: [kindRow('giftcard'), kindRow('certificate')],
    byDelivery: (['email', 'whatsapp', 'pickup', 'self'] as const).map((method) => ({
      method,
      cards: sold.filter((r) => deliveryOf(r) === method).length,
    })),
  }
}

// ---- Reading the database ----

/** The moments that start and end a range of days on the spa's clock (Panama, UTC-5 all year). */
export function panamaDayBounds(range: { start: string; end: string }): { from: string; before: string } {
  return { from: `${range.start}T05:00:00.000Z`, before: `${addDays(range.end, 1)}T05:00:00.000Z` }
}

type Paged<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

/** The pairs the site booked in the range (by the day they were booked), for one spa or both. */
export async function readCouplesBookings(
  supabase: Supabase,
  range: { start: string; end: string },
  location: KpiLocation,
): Promise<CouplesBookings> {
  const { from, before } = panamaDayBounds(range)
  const rows = await fetchAll<CouplesBookingRow>((a, b) => {
    let q = supabase
      .from('bookings')
      .select('confirmation_number,is_couples,status,services,subtotal_before_tax')
      .eq('is_couples', true)
      .gte('created_at', from)
      .lt('created_at', before)
    if (location !== 'all') q = q.eq('location_id', location)
    return q.order('created_at', { ascending: true }).range(a, b) as unknown as Paged<CouplesBookingRow>
  })
  return couplesBookings(rows)
}

/**
 * The cards the shop sold in the range (by the day they were paid). Online
 * sales belong to no spa, so there is no spa filter. The whole row is read,
 * as the orders list does, so a column whose migration is still to be run
 * cannot break the page; only the columns of CardRow are used.
 */
export async function readGiftCardSales(supabase: Supabase, range: { start: string; end: string }): Promise<GiftCardSales> {
  const { from, before } = panamaDayBounds(range)
  const rows = await fetchAll<CardRow>((a, b) =>
    supabase
      .from('gc_orders')
      .select('*')
      .gte('paid_at', from)
      .lt('paid_at', before)
      .order('paid_at', { ascending: true })
      .range(a, b) as unknown as Paged<CardRow>
  )
  // A bag card's refund is written on its purchase (orders), not on the card.
  const purchases = [...new Set(rows.map((r) => parentOrderNumber(r.order_number)).filter((n): n is string => !!n))]
  const refunded = new Set<string>()
  for (let i = 0; i < purchases.length; i += 200) {
    const { data, error } = await supabase
      .from('orders')
      .select('order_number,status')
      .in('order_number', purchases.slice(i, i + 200))
    // Never "no refund" on a guess: the block is shown as unread instead.
    if (error) throw new Error(error.message)
    for (const p of (data ?? []) as Array<{ order_number: string; status: string }>) {
      if (p.status === 'refunded') refunded.add(p.order_number)
    }
  }
  return giftCardSales(rows, refunded)
}
