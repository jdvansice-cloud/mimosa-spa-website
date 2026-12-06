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

/** Where a catalogue item is offered to customers. */
export type SoldOn = 'giftcards' | 'privilege'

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
 * Can this Mindbody card be sold online, and with which numbers?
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
 * Where a card added from Mindbody is offered by default: the Privilege
 * membership cards go to the Privilege page, everything else to the gift card
 * shop. The admin can move an item afterwards.
 */
export function defaultSoldOn(name: string): SoldOn {
  return /privilege/i.test(name) ? 'privilege' : 'giftcards'
}

/** Normalise a stored value (the column may not exist yet, or hold junk). */
export function soldOnOf(value: unknown): SoldOn {
  return value === 'privilege' ? 'privilege' : 'giftcards'
}

/** Mindbody cards with no fixed value: the kind a treatment card is sold as. */
export function openValueProducts(products: MbGiftCardProduct[]): MbGiftCardProduct[] {
  return products.filter(p => p.valueCents === 0 && p.priceCents === 0)
}

/**
 * The choices the admin's treatments-card select shows: Mindbody's open-value
 * cards, plus the stored card when it is not among them (Mindbody's list did
 * not load, or no longer has it). Without that entry the select would show "do
 * not sell" while the site sells, and picking "do not sell" would change nothing.
 */
export function treatmentsCardChoices(
  products: MbGiftCardProduct[] | null,
  storedId: number | null | undefined
): Array<{ id: number; name: string }> {
  const choices = openValueProducts(products ?? []).map(p => ({ id: p.id, name: p.name }))
  if (storedId != null && !choices.some(c => c.id === storedId)) {
    choices.push({ id: storedId, name: `Tarjeta actual (id ${storedId})` })
  }
  return choices
}

/**
 * Is the treatments-card value a save carries a different choice from the one
 * stored? A choice is checked with Mindbody when it is made, not on every save
 * of the other settings, so an unchanged one is neither checked nor written.
 */
export function treatmentsCardChanged(incoming: unknown, stored: unknown): boolean {
  const read = (v: unknown) => (v == null || v === '' ? null : Number(v))
  return read(incoming) !== read(stored)
}

/**
 * What to store for the treatments-card setting, or why not. `products` is
 * null when Mindbody did not answer: a choice is not saved unconfirmed, but
 * clearing it never needs Mindbody.
 */
export function treatmentsCardSetting(
  raw: unknown,
  products: MbGiftCardProduct[] | null
): { ok: true; value: number | null } | { ok: false; status: 400 | 503; error: string } {
  if (raw == null || raw === '') return { ok: true, value: null }
  if (!products) return { ok: false, status: 503, error: 'No se pudo consultar Mindbody. Intenta de nuevo.' }
  const id = Number(raw)
  if (!Number.isInteger(id) || !openValueProducts(products).some(p => p.id === id)) {
    return { ok: false, status: 400, error: 'Elige una tarjeta de Mindbody sin valor fijo.' }
  }
  return { ok: true, value: id }
}
