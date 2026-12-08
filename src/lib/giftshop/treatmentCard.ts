/**
 * Pricing for a gift certificate made of treatments. Pure on purpose: the shop screen
 * and the checkout server both call it, so the browser and the server can never
 * disagree about a total. Only the server's answer is ever charged.
 */

export type TreatmentGroup = 'body' | 'facial' | 'addon'
export interface TreatmentOption { id: number; name: string; priceCents: number; durationMinutes: number | null; group: TreatmentGroup }
export interface PromotionOption { id: string; titleEs: string; titleEn: string | null; services: string[]; priceCents: number }
export interface TreatmentCardOptions { treatments: TreatmentOption[]; promotions: PromotionOption[] }
export interface TreatmentSelection { treatments: Array<{ id: number; qty: number }>; promotionId?: string | null }
export interface TreatmentCardPrice {
  names: string[] // promotion's services first, then chosen treatments, quantity as repetition
  subtotalCents: number
  itbmsCents: number
  totalCents: number
  promotionId: string | null
  promotionName: string | null // titleEs
  promotionNameEn: string | null // titleEn ?? titleEs
  promotionOnly: boolean // a promotion and no chosen treatment
}
export type TreatmentCardError = 'empty' | 'unavailable' | 'addon_only' | 'bad_quantity' | 'too_many'

export const MAX_QTY_PER_TREATMENT = 10
export const MAX_TREATMENTS_PER_CARD = 20
export const TREATMENT_CARD_NAME = { es: 'Certificado de Regalo', en: 'Gift Certificate' } as const
// Cards sold before the rename carry these names in stored orders, so they still count as treatment cards.
const FORMER_TREATMENT_CARD_NAMES = ['Gift Card de tratamientos', 'Treatments gift card']

/** Is this the name of a card made of treatments, in either language, under the current or the former name? */
export function isTreatmentCardName(name: string | null | undefined): boolean {
  if (!name) return false
  return name === TREATMENT_CARD_NAME.es || name === TREATMENT_CARD_NAME.en || FORMER_TREATMENT_CARD_NAMES.includes(name)
}
export const TREATMENT_CARD_SUBJECT = { es: 'Certificado de regalo', en: 'Gift certificate' } as const
export const TREATMENT_CARD_NOTE = {
  es: 'Este certificado equivale al valor de estos tratamientos el día de la compra. Si un precio cambia o la promoción termina, la diferencia se paga en el spa.',
  en: 'This certificate is worth the value of these treatments on the day it was bought. If a price changes or the promotion ends, the difference is paid at the spa.',
} as const

export function priceTreatmentCard(
  selection: TreatmentSelection,
  options: TreatmentCardOptions
): { ok: true; price: TreatmentCardPrice } | { ok: false; error: TreatmentCardError } {
  // The same treatment sent twice counts once, with its quantities added, in the order first chosen.
  const qtyById = new Map<number, number>()
  for (const { id, qty } of selection.treatments) qtyById.set(id, (qtyById.get(id) ?? 0) + qty)

  for (const qty of qtyById.values()) {
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_TREATMENT) return { ok: false, error: 'bad_quantity' }
  }

  const chosen: Array<{ option: TreatmentOption; qty: number }> = []
  for (const [id, qty] of qtyById) {
    const option = options.treatments.find((t) => t.id === id)
    if (!option) return { ok: false, error: 'unavailable' }
    chosen.push({ option, qty })
  }

  let promotion: PromotionOption | null = null
  if (selection.promotionId) {
    promotion = options.promotions.find((p) => p.id === selection.promotionId) ?? null
    if (!promotion) return { ok: false, error: 'unavailable' }
  }

  if (chosen.length === 0 && !promotion) return { ok: false, error: 'empty' }
  if (!promotion && chosen.every((c) => c.option.group === 'addon')) return { ok: false, error: 'addon_only' }
  if (chosen.reduce((sum, c) => sum + c.qty, 0) > MAX_TREATMENTS_PER_CARD) return { ok: false, error: 'too_many' }

  const names = [...(promotion?.services ?? [])]
  let subtotalCents = promotion?.priceCents ?? 0
  for (const { option, qty } of chosen) {
    for (let i = 0; i < qty; i++) names.push(option.name)
    subtotalCents += option.priceCents * qty
  }

  // ITBMS is rounded once on the whole subtotal, never per treatment.
  const rate = Number(process.env.NEXT_PUBLIC_ITBM_RATE || '0.07')
  const itbmsCents = Math.round(subtotalCents * rate)

  return {
    ok: true,
    price: {
      names,
      subtotalCents,
      itbmsCents,
      totalCents: subtotalCents + itbmsCents,
      promotionId: promotion?.id ?? null,
      promotionName: promotion?.titleEs ?? null,
      promotionNameEn: promotion ? promotion.titleEn ?? promotion.titleEs : null,
      promotionOnly: promotion !== null && chosen.length === 0,
    },
  }
}

