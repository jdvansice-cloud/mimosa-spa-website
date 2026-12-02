// A shop item sells one Mindbody gift card. Mindbody owns the card's value and
// its price ("Gift Card Regalo 20% - 100": value $120, price $100), so a linked
// item takes both from there. Mindbody does not check the amount we charge and
// always issues the card at ITS value — if the shop showed other numbers the
// buyer would hold a card that says one thing and redeems for another.

export interface MbGiftCardProduct {
  id: number
  name: string
  valueCents: number
  priceCents: number
}

/** Shape of the GET /sale/giftcards entries we read. */
export interface RawMbGiftCard {
  Id: number
  Description?: string | null
  Name?: string | null
  CardValue?: number | null
  SalePrice?: number | null
}

const toCents = (n: number | null | undefined) => Math.round(Number(n ?? 0) * 100)
const usd = (c: number) => `$${(c / 100).toFixed(c % 100 === 0 ? 0 : 2)}`

export function toMbGiftCardProduct(p: RawMbGiftCard): MbGiftCardProduct {
  return {
    id: p.Id,
    name: (p.Description ?? p.Name ?? '').trim() || `Gift card ${p.Id}`,
    valueCents: toCents(p.CardValue),
    priceCents: toCents(p.SalePrice),
  }
}

/**
 * Can this Mindbody card be sold in the shop, and with which numbers?
 * `amount_cents` is the card's value; `sale_amount_cents` is set only when the
 * buyer pays less than the value.
 */
export function shopValuesFromProduct(
  p: MbGiftCardProduct
): { ok: true; amount_cents: number; sale_amount_cents: number | null } | { ok: false; error: string } {
  if (p.valueCents <= 0) {
    return { ok: false, error: `"${p.name}" no tiene un valor fijo en Mindbody; no se puede vender en línea.` }
  }
  if (p.priceCents <= 0) {
    return { ok: false, error: `"${p.name}" tiene precio 0 en Mindbody (cortesía o donación); no se vende en línea.` }
  }
  if (p.priceCents > p.valueCents) {
    return { ok: false, error: `"${p.name}" cuesta más de lo que vale en Mindbody; revísalo allá.` }
  }
  return {
    ok: true,
    amount_cents: p.valueCents,
    sale_amount_cents: p.priceCents < p.valueCents ? p.priceCents : null,
  }
}

/** Null when the item matches its Mindbody card; otherwise what differs, for the admin. */
export function divergenceFromProduct(
  item: { amount_cents: number; sale_amount_cents?: number | null },
  p: MbGiftCardProduct
): string | null {
  const price = item.sale_amount_cents ?? item.amount_cents
  if (item.amount_cents === p.valueCents && price === p.priceCents) return null
  return `En Mindbody "${p.name}" vale ${usd(p.valueCents)} y se vende a ${usd(p.priceCents)}; este artículo dice ${usd(item.amount_cents)} a ${usd(price)}.`
}

/**
 * How to describe a card that sells below its value. "A $100 card for $80" is
 * a 20% discount; "pay $100, get $120" is a 20% gift. Same mechanism, named by
 * whichever percentage is the round one, which is how the spa advertises it.
 */
export function promoLabel(
  valueCents: number,
  priceCents: number
): { kind: 'discount' | 'bonus'; percent: number } | null {
  if (!(priceCents > 0) || !(valueCents > priceCents)) return null
  const discount = 100 * (1 - priceCents / valueCents)
  const bonus = 100 * (valueCents / priceCents - 1)
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 0.05
  if (!whole(discount) && whole(bonus)) return { kind: 'bonus', percent: Math.round(bonus) }
  const pct = Math.round(discount)
  return pct >= 1 ? { kind: 'discount', percent: pct } : null
}
