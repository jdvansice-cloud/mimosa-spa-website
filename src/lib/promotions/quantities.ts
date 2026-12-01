/**
 * Quantities on a promotion.
 *
 * Storage is deliberately simple: QUANTITY IS REPETITION. A promotion that
 * includes the same massage twice stores its id twice in
 * `promotions.mindbody_service_ids` ([49, 49]) and its name twice in
 * `promotions.services`. No extra column, and a promotion sold as a gift card
 * carries its quantities for free, because gift cards use the same convention
 * for names (see src/lib/giftcards/treatments.ts, the name-side twin of this
 * file). Repeats are kept grouped: every copy of a treatment adjacent,
 * treatments in first-added order.
 *
 * A promotion with any repeat is for more than one person. The website and
 * the WhatsApp assistant book one person, so such a promotion is shown and
 * sold but NOT bookable online. isPromoBookableOnline() is the single place
 * that decides it, and the single place to lift the block once the couples
 * workflow can book a promotion for two.
 */

/** Highest quantity of one treatment the admin form allows. */
export const MAX_PROMO_QTY = 10

export interface ServiceLine {
  id: number
  qty: number
}

/** Ids as stored: Supabase may hand an INTEGER[] back as numbers or strings. */
export type IdList = ReadonlyArray<number | string> | null | undefined

/** Collapse repeated ids into {id, qty}, keeping first-seen order. */
export function collapseServiceIds(ids: IdList): ServiceLine[] {
  const out: ServiceLine[] = []
  for (const raw of ids ?? []) {
    const id = Number(raw)
    if (!Number.isFinite(id)) continue
    const line = out.find(l => l.id === id)
    if (line) line.qty += 1
    else out.push({ id, qty: 1 })
  }
  return out
}

/** Inverse of collapse: repeat each id `qty` times, grouped. */
export function expandServiceLines(lines: readonly ServiceLine[]): number[] {
  return lines.flatMap(({ id, qty }) => Array.from({ length: qty }, () => id))
}

/**
 * The id list with `id` set to `qty` copies. 0 (or less) removes the
 * treatment, a new id goes at the end, and every other treatment keeps its
 * place. `qty` is truncated and capped at MAX_PROMO_QTY.
 */
export function setServiceQuantity(ids: IdList, id: number, qty: number): number[] {
  const wanted = Math.max(0, Math.min(MAX_PROMO_QTY, Math.trunc(qty) || 0))
  const lines = collapseServiceIds(ids)
  const line = lines.find(l => l.id === id)
  if (line) line.qty = wanted
  else lines.push({ id, qty: wanted })
  return expandServiceLines(lines.filter(l => l.qty > 0))
}

/** True when the promotion includes more than one of the same treatment. */
export function promoHasQuantities(promo: { mindbody_service_ids?: IdList }): boolean {
  return collapseServiceIds(promo.mindbody_service_ids).some(l => l.qty > 1)
}

/**
 * Whether the website and the WhatsApp assistant may book this promotion.
 * Today: only promotions with one of each treatment (one person).
 */
export function isPromoBookableOnline(promo: { mindbody_service_ids?: IdList }): boolean {
  return !promoHasQuantities(promo)
}

export interface CatalogService {
  Id: number
  Name: string
  Price: number
  Duration: number
}

/**
 * What a promotion's treatments add up to.
 * - totalPrice counts every copy (two massages cost two massages).
 * - totalDuration counts each treatment once: the copies are for different
 *   people, treated at the same time.
 * - serviceNames repeats each name once per copy, in id order.
 * Ids the catalogue no longer carries are skipped.
 */
export function promoTotals(
  ids: IdList,
  catalog: readonly CatalogService[],
): { totalPrice: number; totalDuration: number; serviceNames: string[] } {
  let totalPrice = 0
  let totalDuration = 0
  const serviceNames: string[] = []
  for (const { id, qty } of collapseServiceIds(ids)) {
    const service = catalog.find(s => s.Id === id)
    if (!service) continue
    totalPrice += service.Price * qty
    totalDuration += service.Duration
    for (let i = 0; i < qty; i++) serviceNames.push(service.Name)
  }
  return { totalPrice, totalDuration, serviceNames }
}