/**
 * Can this promotion be put on a treatment gift card today (YYYY-MM-DD in
 * Panama)? The builder offers only these, so the "gift this promotion" link
 * follows the same rule and never leads to a builder with nothing chosen.
 */
export function promotionGiftableToday(
  p: { is_active: boolean; valid_from: string; valid_until: string; price: number | string | null; services: string[] | null },
  todayIso: string
): boolean {
  return (
    p.is_active &&
    p.valid_from <= todayIso &&
    todayIso <= p.valid_until &&
    Math.round(Number(p.price ?? 0) * 100) > 0 &&
    (p.services?.length ?? 0) > 0
  )
}

/** A dollar figure in a title ("2 masajes por $99"). */
const PRICE_IN_TITLE = /\$\s?\d/

/**
 * The card's name: the promotion's title when promotionOnly, otherwise
 * TREATMENT_CARD_NAME. A title that carries a price is not used: the name
 * reaches the recipient, who must never see what the gift cost.
 */
export function treatmentCardName(price: TreatmentCardPrice, locale: 'es' | 'en'): string {
  if (price.promotionOnly) {
    const title = locale === 'en' ? price.promotionNameEn : price.promotionName
    if (title && !PRICE_IN_TITLE.test(title)) return title
  }
  return TREATMENT_CARD_NAME[locale]
}

/** qty 0 removes the treatment; other values replace its quantity. Never mutates. */
export function setTreatmentQty(selection: TreatmentSelection, id: number, qty: number): TreatmentSelection {
  const rest = selection.treatments.filter((t) => t.id !== id)
  if (qty === 0) return { ...selection, treatments: rest }
  const exists = rest.length !== selection.treatments.length
  const treatments = exists
    ? selection.treatments.map((t) => (t.id === id ? { id, qty } : { ...t }))
    : [...selection.treatments.map((t) => ({ ...t })), { id, qty }]
  return { ...selection, treatments }
}

export function setPromotion(selection: TreatmentSelection, promotionId: string | null): TreatmentSelection {
  return { ...selection, treatments: selection.treatments.map((t) => ({ ...t })), promotionId }
}

export type BuilderGroup = TreatmentGroup | 'promos'

/** The builder's groups in screen order; a group with nothing to offer is left out. */
export function builderGroups(options: TreatmentCardOptions): BuilderGroup[] {
  const groups: BuilderGroup[] = (['body', 'facial', 'addon'] as const).filter((g) => options.treatments.some((t) => t.group === g))
  if (options.promotions.length > 0) groups.push('promos')
  return groups
}

/** The giftShop message shown in place of the totals while a selection is not a card. */
export function builderMessageKey(error: TreatmentCardError): 'builderEmpty' | 'builderAddonOnly' | 'builderMax' {
  if (error === 'addon_only') return 'builderAddonOnly'
  if (error === 'too_many') return 'builderMax'
  // 'unavailable' and 'bad_quantity' cannot be reached from the screen; asking for a fresh choice is the safe answer.
  return 'builderEmpty'
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The promotion a "Regalar esta promoción" link names: the `regalar` value when it is a UUID, otherwise null. */
export function promotionIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('regalar')
  return value && UUID_RE.test(value) ? value : null
}

export type PickMode = 'amount' | 'treatments'

/** The tab showing on step 1: the buyer's own choice, else treatments while a linked promotion is pending, else dollar cards. */
export function shownPickMode(treatmentsOffered: boolean, choice: PickMode | null, linkPending: boolean): PickMode {
  if (!treatmentsOffered) return 'amount'
  return choice ?? (linkPending ? 'treatments' : 'amount')
}

/** Where the builder starts: the promotion a link names when it is still offered, otherwise nothing chosen. */
export function startingSelection(options: TreatmentCardOptions, promotionId?: string | null): TreatmentSelection {
  const offered = !!promotionId && options.promotions.some((p) => p.id === promotionId)
  return { treatments: [], promotionId: offered ? promotionId : null }
}
